---
title: 'Step 1: headless IL interpreter'
status: done
created: 2026-12-16
summary: A TypeScript library that loads .NET DLLs, interprets them together with the real .NET libraries, and matches the output and exit code of dotnet. No UI. It is ready for a moving garbage collector.
---

# Step 1: headless IL interpreter

Read the [roadmap](2026-12-16-roadmap.md) first: its decisions apply here.

## Goal

`npm run il -- app.dll [args]` runs a console application and prints what `dotnet app.dll` prints, with the same exit
code. The same engine runs in a browser Web Worker, one instruction at a time or at full speed.

**In scope:** single-threaded console programs using classes, structs, generics, interfaces, delegates, lambdas,
iterators, exceptions, strings, arrays, spans, `List<T>`, `Dictionary`, LINQ, string interpolation, records and
pattern matching.

**Not in scope:** any UI or animation trace, the real GC algorithm, PDBs, finalizers, threads, `async`, reflection
beyond what the supported features need, P/Invoke, culture-specific formatting.

## What we measured

Measured on macOS arm64 with the .NET 11.0.0 runtime.

| Fact                                                                                                                                                                                                  | Consequence                                                                                                   |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| The whole CoreLib, IL only, is 5.6 MB, or 1.4 MB with Brotli; `System.Linq` is 197 KB and `System.Collections` 99 KB                                                                                  | Ship whole libraries, so no guessing what a program will need                                                 |
| All 181 framework libraries, IL only, are 23 MB, or 6.9 MB with Brotli                                                                                                                                | Pack them all, but load each one only when a program needs it                                                 |
| A library that is not rooted loses code: `System.Private.CoreLib` drops from 44,810 methods to 15,711 in a "Hello" program. Rooted, every library keeps all its types and methods                     | Root every library, and have the script check it                                                              |
| CoreLib has 42,651 methods with IL                                                                                                                                                                    | Decode methods on first call, never up front                                                                  |
| 200 internal calls and 486 P/Invokes have no IL                                                                                                                                                       | Implement only what programs reach; the rest stop with a clear message                                        |
| A rough scan finds about 5,300 small methods that call themselves, as JIT intrinsics do; nearly all are ARM vector instructions                                                                       | Report hardware support as false, then implement the few others (`Interlocked`, `Volatile`, `Math` and so on) |
| `Console.WriteLine("Hello")` makes the JIT compile about 90 methods more than an empty program. They are ordinary IL (streams, encoding, locks) above a few native calls such as `SystemNative_Write` | Run the real `Console`, and implement only those native calls                                                 |

## Design

```mermaid
flowchart TD
  A[App DLLs] --> PE
  L[Library pack] --> PE
  PE[pe: PE file and metadata tables] --> T[types: loaded types, generics, layout]
  PE --> D[il: method decoder]
  T --> X[exec: frames, opcodes, calls, exceptions]
  D --> X
  X --> M[mem: memory, heap, roots, handles]
  X --> H[host: native calls, intrinsics, clock]
  H --> M
```

### Libraries

The shipped libraries contain native code beside their IL. The trimmer is used only to remove that native code, **not to
remove unused methods**. A script publishes a small project with trimming on, ReadyToRun off, and **every framework
library rooted**, which tells the trimmer to keep all of its types and methods:

```xml
<!-- The script writes one entry for each library in the runtime pack. -->
<TrimmerRootAssembly Include="System.Private.CoreLib" />
<TrimmerRootAssembly Include="System.Collections.Immutable" />
```

Rooting does not protect everything inside a method: the trimmer still simplifies some bodies where a feature switch has
a fixed value, such as `InvariantGlobalization`. The project therefore sets these switches to the values the interpreter
uses. `UseSystemResourceKeys` stays false, so exception messages are kept.

The script then compares each library with the original, and fails if a library, type or method is missing.

The result is one compressed file per library, with a manifest and the .NET licence notice. It is generated, not
committed. The .NET version and the platform (`osx-arm64`, the one measured) are pinned in one place, because library
code differs between platforms.

