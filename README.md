# il-visualizer

A headless .NET IL interpreter in TypeScript. It loads .NET DLLs, runs them together with the real .NET libraries, and
aims to match the output and exit code of `dotnet app.dll`. Step 1 of the roadmap in `.alta/plans/`.

## Tools

| Command | What it does |
|---|---|
| `npm run pack` | Builds the library pack in `pack/` from the pinned runtime pack (trimmed of native code only, every library rooted), and fails if a library, type or method is missing. Needs the .NET SDK. |
| `npm run record` | Builds each program of `programs/` in Debug and Release, runs it with real `dotnet` (invariant globalization), and records output, exit code and unhandled exception type. |
| `npm run check:metadata` | Compares the TypeScript metadata reader with `System.Reflection.Metadata` line by line, for CoreLib, Linq, Collections and every program (or the files you name). `-- --record` rewrites the dumps in `programs/*/dll/*/metadata.txt`. Needs the .NET SDK and the pack. |
| `npm run disasm -- <Type> [method]` | Prints the decoded IL of a library type (or `--dll=app.dll`), with the names its tokens stand for. Needs the pack. |
| `npm run il -- app.dll [args]` | Runs a console program and prints what `dotnet app.dll` prints, with the same exit code. When the interpreter has to stop (a feature it does not have), it says why on standard error, with the frames of its stack, and exits with 1. `--stats` adds the instruction count and time; `--gc=<n>` runs the test collector after every `n` allocations. Needs the pack. |
| `npm run audit -- [example ...]` | Plays steps of the examples in Chromium and lists what the redraw at the end of each play changes on screen (`src/web/audit.ts`): every line is something that popped instead of animating. Prints the kinds with counts and writes the whole list to `out/audit.txt`. |
| `npm test` | Unit tests. They need the pack (`npm run pack`) and fail without it; they need no .NET SDK themselves. |

The pinned .NET version and platform are in `tools/pinned.json`.

## Layout

- `src/pe/`: PE file, metadata tables, signatures, custom attributes, method bodies, and assembly resolution with type forwards.
- `src/types/`: loaded types (generics, layout, method tables, interface maps) and method and field resolution.
- `src/mem/`: the flat memory, the heap (objects, strings, arrays, statics), handles and roots.
- `src/engine/`: `Engine` (run, step, `seek` to any instruction by checkpoints and replay), and `EngineServer`, the commands and events of the Web Worker (`worker.ts` is its entry point).
- `src/exec/`: the IL decoder and the interpreter. `interp.ts` has one implementation of each opcode; `natives.ts` and `intrinsics.ts` hold the methods written in TypeScript, and `overrides.md` lists the ones that replace real IL, with the reason.

## How it works

A program and the real .NET libraries (IL only, from the pack) run in one flat memory. Reading order for the code:

1. `pe/` reads the DLLs. `types/` loads types on first use, with the layouts of 64-bit CoreCLR.
2. `mem/` is the memory. An address is an offset; objects, strings and arrays have the real layouts, and the type
   pointer of an object is the address of a `MethodTable` written into the memory (`typetable.ts`), because library
   code reads it.
3. `exec/` runs methods. Each method is decoded once, on its first call. Calls push a `Frame` and never recurse in
   JavaScript. Arguments, locals and the evaluation stack are 8-byte slots in the stack region, each with a **tag**
   (`Tag` in `kinds.ts`) that says what it holds; the tags are how the collector finds the roots.
4. `Interpreter.step`, `run(until, limit)` and `invoke` are the ways in. One step is one instruction of the program:
   what the host runs for it (the constructor of an exception that the runtime raises) is part of that instruction.

The rule for library methods is to **run the real IL**. The interpreter's own code is needed only where there is no
IL (internal calls, P/Invokes, JIT intrinsics), or where the IL depends on the internals of the real runtime.

### Adding a native call or an override

The first time a method is called, the interpreter looks it up in `NATIVES` (`natives.ts`), by `Namespace.Type::Method`
(without type arguments, overloads share a key; `applies` tells them apart), or by the entry point of a P/Invoke.

```ts
// A method with no IL: an internal call. `base` is the address of the first argument; each takes one 8-byte slot.
native('System.Foo::Bar', (it, m, base) => it.dv.getInt32(base, true) + 1);
// A P/Invoke, by the name of its entry point in the native library.
pinvoke('SystemNative_Baz', (it, m, base) => 0);
// A JIT intrinsic: its IL only calls itself, or throws.
intrinsic('System.Foo::Qux', (it, m, base) => 0);
// A method with IL that cannot work here. Say why; the reason is also listed in `src/exec/overrides.md`.
override('System.Foo::Quux', 'It reads the real MethodTable.', (it, m, base) => 0);
```

