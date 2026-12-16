# il-visualizer

A headless .NET IL interpreter in TypeScript. It loads .NET DLLs, runs them together with the real .NET libraries, and
aims to match the output and exit code of `dotnet app.dll`. Step 1 of the roadmap in `.alta/plans/`.

## Tools

| Command | What it does |
|---|---|
| `npm run pack` | Builds the library pack in `pack/` from the pinned runtime pack (trimmed of native code only, every library rooted), and fails if a library, type or method is missing. Needs the .NET SDK. |
| `npm run record` | Builds each program of `programs/` in Debug and Release, runs it with real `dotnet` (invariant globalization), and records output, exit code and unhandled exception type. |
| `npm test` | Unit tests. They need no .NET SDK. |

The pinned .NET version and platform are in `tools/pinned.json`.