`AppContext` and feature switches are fixed: invariant globalization on, and every `IsSupported` and
`IsHardwareAccelerated` false.

### Memory

- One growable `ArrayBuffer`. An address is an offset into it; address 0 and the first page are never valid.
- References and native integers take 8 bytes, and layouts match 64-bit CoreCLR: header word, type pointer, then fields.
  Strings keep their length at offset 8 and characters at 12; arrays keep their length at 8 and data at 16. Library code
  relies on these offsets.
- The type pointer holds the id of a loaded type in a reserved address range, not a real `MethodTable`.
- Frames, statics and the heap all live in this memory, so a `ref` is just an address and a checkpoint is a copy of the
  pages that changed.
- All other state that affects a run (frame list, which static constructors ran, handles, random seeds, input position)
  lives in one `RuntimeState` object that can be copied.

### Evaluation stack

Slots are 8 bytes in memory, with a tag beside each: `i4`, `i8`, `native int`, `r4`, `r8`, `object`, `ref` or `struct`
with its type. A struct takes as many slots as it needs. The tags drive instruction behaviour, give the GC its exact
roots, and later tell the UI what to draw.

`i4`, `r4` and `r8` use plain numbers. `native int` needs a fast path, because span code does most of its arithmetic in
it. `i8` starts with `BigInt` behind a small `int64` module, so that it can be replaced if the gate in M4 says so.

### Execution

- Methods decode once into a compact internal form: resolved operands, branch targets as indexes, exception regions.
- There is **one implementation of each opcode**. Step 2 will watch it through hooks instead of writing a second,
  traced interpreter.
- The engine offers `step()` and `run(until, limit)`. Interpreted calls push a frame and never recurse in JavaScript, so
  deep recursion in a program cannot overflow the host, and stepping can stop anywhere.
- Each generic instantiation is its own loaded type or method. No code sharing.

### Library methods

The rule is to **run the real IL** whenever the interpreter can support it. That includes `Console`, collections, LINQ
and formatting. We write our own code in two cases:

1. **The method has no usable IL:** internal calls, P/Invokes and JIT intrinsics. This is the normal case, written in
   TypeScript.
2. **The method has IL that cannot work here,** because it depends on the internals of the real runtime, such as reading
   a `MethodTable`. This is the exception. Each one is listed in `overrides.md` with its reason. Being slow or long is
   not a reason by itself: that is a decision for the M4 gate, with numbers.

For `Console`, only the bottom layer is ours:

```mermaid
flowchart LR
  A[Console.WriteLine] --> B[StreamWriter, UTF-8 encoder] --> C[UnixConsoleStream] --> D[SystemNative_Write: ours]
```

The host reports input and output as redirected and starts with no environment variables, so `Console` skips its terminal
code. `ReadLine` works the same way, down to `SystemNative_Read`. Cursor and colour control are not supported.

A TypeScript function receives references through handles. It must never keep a raw address across an allocation.

### GC readiness

| Requirement           | How                                                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Exact roots           | `forEachRoot` visits frames (using slot tags and local types), statics, handles and interned strings                       |
| Interior `ref`s       | The heap can find the object that contains any address                                                                     |
| One write path        | Every reference store goes through `writeRef`, including struct copies and array copies                                    |
| Deterministic trigger | Allocation counts bytes; nothing depends on time                                                                           |
| Proof                 | A simple **copying collector for tests** moves every live object at every Nth allocation and fills the old space with junk |

The test collector proves the roots before the real algorithm exists. It is not the collector of step 4.

## Testing

- **Programs:** `programs/` holds small C# programs. A script builds each in Debug and Release, runs it with real
  `dotnet` (invariant globalization), and records its output, exit code and unhandled exception type. The DLLs and the
  recorded results are committed, so most tests need no .NET SDK.
- **Opcodes:** small IL methods run over edge values (overflow, NaN, shifts, conversions, division) and are compared
  with recorded native results.
- **Metadata:** a dump of every table, signature and method body is compared with `System.Reflection.Metadata`.
- **Layouts:** struct sizes and field offsets are compared with real .NET.
- **Stress:** all programs run again with the test collector.