- The result is a number (32-bit values, floats, references) or a bigint (64-bit values); a native that pushes its own
  result (a struct) returns `PUSHED`. An exception is raised with `it.raise('System.Foo.Exception', message)`.
- **Never keep an address across an allocation in a way the collector cannot see.** Natives run between two
  instructions, and the test collector only runs between instructions, so an address is safe inside one native call, even
  across `it.invoke`. An address that must outlive the call goes into a handle (`it.heap.handles`), or into state that
  the collector can visit (below).
- State that belongs to the run, such as a table of addresses that a native made, is declared with `defineState`
  (`state.ts`) and read with `it.state(def)`. It gets `clone` (so that checkpoints can copy it) and `roots` (so that the
  collector can update the references in it). Do not keep run state in a module-level variable or a `WeakMap`: a
  checkpoint would not restore it.
- An override needs a row in `src/exec/overrides.md`; `test/exec.overrides.test.ts` checks that the list and the code
  agree. Slow or long IL is not a reason for an override by itself.
- A feature the interpreter does not have (threads, `async`, reflection over members) is `stop(...)` in `unsupported.ts`:
  it ends the run with a message that names the feature and the call.

### Checkpoints, `seek` and the test collector

`Engine` takes a checkpoint every `interval` instructions: `Interpreter.snapshot()` (frames, registers, tags, handles,
statics, the state of the natives, the host) and the **pages of the memory that changed** since the last one. `seek(n)`
puts back the nearest checkpoint before `n` and runs forward, which gives exactly the state of a straight run. That
holds because the run is deterministic: a fixed clock, a seeded generator, one thread, hash codes from a generator and
a collector that triggers on allocation counts. A new source of nondeterminism breaks `test/engine.seek.test.ts`.

`Heap.gcEvery = n` turns on the **test collector**: after every `n` allocations the next instruction boundary runs a copying
collection (`Heap.collect`) that moves every live object and fills the old space with junk. A reference that the
collector does not find, or does not update, then fails at once. `test/gc.test.ts` runs all programs under it. It waits while
a `pinned` local holds a reference (`fixed`), because the pointer that `fixed` makes is a plain number. It is not the
collector of step 4.

### The engine in a worker

`src/engine/worker.ts` is the entry point of a Web Worker. The page sends commands (`protocol.ts`: `init` with the
program, the IL of the libraries it may use and its standard input; then `step`, `run` with an optional limit, `pause`,
`seek`) and gets one `stopped` event for each, with the instruction count, the status and the new output (`reset` when
going back took output away). A `run` goes on in slices of 50,000 instructions and gives the channel a turn between them,
so that `pause` can arrive. The libraries are passed in the `init` command, already decompressed: the page decides how it
fetches them (the pack is gzip, which browsers decode with a `DecompressionStream`).

## The site

`npm run dev` serves the page, `npm run build` builds it into `dist/` and `npm run preview` serves that build. `public/`
is generated by `npm run site:prepare` (the pack and the examples), so run `npm run pack` once first. `npm run e2e`
builds the site and drives it in Chromium (`npx playwright install chromium` once).

### The page

The picker lists the teaching examples of `programs/examples.json` (id and title; the first is the default). To add one,
make a program in `programs/<id>/` like the others, run `npm run record -- <id>` and `npm run check:metadata -- --record`,
and add it to the list; an `input.txt` beside it fills the standard input box.

A share link is `#<example>@<engine step>`: the Share button copies it, and the address follows every step. Opening it
makes the engine `seek` to that step, with nothing animated.

To animate a new effect: the describer (`src/describe/describe.ts`) says what moved in a `Trace`; the choreographer
(`src/web/choreo.ts`) plays each `Effect` kind. Add the kind to `types.ts`, produce it in the describer, play it in the
choreographer, and the corpus test and `test/web.choreo.test.ts` will check it against real states. Every opcode needs
a title, an explanation and pseudo-code in `src/describe/texts.ts`.

The site is deployed to GitHub Pages by the `deploy` job of `.github/workflows/ci.yml`, which `needs` the `unit` job and
runs on pushes to `main` only. Enable it once under Settings > Pages > Source: GitHub Actions.
