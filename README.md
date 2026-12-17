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
| `npm run run:dll -- app.dll [args]` | Runs a program in the interpreter and prints how it ended; on a failure, the frames of its stack. Needs the pack. The real `npm run il` comes with milestone 7. |
| `npm test` | Unit tests. They need the pack (`npm run pack`) and fail without it; they need no .NET SDK themselves. |

The pinned .NET version and platform are in `tools/pinned.json`.

## Layout

- `src/pe/`: PE file, metadata tables, signatures, custom attributes, method bodies, and assembly resolution with type forwards.
- `src/types/`: loaded types (generics, layout, method tables, interface maps) and method and field resolution.
- `src/mem/`: the flat memory, the heap (objects, strings, arrays, statics), handles and roots.
- `src/exec/`: the IL decoder and the interpreter. `interp.ts` has one implementation of each opcode; `natives.ts` and `intrinsics.ts` hold the methods written in TypeScript, and `overrides.md` lists the ones that replace real IL, with the reason.