## Work

One commit per milestone, when its checks pass.

### M0: project

- [x] `git init`; `package.json`, TypeScript, ESLint, Prettier and Vitest set up as in assembly-visualizer
- [x] `AGENTS.md`, `README.md`, `LICENSE`, `.gitignore`; CI with type check, lint and tests
- [x] `tools/pack` builds the library pack and checks that nothing is missing; `tools/record` builds `programs/` and records results

**Check:** CI passes with one trivial test, and both tools run from a clean checkout.

### M1: PE file and metadata

- [x] PE headers, CLI header, metadata streams, all tables read in place by row
- [x] Signatures, custom attribute blobs, method bodies and their exception regions
- [x] Find the entry point and resolve assembly references, including type forwards
- [x] Clear errors for a native launcher `.exe`, a library with no entry point, .NET Framework, mixed-mode and missing
      dependencies

**Check:** dumps match `System.Reflection.Metadata` for CoreLib, Linq, Collections and all programs.

### M2: types and memory

- [x] Load types, with generics, nested types, enums, arrays, pointers and `ref`s
- [x] Field layout: automatic, sequential, explicit, packed, inline arrays
- [x] Method tables, interface maps, default interface methods, static virtual methods, variance
- [x] Memory, bump allocation, strings, arrays, statics, `writeRef`, handles

**Check:** sizes and offsets match real .NET for a set of types chosen to cover each layout rule.

Done: `programs/types` holds 142 types (classes, structs, generics, library types); `npm run record:layout` has the
real runtime measure them (`tools/layout`), and `test/types.layout.test.ts` compares every size and offset. Notes for
the next milestones:

- The layout rules were measured, not assumed: a sequential type keeps its order unless it holds an object reference
  (a `ref` field does not count, and neither does a nested auto-layout struct); otherwise small fields first fill the
  gap behind the base class, then references, then primitives from the largest size down, then structs in declared
  order. A class ignores `Size`. `Int128` is aligned to 16.
- Address space: permanent (statics) at 0x10000, stack at 0x0200_0000, heap at 0x0400_0000; type pointers are
  `0x8000_0000 + 8 * id`, above the memory. M3 puts frames into the stack region.
- Field types, static layout, interfaces and methods load on first use, so loading a class does not pull in the types
  of its reference fields. All 4,459 instantiations of CoreLib, Linq, Collections and Console types load and resolve
  their interfaces in about 0.25 s (`test/types.stress.test.ts`).
- Not done on purpose: calls on arrays and on `T[]` as `IList<T>` need the `SZArrayHelper` and array methods of the
  runtime; M3/M4 add them. Static constructors and `cctor` state belong to M3.

### M3: run simple methods

- [x] Decoder; constants, arguments, locals, arithmetic, comparison, conversion, branches, `switch`
- [x] Calls, `newobj`, fields, arrays, static constructors, boxing, indirect loads and stores, `localloc`, block copies
- [x] `callvirt`, interface calls, `constrained.`, `ldftn`, `calli`, delegates including multicast
- [x] `castclass`, `isinst`, `ldtoken`, `typeof`

**Check:** opcode tests match. Programs that only return an exit code match, such as recursion, sorting and virtual calls.

Done: `programs/ops` runs 42,730 results of arithmetic, conversions and comparisons over edge values and all match
real .NET (Debug and Release); `recursion`, `sorting`, `objects`, `delegates` and `features` return the same exit code
as `dotnet` in both configurations (`test/exec.programs.test.ts`, `test/exec.ops.test.ts`). Notes for the next
milestones:

- Frames, arguments, locals and the evaluation stack are 8-byte slots in the stack region, each with a tag
  (`src/exec/kinds.ts`); a struct takes several slots, the first tagged `Struct` and the rest `Cont`, and
  `tagType` names the struct type when it holds references. `Interpreter.visitStackRoots` is the frame part of
  `forEachRoot`. Arguments are the top slots of the caller's stack, so a call copies nothing; the result is moved
  into the place of the arguments. A `float` argument arrives as a double and is narrowed on entry.
