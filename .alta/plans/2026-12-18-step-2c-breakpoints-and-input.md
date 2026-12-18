---
title: "Step 2c: breakpoints and interactive input"
status: draft
created: 2026-12-18
summary: Click the IL gutter to set a breakpoint, and Run, Step over and Step out stop on it; a program that reads standard input pauses and asks the learner to type, instead of reading a text box filled in before it starts. Both stay exact under Back and share links.
---

# Step 2c: breakpoints and interactive input

Two features that step 2 left as open questions, wanted but not yet scheduled. Read the
[step 2 plan](2026-12-17-step-2-one-method.md) first (the stepper, the engine's checkpoints, the page) and the
[step 2a plan](2026-12-18-step-2a-animation-without-pops.md) (the stage that these features draw into). This plan does not
say when it is done relative to 2a and 2b: it depends on neither, and neither on it, except where noted.

## Goal

1. A learner clicks the gutter beside an IL instruction and a red dot appears. **Run** (and Step over, and Step out)
   stop when the program is about to execute that instruction, in any method it reaches, library code included.
   Clicking again removes it. "Run to here" is a one-off breakpoint.
2. A program that reads standard input (`Console.ReadLine`, `Console.Read`, `Console.In`) runs until it needs a byte
   that is not there. The page shows the console with a prompt; the learner types a line, presses Enter, and the run
   goes on. Back, Reset and a share link replay the same input at the same points.

**In scope:** breakpoints (set, show, stop, persist, share); a pause-for-input protocol; the console as an input line;
the input log and its replay; the example input box as "typed ahead"; tests; README. **Not in scope:** conditional
breakpoints, hit counts, watch expressions, breakpoints on C# lines (step 2b adds C# statements; its mapping then gives
a breakpoint on a statement for free from the IL one), `Console.ReadKey` and raw terminal modes, input from files
or DLL drops.

## Decisions

### Breakpoints

