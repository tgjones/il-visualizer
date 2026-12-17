---
title: "Step 2b: compile C# in the browser, map it to the IL"
status: draft
created: 2026-12-17
summary: Users type C# instead of dropping a DLL. Roslyn runs in a Web Worker on the .NET WebAssembly runtime and produces a Debug DLL and a portable PDB; the Run view shows each C# statement with its IL beneath it. Dropped DLLs use the same Run view.
---

# Step 2b: compile C# in the browser, map it to the IL

Read the [roadmap](2026-12-16-roadmap.md) first: its decisions apply here. This step sits between step 2 (one method on
screen) and step 3 (calls and heap). It is named 2b so that the numbers in the other plans stay valid.

## Goal

A learner types C# in an editor, presses Run, and steps through the program. Each C# statement is a header line with the
IL it compiled to beneath it, and the locals have their real names. A dropped DLL goes through the same Run view, with
fewer details when it has no PDB or source.

**In scope:** Roslyn on WebAssembly in a Worker; a reference-assembly pack; a portable PDB reader; the `Program` type;
the Edit and Run layouts; diagnostics in the editor; the mixed C# and IL view; C# source in share links.

**Not in scope:** IL preview while typing; a Release toggle; IntelliSense and completion; multiple source files; NuGet
packages; running Roslyn in our own interpreter (it needs threads and `Task`, which step 1 leaves out).

## Decisions

| Topic | Decision | Why |
|---|---|---|
| Compiler | Roslyn on the .NET WebAssembly runtime (a `wasmbrowser` app with `[JSExport]`, not Blazor), in its own Worker, loaded only when the first C# is compiled | Stock compiler, no server; people who only drop DLLs never download it |
| Output | Console application, Debug optimisation, portable PDB, deterministic, top-level statements allowed | Matches "locals are roots until return"; clean sequence points; real local names |
| References | The reference pack of the pinned .NET version, built by `tools/pack` | Output references `System.Runtime` as `dotnet build` output does, so the type-forward path of M1 is the one real programs use |
| Versions | Roslyn package and the SDK that builds the host are pinned next to `tools/pinned.json` | Output must equal the SDK's, so that a test can compare them |
| Program | The Run view takes one `Program` whatever its origin (below) | One Run view for both inputs |
| Layouts | **Edit** and **Run** are separate layouts. IL and C# never appear next to text being edited | The IL on screen is always the IL of the C# on screen |
| Editor | Monaco in both modes, one instance for C# programs | Cursor, scroll and undo survive Edit to Run to Edit; assembly-visualizer's setup is copied |
| Sharing | A link holds the compressed C# and the step. Links to dropped DLLs do not exist | A DLL does not fit in a link; examples are `.cs` files |

```ts
interface Program {
  dll: Uint8Array;
  deps: Uint8Array[];     // user libraries dropped beside it
  pdb?: Uint8Array;       // from Roslyn, or dropped in
  source?: SourceText;    // the exact text the PDB maps to (a copy, never the live editor buffer)
}
```

| Program | Run view shows |
|---|---|
| Compiled C# | C# headers with their IL, real local names |
| DLL with PDB and source (embedded or dropped) | The same |
| DLL with a PDB, no source | IL with the PDB's local names; headers show file and line only |
| Bare DLL | IL only, with `V_0` names |

IL only is the mixed view with no headers, so there is one renderer.

## Design

```mermaid
flowchart LR
  E[Edit: Monaco] -->|source| W[Compiler Worker: Roslyn on WASM]
  R[Reference pack] --> W
  W -->|dll, pdb| P[loadProgram]
  D[Dropped files] --> P
  P -->|Program| I[Interpreter Worker]
  I -->|trace + IL offset| M[Mapper: PDB]
  M --> V[Run: mixed view]
```

### Compiler host

- A small .NET project (`compiler/`) built with the pinned SDK and published as static files. Its one function is
  `compile(source, options) -> { dll, pdb, diagnostics }`. Diagnostics carry id, severity, message and a span.
- The Worker keeps one `CSharpCompilation` alive and swaps the syntax tree, so later compiles are cheaper than the first.
- Language version, nullable and implicit usings are fixed in the host. Implicit usings are **off**: the starter
  template shows its `using` lines, which teaches what is in scope. Decide at C0 if that is too hard on beginners.
- Files are served precompressed (Brotli) with the right MIME types for `.wasm`. The licence notice for Roslyn goes
  beside the .NET one.

### Reference pack

`tools/pack` also downloads `Microsoft.NETCore.App.Ref` for the pinned version and writes the reference assemblies
(metadata only) to the pack, compressed. They are generated, not committed, and cached in CI under their own key.

### PDB reader

The metadata reader of M1 knows the ECMA tables only. A portable PDB is the same file format with the debug tables
(`Document`, `MethodDebugInformation`, `LocalScope`, `LocalVariable`, `LocalConstant`, `ImportScope`,
`StateMachineMethod`, `CustomDebugInformation`) and a `#Pdb` stream. The step adds those tables to the schema and
decodes:

- sequence points (IL offset, start and end line and column, hidden marker `0xFEEFEE`), as delta-encoded blobs;
- local variable names and the IL range of each scope;
- embedded source (a custom debug information record, deflate-compressed), when present.

### Mapper

`map(method, ilOffset) -> { span?, hidden }`, where a hidden point or an offset with no point inherits the previous
point. The same table, read the other way, gives the IL range of a statement. The step-by-statement command runs until
the mapped statement changes.

### Edit and Run