- Interpreted calls never recurse in JavaScript (a program recursing 60,000 deep runs). Code that TypeScript runs
  between interpreted calls is a `Frame` with `native` set; the multicast delegate invoke is the only one so far.
- A static constructor that must run first pushes its frame and the instruction runs again afterwards. A type with
  `beforefieldinit` runs it only on access to a static field; others also on a static call or `newobj`.
- Measured conversions: a float to `sbyte`, `byte`, `short` or `ushort` saturates to the range of the target type
  (`(byte)1e10` is 255), a float to `int`, `uint`, `long` and `ulong` saturates, NaN is 0.
- Native integers are JavaScript numbers up to 2^53 and BigInt beyond; `int64` is BigInt (`num.ts` has the
  conversions). Speed is about 3.5 million instructions a second; the M4 gate decides whether to change that.
- .NET 11 differs from what we assumed: every `Unsafe` method, `Object.GetType` and `RuntimeHelpers.InitializeArray`
  have no usable IL, and delegates use `_helperObject` (a `Delegate+Wrapper[]`), `_extraData` (the count) and no
  fields in `MulticastDelegate`. So far 34 native entries (one per method name, overloads included): 4 overrides
  (`src/exec/overrides.md`, checked by a test) and 30 `Unsafe` and `Interlocked` intrinsics, besides the delegate
  constructor and `Invoke`, which the interpreter does itself.
- Exceptions: the runtime raises through `Interpreter.raise`, which ends the run with the type name until M5.
  `throw`, `rethrow` and `endfilter` stop with a message. `leave` and `endfinally` already run `finally` blocks on
  the normal path. `cpblk` and `initblk` exist but no C# construct emits them, so they have no test.
- Not done on purpose: strings made with `newobj` and `string.Concat` (`FastAllocateString`), `GetInvocationList`
  and the array methods of `IList<T>` (M4); `jmp`, `arglist` and the typed reference opcodes stop with a message.
- Dev tools: `npm run disasm -- <Type> [method]` and `npm run run:dll -- app.dll`.

### M4: the real libraries (go or no-go gate)

This is the riskiest milestone. Do it before polishing anything earlier.

- [x] Startup: set up the minimum state CoreLib expects, without running the real runtime startup
- [x] Intrinsics and internal calls for strings, spans, `Unsafe`, `Interlocked`, `Math` and `RuntimeHelpers`
- [x] Type objects, `EqualityComparer<T>.Default` and `Comparer<T>.Default`
- [x] Real `Console` output and input, over our `SystemNative_*` calls
- [x] Run the list, dictionary and LINQ programs, measure, and write the numbers into this plan

**Check:** those programs match `dotnet`. Then look at:

| Question                                            | Proposed target | If missed                                                               |
| --------------------------------------------------- | --------------- | ----------------------------------------------------------------------- |
| Time from loaded pack to the first user instruction | under 0.5 s     | Do more ahead of time in the pack                                       |
| Extra time for the first `Console.WriteLine`        | under 0.1 s     | Find the slow part; overriding `Console` is the last resort             |
| Time for a typical LINQ sample at full speed        | under 1 s       | Faster `int64` and decoded form; then compile hot methods to JavaScript |
| Number of methods we had to write                   | under about 150 | Report which areas need them, and decide with the user                  |
| Number of those that override real IL               | under about 20  | The same                                                                |

Done: `hello`, `lists`, `dictionary`, `linq`, `strings` and `input` (standard input through `Console.ReadLine`) match
`dotnet` in output, standard error and exit code, in Debug and Release (`test/exec.output.test.ts`). `npm run bench`
measures the gate on this machine (macOS arm64, Node 26):