| Topic | Decision | Why |
|---|---|---|
| Key | A breakpoint is a **method and an IL offset**, the same address the IL pane shows (`IL_0021`). Methods are named by assembly, type and signature, not by the per-run method id | It survives Reset, a new load, a share link, and (with 2b) a recompile of unchanged code |
| Mechanism | **Patch the decoded code.** A breakpoint replaces `dec.op[pc]` with a pseudo-opcode (`Op.Break`, which the decoder already knows and no program runs) and keeps the original in a side table. The interpreter's `case Op.Break` looks the breakpoint up and, if it is armed, stops *before* the instruction; on resume it runs the original | The hot loop gets no check. A "stop at pc X" test in the loop would slow every program; this costs nothing until a breakpoint is hit |
| Real `break` instructions | A `break` in the IL (`System.Diagnostics.Debugger.Break`) is a no-op as today; the side table tells them apart | Library code contains them |
| Stopping | A new stop reason `breakpoint`, with the method and pc, next to `paused`, `exited`, `limit`, `error`. It ends `run`, `stepOver` and `stepOut` (a step over that would run across a breakpoint stops *at* it, in the callee) | This is what a debugger does, and what makes "Run to the interesting method" work |
| Step into | Never stops on the breakpoint it starts from: the first instruction after a stop executes | A breakpoint is "before this instruction"; stepping from it must move |
| Back and seek | Breakpoints are **off while the engine replays** (`seek`, checkpoint restore, Back's walk) and on for forward runs the learner asks for | Replaying to a step must land exactly there, whatever is set. Determinism does not depend on them |
| Where they live | The page owns the set; it sends the whole set with `setBreakpoints`, and the worker patches methods that are decoded and patches the others when they decode | The worker's methods decode lazily; the set is small |
| Persistence | `localStorage` per example. In a share link: optional `&b=<method>:<offset>,...`, off by default when the link has none | A link opens at a step; breakpoints are the learner's, but a teacher may want to share them |
| Gutter | Monaco's glyph margin: click toggles; a dim dot on hover; the current instruction keeps its arrow. Keys: F9 toggles at the current line, "Run to here" in the context menu (a temporary breakpoint that clears when hit) | Familiar from every debugger |
| A breakpoint that is hit | The strip says "Stopped at a breakpoint" with the method name; Run becomes Continue | The reason for a stop is part of what the page teaches |
| Library breakpoints | Allowed. Library methods show their IL in the pane when stepped into; a breakpoint can be set there once it is on screen | Library IL is part of the product (step 2 decision) |

### Interactive input

| Topic | Decision | Why |
|---|---|---|
| When it blocks | The read native (`SystemNative_Read` on fd 0) finds no bytes and the input is not closed: it **stops before consuming anything**, with the pc left at the call, and the stop reason is `input` | The instruction is then re-executed after the input arrives; nothing about it ran twice |
| What blocks | Only reads of fd 0. A read that gets some bytes returns them, as today. End of input is an explicit **Ctrl+D / "End of input"** the learner chooses (a read then returns 0) | Matches a terminal, and a program that reads until `null` can be finished |
| One step | The blocked read is one step, like any native (step 2: a native is always one step). The engine does not count the stop as a step; submitting input and resuming does the instruction | The step numbers in links stay valid |
| The input log | Everything the learner submits is logged with **the step at which the engine blocked**: `[(step, bytes)]`. Replay (seek, Back, Reset-with-replay, a link) makes chunk *k* available exactly when the engine reaches its blocked step again | Without it, a replay with all the input at hand returns different read sizes (`read(fd, 4096)` would return later lines too) and the run diverges |
| Typed ahead | The "Standard input" box of step 2 becomes **typed-ahead input**: bytes already available at step 0 (the examples fill it). Reads served from it never block. When it is exhausted and not closed, the next read blocks and asks | One mechanism; the recorded examples (with `input.txt`) work as before; an empty box makes the program interactive |
| Echo | The line the learner types appears in the console, in a style of its own (as a terminal echoes), and is part of the replay | The console should read like a session |
| Checkpoints | The host's snapshot holds the read position, the available length and the closed flag (as it holds the position today); the log is kept beside the engine, not in the checkpoints | Checkpoints stay small; the log is the input's history |
| Share link | `&in=<base64 of the log>` (steps and bytes) when the log is not empty | A link must reproduce an interactive run |
| `Console.IsInputRedirected` | Stays true; no terminal features | Same programs, same behaviour as the recorded runs against `dotnet` |
| Animated Run | The play stops at `input`; Continue after Enter | |
| Instant Run and slices | A slice that blocks ends the run with `input`, as with `paused` | |

## Design

### Breakpoints

```mermaid
flowchart LR
  G[IL gutter click] --> P[page: set of method + offset]
  P -->|setBreakpoints| W[worker]
  W --> D[patch dec.op of decoded methods; pending list for the rest]
  D --> I[interpreter: case Op.Break]
  I -->|armed| S[stop: breakpoint, method, pc]
  I -->|not armed or Back| O[run the original instruction]
```

- `src/exec/breakpoints.ts`: the table (`Map<method, Map<pc, originalOp>>`), `arm(method, pc)`, `disarm`, and the
  rule for replaying: `Interpreter.replaying` is true inside `Engine.seek` and checkpoint restores.
- The decoder keeps the original op array; the patch writes into the array the interpreter reads. Methods that are
  decoded later get their breakpoints from the pending list at decode time. Generic instantiations share IL, so a
  breakpoint in a generic method arms every instantiation's decoded copy (they are separate decoded bodies).
- `Interpreter.run(until, limit)` returns a new `StopReason`; `Stepper.stepOver`/`stepOut` pass it up; `Engine` stores
  the stop (method, pc) for the view.
- After a stop the engine's pc is on the patched instruction. `step` and `run` start by executing the original
  instruction **once** without re-triggering the breakpoint (a `skipBreak` flag for the first instruction), so a step
  from a breakpoint moves.
- **Back from a breakpoint** is unchanged (step 2's Back): the walk replays with breakpoints off.
- The page (`src/web/il.ts`): glyph decorations from the set and the current method's listing (offset by `il`); click
  and F9 toggle; the set is keyed by method name and offset; the listing of a method already carries both.
- Controls: Run becomes **Continue** after a breakpoint stop; the strip shows why it stopped; the breadcrumb is
  unchanged.

### Interactive input

```mermaid
sequenceDiagram
  participant U as Learner
  participant P as Page (console)
  participant W as Worker (engine)
  W->>W: read(fd 0): no bytes, not closed
  W-->>P: stopped (input) at step s
  P->>U: prompt in the console
  U->>P: types a line, Enter
  P->>W: provideInput(bytes) (logged as (s, bytes))
  W->>W: the read instruction runs again and returns the line
```

- `Host.read(max)` gains a result for "not yet": `undefined` means block, an empty array still means end of input. The
  read native checks it **before** it advances the position or writes into the buffer, and raises `Blocked` (a new
  `ExecError`-like signal that `Interpreter.step` turns into the stop reason `input`, leaving `pc` on the call).
- `MemoryHost` becomes a queue: `available` bytes (typed ahead plus submitted), `closed`, and a position. `provide(bytes)`
  appends; `close()` ends.
- `Engine` keeps the **input log**. On a forward run, a blocked read waits for `provide`; on replay
  (`seek`, Back's walk, a checkpoint restore followed by a forward run) the engine feeds the host chunk *k* when
  its step reaches the step that was logged, so the read does not block and returns the same bytes. A seek to a step before the
  first block never touches the log.
- Protocol: `provideInput { bytes }`, `endInput {}`, and the event reason `input`. `open` keeps `stdin` as the typed-ahead
  bytes and gains `log` (for share links and reload).
- The page: the console grows an input line under the output (focused when the stop is `input`; a prompt glyph; Enter
  submits with `\n`; a button and Ctrl+D end the input). The example box keeps its place under the console, labelled
  "Typed ahead".
- Reset replays with the same typed-ahead and **clears the log** (the learner starts a new session); a "Replay input"
  option keeps it. A link with `&in=` keeps it.

### Interactions

- **Run** at instant speed with no input typed ahead: runs to the first read, stops with `input`, resumes after the
  learner types, stops at the next read or the end.
- **Step into** on the instruction that calls the read: stops with `input` and the pc on the call (not a step). After
  Enter the same click steps over the native, as today.
- **Back** across an input: the walk replays the log; the learner's typed lines are not asked for again.
- **Breakpoints and input** are independent; a breakpoint inside the read path of the library stops as any other.
- Audit and tests from step 2a apply: the input line and the breakpoint glyphs are part of the stage, so a stop
  must not make anything pop.

## Testing

- **Breakpoints (headless):** for every program, breakpoints at random decoded instructions: a Run stops at each, the
  state at the stop equals the state a straight run has at that step; resuming reaches the same end; a breakpoint on
  an instruction the program never reaches changes nothing; with every instruction of `Main` armed, stepping
  by Run visits `Main`'s instructions in order; Back to before and forward again lands on the same state; the output of
  every program is unchanged with breakpoints set and replayed (a seek).
- **No cost:** `npm run bench` shows no change with no breakpoints set (the loop is unchanged).
- **Input (headless):** `input` (the example) run with the input given up front, in one chunk, and typed a byte at a
  time, one line at a time and with the end closed, gives the same output and exit code as `dotnet`; a `seek` to
  every step of an interactive run reproduces it, and Back and forward give equal states (memory and state byte for
  byte); `Console.Read` and `ReadLine` programs both pause at the same place on the same bytes.
- **Replay:** the log reproduces a run in a fresh engine (`open` with `log`).
- **UI:** jsdom tests for the gutter and the input line; Playwright: set a breakpoint in `fib`, Run stops there and
  Continue stops there again; type input into `input`, a link with `&in=` opens at the same step with the same
  console; Reset clears the log.

## Work

One commit per milestone, when its checks pass.

### C0: breakpoints in the engine

- [ ] The breakpoint table, `Op.Break` patching, the stop reason, `skipBreak`, replay mode off
- [ ] Stepper: Run, Step over and Step out stop on breakpoints; the protocol command
- [ ] The headless tests above; the bench shows no cost

**Check:** the headless breakpoint tests pass for every program.

### C1: breakpoints on the page

- [ ] Gutter, F9, Run to here, Continue, the strip text, persistence, `&b=` in links
- [ ] Playwright and jsdom tests

**Check:** a breakpoint in `fib` stops Run twice in a row after Continue; a link with `&b=` shows it.

### C2: input in the engine

- [ ] `Host.read` that can block, `Blocked` raised before the read consumes anything, the stop reason `input`
- [ ] The input log, replay by step, snapshots with the host's input state, `provideInput` and `endInput`
- [ ] The headless input tests above

**Check:** an interactive run, typed in any way, equals the run of `dotnet`, and every seek reproduces it.

### C3: input on the page

- [ ] The console's input line, the echo, Ctrl+D, the typed-ahead box, Reset, `&in=` in links
- [ ] Playwright tests

**Check:** `input` run by hand in the browser prints what the recorded run prints; a link reproduces it.

## Risks

| Risk | Response |
|---|---|
| Patched code is out of step with the interpreter after a checkpoint restore | The patch is on decoded code, which is not part of any snapshot; arm and disarm only change the table and the array, so a restore needs nothing; tests seek across breakpoints |
| A breakpoint in a method the engine decodes twice (generic instantiations, `ReJIT`-like paths) misses one copy | Arm by IL address across every decoded body of the method definition; a test with a generic method |
| Replay returns different read sizes than the live run | The log holds the step at which each chunk became available; a test types one byte at a time and replays |
| Blocking read in a library path that is not `SystemNative_Read` (a poll, `Console.KeyAvailable`) | Only fd 0 reads block; anything else (`ReadKey`, terminal calls) stops with the message of step 1 as unsupported |
| `Console.ReadLine` buffers: it reads 4096 bytes at once | A blocked read returns what the learner has typed so far (one line); the program asks again for the next line, which blocks again. The typed-ahead bytes are served in one read as today |
| Breakpoints on the stage disturb the layout of the IL pane | The glyph margin is part of the editor; check the three screenshot sizes |

## Open questions

- [ ] Should the typed-ahead box and the console's input line be one control (the box as history)? This plan keeps both.
- [ ] Should a breakpoint stop a Step over that started *on* a breakpointed instruction of the same method? This plan:
      no (a step from a breakpoint moves).
- [ ] Do links carry breakpoints by default, or only when the sharer ticks "include breakpoints"? This plan: carry them
      when set.
