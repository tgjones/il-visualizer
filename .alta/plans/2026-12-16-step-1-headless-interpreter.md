---
title: "Step 1: headless IL interpreter"
status: approved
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

| Fact | Consequence |
|---|---|
| The whole CoreLib, IL only, is 5.6 MB, or 1.4 MB with Brotli; `System.Linq` is 197 KB and `System.Collections` 99 KB | Ship whole libraries, so no guessing what a program will need |
| All 181 framework libraries, IL only, are 23 MB, or 6.9 MB with Brotli | Pack them all, but load each one only when a program needs it |
| A library that is not rooted loses code: `System.Private.CoreLib` drops from 44,810 methods to 15,711 in a "Hello" program. Rooted, every library keeps all its types and methods | Root every library, and have the script check it |
| CoreLib has 42,651 methods with IL | Decode methods on first call, never up front |
| 200 internal calls and 486 P/Invokes have no IL | Implement only what programs reach; the rest stop with a clear message |
| A rough scan finds about 5,300 small methods that call themselves, as JIT intrinsics do; nearly all are ARM vector instructions | Report hardware support as false, then implement the few others (`Interlocked`, `Volatile`, `Math` and so on) |
| `Console.WriteLine("Hello")` makes the JIT compile about 90 methods more than an empty program. They are ordinary IL (streams, encoding, locks) above a few native calls such as `SystemNative_Write` | Run the real `Console`, and implement only those native calls |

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

| Requirement | How |
|---|---|
| Exact roots | `forEachRoot` visits frames (using slot tags and local types), statics, handles and interned strings |
| Interior `ref`s | The heap can find the object that contains any address |
| One write path | Every reference store goes through `writeRef`, including struct copies and array copies |
| Deterministic trigger | Allocation counts bytes; nothing depends on time |
| Proof | A simple **copying collector for tests** moves every live object at every Nth allocation and fills the old space with junk |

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

- [ ] Decoder; constants, arguments, locals, arithmetic, comparison, conversion, branches, `switch`
- [ ] Calls, `newobj`, fields, arrays, static constructors, boxing, indirect loads and stores, `localloc`, block copies
- [ ] `callvirt`, interface calls, `constrained.`, `ldftn`, `calli`, delegates including multicast
- [ ] `castclass`, `isinst`, `ldtoken`, `typeof`

**Check:** opcode tests match. Programs that only return an exit code match, such as recursion, sorting and virtual calls.

### M4: the real libraries (go or no-go gate)

This is the riskiest milestone. Do it before polishing anything earlier.

- [ ] Startup: set up the minimum state CoreLib expects, without running the real runtime startup
- [ ] Intrinsics and internal calls for strings, spans, `Unsafe`, `Interlocked`, `Math` and `RuntimeHelpers`
- [ ] Type objects, `EqualityComparer<T>.Default` and `Comparer<T>.Default`
- [ ] Real `Console` output and input, over our `SystemNative_*` calls
- [ ] Run the list, dictionary and LINQ programs, measure, and write the numbers into this plan

**Check:** those programs match `dotnet`. Then look at:

| Question | Proposed target | If missed |
|---|---|---|
| Time from loaded pack to the first user instruction | under 0.5 s | Do more ahead of time in the pack |
| Extra time for the first `Console.WriteLine` | under 0.1 s | Find the slow part; overriding `Console` is the last resort |
| Time for a typical LINQ sample at full speed | under 1 s | Faster `int64` and decoded form; then compile hot methods to JavaScript |
| Number of methods we had to write | under about 150 | Report which areas need them, and decide with the user |
| Number of those that override real IL | under about 20 | The same |

Stop here and report to the user before going on.

### M5: exceptions

- [ ] Two passes: find the handler, then unwind; `catch`, `filter`, `finally`, `fault`, `rethrow`, nested cases
- [ ] Exceptions the runtime raises: null reference, index, cast, division, overflow, stack overflow, array type
- [ ] Failing static constructors; exception messages from resources; unhandled exceptions end the run properly

The two passes are separate, observable stages, because step 5 will show them.

**Check:** exception programs match `dotnet`. Compare the type and message of unhandled exceptions, not stack trace text.

`foreach` over a list compiles to `try`/`finally`. Until M5, M4 supports only the normal, no-throw path through it.

### M6: breadth

- [ ] Number formatting and parsing, string interpolation, `StringBuilder`, enum names
- [ ] Records, iterators, pattern matching, collection expressions, ranges, `decimal`, `DateTime` with a fixed clock
- [ ] Seeded `Random`, stable hash codes, and a repeatable GUID source
- [ ] Clear stops for threads, `async`, P/Invoke and unsupported reflection

**Check:** every program matches in Debug and Release, and each unsupported feature has a test for its message.

### M7: ready for the GC and the UI

- [ ] Test collector, and the whole suite passing under it
- [ ] Checkpoints by changed page, and `seek(step)` by restoring and replaying
- [ ] The engine in a Web Worker, with step, run, pause and a limit; the `npm run il` command
- [ ] README section on the design and on adding a native call or an override; notes for the step 2 plan

**Check:** for a set of programs, seeking to random steps gives exactly the same memory and state as running straight
there, with and without the test collector.

## Risks

| Risk | Response |
|---|---|
| CoreLib reaches too much runtime-internal code | M4 finds out early. Override the methods that cannot work, each with its reason |
| The real `Console` puts its own objects (writer, buffers, encoder) on the heap that learners see | Nothing to do in step 1. Step 3 should hide objects that library code allocated, by default |
| Too slow in JavaScript | Measured at M4. Optimise only what the measurements show |
| A missed root causes strange corruption | Slot tags from the start, and the test collector |
| A new .NET version changes internals | Version pinned. Upgrading is a deliberate task, guarded by the tests |
| User programs target an older .NET | They run on the pinned version's libraries; note it in the output |

## Assumptions to confirm

- Commits go on `main`, as in assembly-visualizer; M0 writes that into `AGENTS.md`.
- The licence is the same as assembly-visualizer's.
- The name stays `il-visualizer`.