| Question                                     | Target          | Measured                                                                                                                                               |
| -------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Loaded pack to the first user instruction    | under 0.5 s     | 35-40 ms, of which about 21 ms is decompressing CoreLib                                                                                                |
| Extra time for the first `Console.WriteLine` | under 0.1 s     | under 12 ms (all of `hello`, 3,685 instructions)                                                                                                       |
| A LINQ sample at full speed                  | under 1 s       | 58 ms (71,697 instructions, 1.2 M instructions/s; the first calls decode their methods)                                                                |
| Methods we had to write                      | under about 150 | 144 entries, one per method name: 40 natives (internal calls and P/Invokes), 95 intrinsics (60 of them the `Math` and `MathF` one-liners), 9 overrides |
| Overrides of real IL                         | under about 20  | 9, each in `src/exec/overrides.md`                                                                                                                     |

The gate passes, so the design stays. Notes for the next milestones:

- **The type pointer is now a real `MethodTable`** in memory (`src/mem/typetable.ts`, region 0x0180_0000), with the
  flags, sizes, parent and element type that the libraries read. With it the real IL of `Array.Copy`, `Delegate.Combine`
  and `Delegate.Remove` works, which removed the two delegate overrides of M3. `GetMethodTable` returns the pointer.
- **Startup is small:** `Interpreter.start` sets `String.Empty` (the runtime sets it) and calls `AppContext.Setup` with
  three properties (invariant globalization, predefined cultures only, base directory). Nothing else was needed. The
  instructions of this set-up are not counted in `steps`.
- **CoreLib on osx-arm64 has Windows-shaped code in places** (`Environment.GetEnvironmentVariable` calls
  `kernel32!GetEnvironmentVariableW`), so P/Invokes are found by the name of their entry point (`pinvoke(...)`), not by
  the managed name, which the generated stubs change.
- The libraries run unchanged for strings, spans, collections, LINQ and `Console` over `SystemNative_Write`/`Read`.
  The runtime services written in TypeScript are: hardware support reported false (`*::get_IsSupported`), `Math`,
  object hash codes (stored in the header word, from a fixed-seed generator), random bytes (the same generator),
  `GCHandle` and `DependentHandle` (strong until a collector exists), `SZArrayHelper` for `T[]` as `IList<T>`,
  `String.Ctor` for `new string(...)`, the default comparers, and the `Interop.Sys` calls under `Console`.
- A struct-returning or struct-taking native is still not supported by `invoke`; no library path needed it.
- Not done on purpose: exceptions (M5) and the resource strings of exception messages (`SR` uses `ResourceManager`,
  which needs manifest resources and assemblies; M5 decides how to supply them); `Random`, `DateTime` and number
  formatting beyond what the programs use (M6).

Stop here and report to the user before going on.

### M5: exceptions

- [x] Two passes: find the handler, then unwind; `catch`, `filter`, `finally`, `fault`, `rethrow`, nested cases
- [x] Exceptions the runtime raises: null reference, index, cast, division, overflow, stack overflow, array type
- [x] Failing static constructors; exception messages from resources; unhandled exceptions end the run properly

The two passes are separate, observable stages, because step 5 will show them.

**Check:** exception programs match `dotnet`. Compare the type and message of unhandled exceptions, not stack trace text.

`foreach` over a list compiles to `try`/`finally`. Until M5, M4 supports only the normal, no-throw path through it.

Done: `exceptions`, `exceptions2` (about 60 cases between them: filters, rethrow, nested and failing `finally`, `using`,
iterators, delegates, library exceptions), `unhandled`, `initfail` and `stackoverflow` match `dotnet` in output,
standard error (up to the stack trace) and exit code, in Debug and Release (`test/exec.output.test.ts`). Notes for the
next milestones:

- **The two passes are separate functions** in `src/exec/interp.ts`: `beginThrow` and `search` (first pass, which
  changes nothing) and `unwind` (second pass, which pops frames and runs `finally`/`fault` blocks one at a time). The
  state of an exception in flight is a `Throw` object (frame and region being looked at, then the handler found).
  Step 5 can hook these three points.
- **A filter runs in its own frame** on top of the stack (`Frame.filterOf`), which shares the arguments and locals of
  its method (`argBase`, `locals`); the first pass waits for its `endfilter`. An exception that leaves a filter is
  dropped, and the filter counts as false.