- **Edit.** Monaco with C# and the diagnostics of the last compile (squiggles and a list). A dropped DLL turns the
  editor area into a read-only summary: entry point, referenced libraries and whether each was found, PDB yes or no,
  and "Start from C# instead". Typing or choosing an example replaces the DLL.
- **Run.** The compile succeeded (or the DLL validated). Monaco goes read-only on the snapshot and the IL appears under
  each statement. Edit returns to the same text, scrolled to the statement the run was paused on.
- **Run with nothing changed** hashes the source and options, and restarts the existing DLL without calling Roslyn.
- **Drop anywhere.** A dropped DLL is validated at once, with the errors of M1 (native launcher, no entry point,
  .NET Framework, mixed-mode, missing dependencies) shown in Edit as explanations. A valid one goes straight to Run.
- **Library frames** have no PDB: the code column shows IL and "no source".
- **Layout** of the code column, the strip and the machine follows the roadmap's visual principles and the sizes
  assembly-visualizer uses. Steps 3 and 4 add the right-hand column.

### Mixed view in Monaco

The C# model stays the real model. IL rows are view zones under the last line of each statement; the current statement
is a decoration with a dashed marker for the next one. Animations need the element of the current instruction. This is
the open point of C5: if Monaco does not keep zone elements alive off screen, use a generated read-only IL model in the
same editor, positions from `getScrolledVisiblePosition`. A DLL with no source always uses the generated model.

## Testing

- **Compiler equality:** each source in `programs/` compiled by the Worker equals the DLL the SDK builds, in Debug,
  byte for byte. Differences mean a host setting or version differs.
- **PDB reader:** sequence points, locals and scopes for every program (and for CoreLib's own PDB, if it can be
  fetched) compared with `System.Reflection.Metadata`, as `check:metadata` does for the ECMA tables.
- **Mapping:** for each program, every executed IL offset maps to a span inside its source, and a recorded list of
  `(step, line)` pairs for a few programs is checked.
- **Programs:** compiled sources run through the interpreter and match the recorded `dotnet` results.
- **UI:** screenshots of Edit and Run at the sizes assembly-visualizer uses; a test for each transition.

## Work

One commit per milestone, when its checks pass. C0 to C4 need no UI and can run before step 2; C5 needs step 2.

### C0: spike (go or no-go gate)

- [ ] A `wasmbrowser` host compiles Hello World against the reference pack, in a Worker, in a page served by `vite`
- [ ] Measure and write the numbers into this plan
- [ ] Try view zones in Monaco: stable elements for the current instruction while scrolling a long method

| Question | Proposed target | If missed |
|---|---|---|
| Download for the first compile (runtime, Roslyn, references; Brotli) | under 25 MB | Trim Roslyn and the references; fetch only the references a program names |
| First compile of Hello World | under 5 s | Warm-up compile while the editor loads; look at AOT for the hot assemblies |
| Next compile of a 50-line change | under 1 s | The same |
| Worker memory | under 500 MB | Smaller reference set |
| Do view zones keep the instruction elements? | yes | Generated IL model (see Design) |

If the download or the time is far over, stop: keep dropped DLLs with PDBs, and move the PDB reader and mapper (C3) into
step 5 as the roadmap had it.

### C1: reference pack

- [ ] `tools/pack` writes the reference assemblies of the pinned version, and checks that every assembly the pack
      references has a reference assembly
- [ ] CI caches them under their own key

**Check:** the list in the manifest matches the reference pack; CI passes from a clean cache.

### C2: compiler host

- [ ] `compiler/` project, pinned Roslyn and SDK, publish script, `compile` function and diagnostics
- [ ] Worker wrapper in TypeScript with one message type each way; cancel a compile that a newer one replaces
- [ ] CI builds the host (the wasm workload, its own cache key)

**Check:** the compiler-equality test passes for all of `programs/`; error and warning diagnostics have spans that
point at the right text.

### C3: PDB reader and mapper

- [ ] Debug tables in the schema; `#Pdb` stream; sequence points, locals, scopes, embedded source
- [ ] `map` and its reverse, with hidden points handled

**Check:** reader output equals `System.Reflection.Metadata` for every program's PDB; mapping tests pass.

### C4: `Program` and `loadProgram`

- [ ] `loadProgram(files)` finds the DLL, PDB and dependencies, validates, and returns a `Program` or explained errors
- [ ] The interpreter takes `Program`; the interpreter reads local names from the PDB when it has one

**Check:** each M1 error case has a test for its message; a program from the compiler and the same program from the
SDK run the same.

### C5: UI (after step 2)

- [ ] Edit and Run layouts, transitions, the DLL summary, diagnostics, drop anywhere
- [ ] Mixed view, IL-only view, statement-level stepping, hover links between C# and IL
- [ ] Share links with compressed C#; examples as `.cs` files; starter template

**Check:** the transition tests and screenshots pass; a shared link opens at the same step.

## Risks

| Risk | Response |
|---|---|
| Roslyn on the WebAssembly interpreter is too slow or too large | C0 measures before anything else is built |
| Host output differs from the SDK's | Same pins and a byte-for-byte test |
| Learners type `async`, threads or reflection, which compile and then stop | The stop message of step 1 names the feature and method; the starter template avoids them |
| A new .NET version changes Roslyn, the references and the library code together | They are one pin, and upgrading is a deliberate task |
| Monaco view zones do not suit the animations | The generated-model fallback is already part of the design |

## Open questions

- [ ] Implicit usings off: does it make the first minute too hard?
- [ ] Is the PDB of CoreLib available, so that "step into" a library method could show its source? Probably not
      worth it; check only if cheap.
- [ ] A Release toggle and an IL preview while typing are possible later; neither is planned.