- **The runtime raises through `Interpreter.raise`**, which makes the exception with its real constructor and throws a
  TypeScript `Thrown`; the interpreter loop catches it and starts the passes. Natives therefore need no special code.
  `invoke` called by the host (not from interpreted code) reports an exception nobody handles as an `ExecError`.
- **Messages come from the real resources.** `SR.GetResourceString` is an override (one for all libraries) that reads the
  `Strings.resources` or `FxResources.<library>.SR.resources` manifest resource (`src/exec/resources.ts`); the
  `ResourceManager` is never used. A cast message is made by the interpreter, with `LoadedType.name`.
- **Measured on .NET 11:** an unhandled exception still runs the `finally` blocks of all frames before the program
  aborts (so the second pass runs to the top), then prints `Unhandled exception. ` and `Exception.ToString()` to standard
  error and ends with signal `SIGABRT`: exit code 134. The interpreter does the same; `tools/record` records 128 plus the
  signal. A stack overflow cannot be caught: it prints `Stack overflow.` and exits with 134, at 250,000 frames.
- **A failing static constructor** marks the type failed (`initState` 3) and wraps the exception in a
  `TypeInitializationException` at the frame of the constructor, during the first pass; every later use throws the
  same object. A `retried` frame marks a constructor that the interpreter started by running an instruction again,
  because the throw point of its caller is then that instruction itself.
- `Environment.Exit` ends the run at once (no `finally` blocks). The names of a type (`GetType().FullName`, `Name`,
  `Namespace`, `ToString`) are 4 more overrides, made from the loaded type; a generic type is written without the
  assemblies of its arguments. 14 overrides now.
- Not done on purpose: stack traces (`Exception.StackTrace` is empty and `ToString` has no `at` lines);
  `AppDomain.UnhandledException`; exceptions in finalizers (there are none).

### M6: breadth

- [x] Number formatting and parsing, string interpolation, `StringBuilder`, enum names
- [x] Records, iterators, pattern matching, collection expressions, ranges, `decimal`, `DateTime` with a fixed clock
- [x] Seeded `Random`, stable hash codes, and a repeatable GUID source
- [x] Clear stops for threads, `async`, P/Invoke and unsupported reflection

**Check:** every program matches in Debug and Release, and each unsupported feature has a test for its message.

Done: `numbers`, `modern`, `clock`, `mathfn` and `breadth` (about 300 cases between them) match `dotnet` in output and exit
code, in Debug and Release (`test/exec.output.test.ts`). `unsupported` takes the feature as its argument, and
`test/exec.unsupported.test.ts` checks the message of each stop. Notes for the next milestones:

- **Most of it already worked:** number formatting and parsing, interpolation, `StringBuilder`, records, patterns,
  iterators, `decimal`, `BigInteger`, `DateTime`, generic math and the collections run their real IL. What was missing
  was small: the enum names (`GetEnumValuesAndNames` from the metadata, `IsDefined` for `[Flags]`, the parent of an enum
  in its `MethodTable`), `new T()` and `Activator.CreateInstance` (the real code, over `GetActivationInfo`),
  `Double.ConvertToIntegerNative`, and a few natives.
- **A bug found on the way:** `RuntimeHelpers.GetHashCodeSlow` took its `ObjectHandleOnStack` for the object, so every
  hash code was written into the stack and never found again. Hash codes are now stable.
- **The clock comes from the host** (`Host.clock()`, nanoseconds since 1970). `MemoryHost` starts at 2026-01-01 UTC and
  moves on 1 ms at each reading, so runs are the same and a wait for the time to pass ends; `systemClock` is the real
  one. The local time zone is UTC. `Thread.Sleep` returns at once. `Random`, GUIDs and string hashes use the one
  generator with a fixed seed; a seeded `Random` matches `dotnet` exactly.
- **Stops** (`src/exec/unsupported.ts`, one `stop(keys, feature)` call each): threads, tasks and `async` methods,
  P/Invoke of the program, and reflection over members (`GetMethods` and the like). The message names the feature and
  the call of the program: `Threads are not supported: the program called System.Threading.Thread::.ctor (in P::Main).`
  Anything else without an implementation still stops with "The native method ... is not supported yet".
- **`Math` in the last bit: JavaScript's functions on purpose.** `Math` and `MathF` call JavaScript's `Math.*`. Its
  `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `exp`, `log`, `log10`, `cbrt`, `asinh`, `acosh`,
  `atanh` and `atan2` differ from the macOS C library in the last bit for 0.3% to 35% of arguments (measured over 4,000
  arguments each; the C library is not correctly rounded either for `tan`, `acos` and the inverse hyperbolic ones), and
  .NET itself differs between ARM64 and x64, so we do not chase bit equality. `sqrt`, `pow`, `log2`, rounding, `fmod`
  and the conversions are exact. `mathfn` checks the exact ones bit by bit and the others to 10 significant digits
  (4 for `MathF`).
- **An audit of the replacements** tried each one against the real IL. Gone, because their IL runs once the runtime
  call under them exists: the overrides of `Object.GetType` (now `GetRuntimeTypeFromHandleSlow`), `MemberwiseClone`
  (`AllocateUninitializedClone`), `GC.SuppressFinalize` and `ReRegisterForFinalize`, the type names (`ConstructName`),
  `CreateInstanceForAnotherGenericParameter`, `Thread.SleepInternal` (the one `Thread` object, `LowLevelMonitor` that
  times out, a few thread natives), `TryGetLocalTzFile` (the file calls say "no such file"), and the intrinsics of
  `Math.Abs`, `CopySign`, `IEEERemainder`, `Round`, `Truncate` (over `ModF`) and `ConvertToInteger`. `FullName` of a
  generic type now matches `dotnet` (the type arguments carry their assemblies). Kept: the intrinsics whose IL
  calls itself, and 2 overrides (`overrides.md`): the default comparers, which need `typeof(IEquatable<>)`, an open
  generic type (task `8k6k`). The module layer (`RuntimeModule` and `RuntimeAssembly` objects, the `MetadataImport`
  calls, `GetResource`, `CreateCustomAttributeInstance`, the field-info stubs and the cast cache) lets the real IL of
  `InitializeArray`, `CanCastTo`, `Namespace`, `SR.GetResourceString` (through `ResourceManager`) and
  `CustomAttribute.IsDefined` run. Custom attributes with named arguments are not supported yet.
- **Value types as keys:** `ValueType.GetHashCode` and `Equals` ask the runtime (`CanCompareBitsOrUseFastGetHashCode`,
  `GetHashCodeStrategy`), which are now answered, so a plain struct works as a dictionary key. `Equals` of a struct with
  a reference, a float or padding still reaches reflection and stops (`ValueType.Equals` compares the fields through
  `FieldInfo.GetValue`).
- `GC.Collect` does nothing and `GC.GetTotalMemory` is the bytes allocated; only the test collector of M7 collects.
- `tools/record` now clears `bin` and `obj` of a program before it builds: leftovers made the next build fail.

### M7: ready for the GC and the UI

- [x] Test collector, and the whole suite passing under it
- [x] Checkpoints by changed page, and `seek(step)` by restoring and replaying
- [x] The engine in a Web Worker, with step, run, pause and a limit; the `npm run il` command
- [x] README section on the design and on adding a native call or an override; notes for the step 2 plan

**Check:** for a set of programs, seeking to random steps gives exactly the same memory and state as running straight
there, with and without the test collector.

Done: every program of `programs/` matches `dotnet` with the test collector running after every allocation (Release) and
after every 13th (Debug and Release), 81 runs in `test/gc.test.ts`. Eight programs seek to a checkpoint, the places next
to it and random places, going back and forth, and the memory in use and the state are byte for byte those of a straight
run, with and without the collector (`test/engine.seek.test.ts`). `EngineServer` runs in a `node:worker_threads` worker in
a test, and in a browser through `src/engine/worker.ts` (`test/engine.server.test.ts`). `npm run il -- app.dll` replaces
`run:dll`. Notes for step 2:

- **A step is one instruction of the program.** What the host runs for an instruction (`Interpreter.invoke` from a native:
  the constructor of an exception, the static constructor that `RunClassConstructor` starts) is not counted, as the
  start-up code already was. Before, the nested instructions were counted and a limit could overshoot by a few, which made
  a seek to step *n* depend on how the run was cut into slices. Step 2 should treat such a native as one step, or choose
  to show its frames and count them, but not both ways.
- **The collector runs only between instructions**, when `Heap.gcPending` is set (by the allocation count) and the
  interpreter is not inside a call of the host: no TypeScript code holds an address then, so natives need no care beyond
  the state rule below. It waits while a `pinned` local holds a reference. Step 4 can reuse `Heap.forEachRoot`, `Root`
  (with `interior`) and `objectContaining`; the real collector needs real pinning (a `Root.pinned` flag) instead of waiting.
- **Roots found by the test collector that were missing:** a struct with only a `ref` field (`Span<T>`) is not `hasRefs`
  (it is not for the layout rules either), so `LoadedType.tracked` says "the collector has to look": it is what
  `tagType` uses. Cached `ldstr` operands held the address of the interned string; they hold the text now. Run state in
  `WeakMap`s of the natives (GC handle blocks, the one `Thread`, module objects, hash code generator, RVA data) moved to
  `defineState`, which the interpreter copies and visits.
- **Checkpoints** (`Engine`): `Interpreter.snapshot()` and the pages that changed, found by comparing the memory in use
  (`usedRanges()`: statics, type tables, the heap space, the stack up to its last tag) with a copy of the last checkpoint.
  There is no write tracking, on purpose. `seek` restores the nearest checkpoint and runs forward; `Engine.interval`
  defaults to 100,000 instructions. Measured on `recursion` (800,000 instructions, 60,000 frames deep): the 8 checkpoints
  add 0.2 s to a run of 0.28 s, and a seek from the end back by one instruction takes 0.13 s (for `linq`, 0.07 s). The frames are copied (`copyFrames`), so a state can be restored any number of times. Step 2's "back" is
  `seek(steps - 1)`; if that is too slow for a deep program, take checkpoints more often near the current step.
- **The host is part of the state.** `Host.snapshot` and `restore` (optional) hold the input position, the clock and the
  output written so far; `MemoryHost` has them. The worker sends only new output, and `reset` when a seek took some away.
- **The worker's libraries come in `init`**, already decompressed, as `Record<name, bytes>`. A page cannot know which
  libraries a program needs, so step 2 must either send all that the program could reference (the names are in its
  metadata, and transitively in theirs) or load them lazily (a synchronous `XMLHttpRequest` works in a worker). The
  pack is Brotli, which a browser `DecompressionStream` does not do; ship the pack as gzip or add a small decoder.
- `GC.Collect` still does nothing: only the allocation count triggers the test collector.
- Not done: the Worker has no `getState` command to read frames, stack and memory for drawing. Step 2 adds what it needs on
  top of `Engine` (`it.frames`, `it.tags`, `it.mem`, `it.heap`); they are all there to read.

## Risks

| Risk                                                                                             | Response                                                                                    |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| CoreLib reaches too much runtime-internal code                                                   | M4 finds out early. Override the methods that cannot work, each with its reason             |
| The real `Console` puts its own objects (writer, buffers, encoder) on the heap that learners see | Nothing to do in step 1. Step 3 should hide objects that library code allocated, by default |
| Too slow in JavaScript                                                                           | Measured at M4. Optimise only what the measurements show                                    |
| A missed root causes strange corruption                                                          | Slot tags from the start, and the test collector                                            |
| A new .NET version changes internals                                                             | Version pinned. Upgrading is a deliberate task, guarded by the tests                        |
| User programs target an older .NET                                                               | They run on the pinned version's libraries; note it in the output                           |

## Assumptions to confirm

- Commits go on `main`, as in assembly-visualizer; M0 writes that into `AGENTS.md`.
- The licence is the same as assembly-visualizer's.
- The name stays `il-visualizer`.
