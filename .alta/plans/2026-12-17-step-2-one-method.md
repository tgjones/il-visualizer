---
title: "Step 2: one method on screen"
status: draft
created: 2026-12-17
summary: The first UI. Pick an example and step through it, library IL included - the IL of the current method in Monaco, the evaluation stack, arguments and locals, with animations for every opcode; step into, over and out, back, run; transient object cards; share links; deployed to GitHub Pages.
---

# Step 2: one method on screen

Read the [roadmap](2026-12-16-roadmap.md) first: its decisions apply here. Step 1's notes for this step are at the end
of its M7 section in [the step 1 plan](2026-12-16-step-1-headless-interpreter.md).

## Goal

A learner opens the page, picks an example and steps through it from its entry point. The code column shows the IL of
the method that is running; the evaluation stack, the arguments and the locals sit next to it; each instruction
animates how values move between them, and into and out of the objects it touches. Step into, Step over, Step out,
Back, Step back into, Run and Reset work as in assembly-visualizer, at its speeds, and a link opens the same example at
the same instruction.

**In scope:** the web shell (Vite, Monaco, worker); the pack in the browser, cached; stepping commands over the
`Engine`; frame views; a describer that turns every executed instruction into effects; texts for every opcode; the
stage and the choreographer; transient object cards; examples; share links; the GitHub Pages deploy.

**Not in scope:** C# source, the compiler and dropped DLLs (step 2b); frame cards and the heap pane (step 3); the
two-pass exception view and the dispatch view (step 5, though this step records what they need); interactive standard
input.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| What a step is | One engine step: one instruction, in the program **or** a library. No distinction between program IL and library IL | The user chooses what to step into; the real libraries are part of what is shown |
| Step into | Runs one instruction; a `call` into IL enters the callee | |
| Step over | Runs until the frame depth is back to where it was or less (a handler in a caller counts) | |
| Step out | Runs until the current frame has returned (or been unwound) | |
| Externs, P/Invokes, intrinsics | Always one step, so Step into acts as Step over. Code the host runs for a native stays part of its instruction (step 1, M7) | They have no IL to show |
| Back | The reverse of Step over: the last earlier step at the current frame depth or less | Depends only on the step, so it works the same after a share link |
| Step back into | Exactly one instruction back | The reverse of Step into |
| Run | Repeats Step over at the chosen speed; the speed "instant" runs to the end in slices, with pause | Run stays in the method on screen instead of animating thousands of library instructions |
| Share link | Example id and engine step, nothing else | Back needs no history |
| Effects | A **describer** compares a view of the state before and after an instruction and says where values went; a few **taps** on cold paths of the interpreter report what a comparison cannot see | The values come from the one interpreter; its hot loop is unchanged (below) |
| Objects | References are tags `#n` with the type; an object the instruction touches appears as a **transient card** beside the stack, and goes when the instruction is done | `stfld` on an object, `box` and `unbox` animate now; step 3 makes the cards permanent in a heap pane |
| Values | Arguments and locals by their declared type (`bool true`, `char 'a'`); stack slots by their IL stack type (`int32 1`, `F 2.5`, `O #3`, `&`) | The IL view of a value is itself a lesson |
| IL pane | Monaco, read-only, a generated IL model; current instruction as a decoration | Step 2b uses the same model for DLLs without source |
| Pack | gzip instead of Brotli, everywhere (tools and browser) | Browsers decode gzip with `DecompressionStream`; one format |
| Library cache | Cache Storage in the worker, keyed by each library's sha256 from the manifest | A second visit downloads no library |
| Input | Examples only. Standard input is a text box filled in by the example | Dropping DLLs is step 2b's |
| Deploy | GitHub Pages, a job that `needs` the test job | Never publishes when type check, lint or tests fail |

### Cold paths and taps

The interpreter's main loop runs millions of instructions a second: a check there ("is anyone listening?") slows every
program. Throwing, searching for a handler, unwinding and starting a static constructor happen a handful of times in a
run: a check there costs nothing measurable. Taps go on those cold paths only. They call an optional sink that only the
worker sets, and only while it runs a single step for the screen.

## Design

```mermaid
flowchart LR
  P[pack: gzip + manifest] -->|Cache Storage| W[Worker: Engine + Stepper]
  E[Example DLL] --> W
  W -->|FrameView before/after + taps| D[Describer]
  D -->|Trace: phases of effects| UI
  UI[Page: Monaco IL, stage, choreographer, strip] -->|step / over / out / back / run / seek| W
```

### The pack in the browser

- `tools/pack` writes `.dll.gz` instead of `.dll.br`, and adds to `manifest.json` the assembly references of each
  library. Tools, tests and CI read gzip.
- The build copies `pack/` into the site. The worker fetches `manifest.json` every load, works out the libraries the
  example needs (its references, and theirs, from the manifest), and fetches them in parallel by hash. Compressed bytes
  go into Cache Storage under the hash; entries whose hash is no longer in the manifest are deleted.
- `AssemblyContext` loads synchronously, so every library the closure names is decompressed before `init`.

### Stepper

On top of `Engine`, in the worker:

- `stepInto`, `stepOver`, `stepOut` run with an `until` on the frame depth (`Interpreter.run(until, limit)`), in slices
  so `pause` can arrive. Over a call that runs long the page shows "running" with the count.
- `back` restores the nearest checkpoint before the current step, runs forward to it, and remembers the last step whose
  depth was at most the current depth. If that walk crosses a checkpoint boundary without a hit, it continues from the
  checkpoint before. If it is too slow on deep programs, take checkpoints more often near the current step (M7 note).
- `stepBackInto` is `seek(steps - 1)`.
- The protocol gains these commands; `stopped` carries the frame view and, for a single forward step, the trace.

### Frame view

What the page draws for the top frame, built in the worker:

- The method (a stable id, its name, its IL listing sent once per method and cached in the page) and the pc.
- The call stack as names (a breadcrumb `Main › Fib › Fib`), until step 3's frame cards.
- Arguments and locals: name (`V_0` until 2b's PDB), declared type, value; structs with their fields.
- The evaluation stack: one entry per value (a struct takes several slots), stack type, value.
- References as tags. `#n` is the allocation order of the object: without a collector in the UI, addresses never move
  and the order of addresses is the order of allocation, so a sorted array of object addresses, extended as the heap
  grows, gives `n` by binary search. The same step always shows the same tag, from a link too.
- Strings show their text beside the tag.

### Describer and effects

`describe(before, after, instruction, taps) -> Trace`, one function per opcode family, with the vocabulary copied and
adapted from assembly-visualizer's `core/types.ts`:

```ts
type Place =
  | { k: 'stack'; i: number }                       // a value on the evaluation stack
  | { k: 'arg' | 'local'; n: number; path?: string[] } // path: a field inside a struct
  | { k: 'field'; obj: number; field: string; path?: string[] }
  | { k: 'elem'; obj: number; index: number; path?: string[] }
  | { k: 'static'; type: string; field: string }
  | { k: 'imm' }                                     // the operand in the IL pane
  | { k: 'op'; slot: string }                        // the formula area
  | { k: 'call' }                                    // the call box (step over)
  | { k: 'raw'; addr: number };                      // memory we cannot name (pointers, localloc)

type Effect =
  | { t: 'move'; from: Place; to: Place; val: Val; copy: boolean }
  | { t: 'formula'; template: string } | { t: 'produce'; val: Val }
  | { t: 'alloc'; obj: number }                      // a card appears
  | { t: 'check'; what: 'type' | 'bounds' | 'overflow' | 'null'; ok: boolean; detail: string }
  | { t: 'ref'; from: Place; to: Place }             // an arrow from a ref chip to its target
  | { t: 'branch'; taken: boolean; to: number }
  | { t: 'enter' | 'leave'; method: string }         // step into a callee, return to the caller
  | { t: 'throw'; exc: number; events: ThrowEvent[] };
```

- **Addresses to places.** One function resolves an address: into an object (`objectContaining` from M7) and its field
  or element; into the stack region (a frame's argument, local or stack slot and a field path); into statics. It serves
  `stfld`, `ldfld`, `ldflda`, `ldelema`, `ldind`, `stind`, `cpobj`, `initobj`, `stobj`, `ldobj` and the `ref` arrows.
- **Allocations** are the objects between the heap's top before and after the instruction.
- **Taps** (cold paths, above): `beginThrow`, each region the search looks at (no match, match, filter started and its
  result), each `finally` or `fault` the unwind enters, and a static constructor starting. Step 2 shows a throw as its
  jump to the handler and the names of the regions passed; step 5 draws the passes from the same events.
- **Texts:** every opcode gets a title, an explanation and pseudo-code, written in our own words, as in
  assembly-visualizer's strip.

Animations by family, beyond plain moves between stack, arguments and locals:

| Instructions | Animation |
|---|---|
| `dup`, `pop` | The value splits in two; the value fades |
| `ldc.*`, `ldstr`, `ldnull` | The operand flies from the IL pane; `ldstr` shows the interned string's tag |
| Arithmetic, bitwise, shifts, comparisons | Operands fly into the formula, the result flies back |
| `*.ovf`, `div`, `rem`, `ckfinite` | The check is shown; a failure leads into the throw |
| `conv.*` | The bits of the value, with the cut, sign or zero extension, or saturation |
| `br*`, `switch`, `leave` | An arrow in the IL pane; `switch` shows its table with the index; `leave` shows the `finally` detour |
| `ldloca`, `ldarga`, `ldflda`, `ldelema` | A `ref` chip with an arrow to its target; `ldind`/`stind` follow the arrow |
| `ldfld`, `stfld`, `ldsfld`, `stsfld` | The value goes between the stack and the field: of a struct in a local, of a transient object card, or of a static |
| `newobj` | A card appears (or a struct in place), then the constructor call |
| `box`, `unbox`, `unbox.any` | The value leaves the stack, a card appears and fills, the tag comes back; in reverse, the tag goes to its card, the type is checked, the value is copied out |
| `newarr`, `ldelem*`, `stelem*`, `ldlen` | The array as a card; the index is checked against the length |
| `castclass`, `isinst` | The type check walks the parent chain and interfaces |
| `call`, `callvirt`, `newobj` stepped over | Arguments fly into the call box, the result comes back |
| `call` stepped into, `ret` | Arguments become the callee's arguments; the return value flies to the caller's stack |
| `throw`, `rethrow` | The exception's card, the regions searched, the jump to the handler |
| `initobj`, `cpobj`, `cpblk`, `initblk`, `localloc` | Zeroing or copying shown on the target |

The dispatch view of `callvirt` (method table lookup) is step 5's.

### Page

- **Layout:** header with the example picker and the controls (Step into →, Step over, Step out, Back ←, Step back
  into, Run Space, Reset R, speed, zoom, Share); the code column (Monaco, IL) with the breadcrumb above it; the
  evaluation stack beside it, as the centrepiece; arguments and locals; the formula area and the space for transient
  cards; the strip with the instruction's title, explanation and pseudo-code; the console with standard input. Sizes
  follow assembly-visualizer.
- **Choreographer and stage** are copied from assembly-visualizer and adapted: persistent value elements fly between
  hosts, and every play ends by reconciling the screen with the "after" view. Back and Step back into do not animate.
- Operands fly from the token's screen position in Monaco (`getScrolledVisiblePosition`), which 2b uses too.
- The IL formatter is `disassemble` from `src/exec/decode.ts`, with token names as in `tools/il`.
- Errors (unsupported features, failures) appear in the strip with the message of step 1.

### Examples

Teaching programs added to `programs/` and recorded like the others (`npm run record`), so the interpreter tests cover
them: for example arithmetic and locals, a loop with branches, a recursive method, structs and fields, objects and
`box`/`unbox`, arrays, an exception caught by a `finally` and a `catch`. The site builds the Debug DLLs and their standard
input into a list of examples; the first one is the default.

## Testing

- **Pack:** the gzip pack round-trips; the manifest's references give a closure that loads every program.
- **Stepper (headless):** for every program, at random steps: Step over and Back return to the start state (memory and
  state equal byte for byte); Back equals a brute-force search of the last step at the same or lower depth; Step into
  then Step back into is the identity; results do not depend on how runs were cut into slices.
- **Describer (headless), over the whole corpus:** for every instruction executed in the frames of every program (and a
  sample of library frames), every move's source holds its value in the before view, its destination in the after view,
  and the stack depths agree. Each opcode that the corpus never executes is listed by the test, so the list can shrink.
- **Texts:** every opcode of the decoder has a title and an explanation.
- **UI:** jsdom tests for the choreographer (copied from assembly-visualizer); Playwright: load, step, back, run, reset,
  a share link opens at the same step; screenshots at 1280×720, 1440×800 and 1920×1080 (`tools/screens`).

## Work

One commit per milestone, when its checks pass.

### S0: web shell and pack

- [x] Vite, Monaco, Playwright and jsdom set up as in assembly-visualizer; `npm run dev`, `build`, `preview`
- [x] Pack in gzip with library references in the manifest; tools, tests and the CI cache key follow
- [x] Worker fetches the manifest and the closure, caches by hash, and runs an example to the end; output on the page

**Check:** a Playwright test sees `hello`'s output; a second load fetches no library (Cache Storage). Done: `npm run e2e` (also in CI). The `.gz` files are decoded by the browser when a server adds `Content-Encoding: gzip` (vite preview does), so the worker checks the gzip magic bytes before decompressing.

### S1: stepper and frame views

- [x] Step into, over, out; Back and Step back into; Run in slices with pause; the protocol commands
- [x] Frame view: method, pc, call stack, arguments, locals, evaluation stack, tags, struct fields, strings
- [x] IL listings per method

**Check:** the stepper tests pass for every program.

Done: `Stepper` (`src/engine/stepper.ts`), `Viewer` (`src/engine/view.ts`) and `listMethod` (`src/exec/listing.ts`, which
`tools/il` shares for token names). `stopped` carries `frame` and, once per method, `listings`. Notes:

- Back takes about 50-140 ms on `recursion`, `linq` and `sorting` (checkpoint every 100,000 steps): no finer checkpoints
  were needed.
- Step over then Back is the identity only when the step did not return (a `ret` leaves the depth below the start); the
  test says so. At the end of the program the depth counts as that of `Main`, so Back leaves the end.
- A struct on the evaluation stack shows its type and fields when a load or a call pushed it (`tagType`, which the
  collector reads too, holds the type of every such struct); only a value of an unknown type shows as bytes.
- Argument names are `this`/`argN` and locals `V_n` until step 2b's PDB. `stackoverflow` is left out of the stepper
  tests: every checkpoint copies its 250,000 frames.

### S2: describer, taps and texts

- [x] Places, the address resolver, allocations, effects for every opcode family
- [x] Taps for throw, search, unwind and static constructors
- [x] Title, explanation and pseudo-code for every opcode

**Check:** the corpus test and the text test pass.

Done: `Describer` (`src/describe/describe.ts`), `textOf` (`texts.ts`), the types (`types.ts`) and `sameValue`; taps in
`src/exec/tap.ts`, set through `Interpreter.tap` and called only from `beginThrow`, the first-pass search, filters, the
unwind and `ensureInit`. `stopped` carries `trace` for a `step` of one instruction and for `stepOver`. Notes:

- `Describer.begin()` takes the view before and sets the taps; `end()` builds the `Trace`. A step over that is paused or
  fails has no trace. A watch keeps at most 500 tap events.
- `ValueView.addr` holds the address of a reference or pointer. `resolve(addr, access)` needs the access type (a field's
  type, `'scalar'`) because a struct and its first field share an address; an address inside a value that no field
  names (an inline array element) is `raw`. A value inside a box is the field `$value`.
- The effect vocabulary grew by `zero`, `copy`, `produce.at`, `branch.final` (a `leave` that goes through a `finally`),
  a `frame` on places in a caller's frame, a `path` on stack places, and the checks `divide` and `finite`.
- A call that changes its argument on the way (a struct boxed to call an interface method) is a move into an `adjust`
  slot plus a `produce` at the callee's argument.
- Struct values on the stack have no type unless they hold references: loads and stores of locals and arguments use the
  declared view; `sameValue` treats the remaining bytes as unknown.
- The corpus test runs every instruction of the frames of the programs (every 61st in libraries, one in three calls
  stepped over) and lists the opcodes the corpus never executes (46: the `conv.ovf.*` family, `ckfinite`, `rethrow`,
  `cpobj`, `unbox`, `initblk`, a few `ldelem`/`ldind`, and the unsupported ones). S5's teaching programs shrink it.

### S3: static stage

- [x] Layout, Monaco IL model with the current instruction, breadcrumb, stack, arguments and locals, strip, console,
      standard input
- [x] Transient object cards drawn from the after view

**Check:** screenshots at the three sizes for a few steps of each example (`npm run screens`, into `out/screens/`).

Done: `index.html` and `src/web/style.css` (layout), `stage.ts` (draws `FrameView`, cards and strip), `il.ts` (the IL
pane: one Monaco model per method, current line as a decoration), `main.ts` (the controller). Notes:

- `stopped` carries `objects`: `ObjectView`s (type, fields, first 16 elements, string text) of the tags a trace names,
  read after the step (`Viewer.object`, `touchedTags`). `FrameView.next` is the opcode that runs next, for the strip.
- The page has plain Step into, Step over, Step out, Back, Step back into, Run (to the end, instant) and Reset; S4 adds
  speeds, animation, pause and keys. Cards show only after a forward step of one instruction.
- Standard input is a text box filled from the example and sent on every start, so Reset uses an edited input.
  `OpenCommand` now carries `stdin` bytes, not a URL.
- `npm run e2e` clicks Run before it reads the console.

### S4: choreographer

- [x] Copy and adapt the choreographer; every effect of the table above; speed menu; Run and pause; keys

**Check:** the jsdom tests pass; a Playwright run of every example to the end at "instant" and a few hundred animated
steps at 4× end with a screen that matches the after view.

Done: `Choreographer` (`src/web/choreo.ts`), the operation area in the page (`#formula`, slots `a`, `b`, `r`, `call`),
speeds 0.5×, 1×, 2×, 4× and instant (700 ms a phase at 1×; reduced motion means instant), keys → Step into, ↓ over,
↑ out, ← Back, Shift+← Step back into, Space Run, R Reset. Notes:

- `play(trace, after, ms, reconcile)` always ends by calling `reconcile`, also when `cancel()` cut it short; the page
  draws the after state there. Any command cancels the play in progress first.
- Run animated is Step over repeated; at "instant" it is one `run` in slices. The Run button is Pause meanwhile;
  Reset also stops it.
- Places in a caller's frame (`frame` set) and fields of a struct (`path`) have no element of their own: the panel or
  the whole row flashes. For a call stepped into, the callee's arguments and locals are drawn (hidden) at the start so
  the arguments can land; a `ret` flies to a ghost row `↩ n`.
- `ref` puts the pushed reference on the stack slot and draws an arrow to its target; a failed `isinst` now has a
  `produce` of the null (the describer did not say it).
- `test/web.choreo.test.ts` (jsdom) plays 400 steps of twelve programs: every place is found, the stack shows the
  result before the reconcile, a cancelled play reconciles. `npm run e2e` runs all 30 examples to their end at instant,
  100 animated steps at 4× against the same at instant, Pause and the keys (about 90 s).

Later, after S5 (animation without pops): a flying chip is the value as it looks at both ends, with only a halo and a
shadow (no border or padding) to lift it; it flies corner to corner between the real boxes, and a new stack row has its
final height and its stack-type label from the start. When the two ends show different text, a box holds both and
crossfades them while it resizes. `npm run audit` lists what the reconcile at the end of a play still changes (popped
rows vanishing, rows below sliding, a local's declared type replacing the stack's `int32`); `e2e` checks that the chip of
`ldloc` of a struct starts and ends at the right corners and keeps its size.

### S5: examples, links and deploy

- [x] The teaching examples in `programs/`, recorded; the picker
- [x] Share links (example and step); README section on the page and on adding an animation
- [x] GitHub Pages: a deploy job in CI that `needs` the test job, builds the pack (from the cache) and the site, and
      publishes on `main` only

**Check:** a shared link opens at the same step; the deploy job runs only after the tests passed.

Done: seven new programs (`locals`, `loops`, `fib`, `points`, `boxing`, `arrays`, `tryfinally`), and
`programs/examples.json`, the ordered list of the picker (nine examples; `site:prepare` builds only those). The share
link is `#<example>@<step>`; the address follows every step and `e2e` checks that `#fib@40` shows the screen that 40
steps give. The `deploy` job is in `ci.yml` (`needs: unit`, `main` pushes only); it is untested until the first push, and
Pages must be enabled once with the source "GitHub Actions". Notes:

- `e2e` now runs the nine examples to their end, not all 30 programs.
- The corpus test takes every folder of `programs/`, so the new programs were already in it. The test steps into every call
  of a program's own methods (over only when more than 64 frames deep), and `mixed` runs of `exceptions` and `objects` step over some
  calls to produce the `over` traces. With `opcodes` the list of opcodes it
  never executes went from 46 to 12: `break`, `arglist`, `jmp`, `cpobj`, `unbox`, `initblk`, `ckfinite`, `refanytype`,
  `refanyval`, `mkrefany`, `conv.ovf.i8` and `conv.ovf.u8.un`, which the C# compiler does not emit. They need IL
  written by hand.

## Risks

| Risk | Response |
|---|---|
| Back is slow in deep or long programs | Take checkpoints more often near the current step; measure in S1 |
| The describer drifts from the interpreter | The corpus test compares every move with the real states |
| Monaco does not keep the elements of the current line when scrolling | Positions from `getScrolledVisiblePosition`, as step 2b plans; nothing is anchored to Monaco's DOM |
| Stepping into library code meets unfamiliar IL (intrinsics, generics, `Unsafe`) | Every opcode has a text; natives say what they stand for |
| Library objects (`Console`'s writer) crowd the tags | Tags are allocation order and only objects on screen are drawn; step 3 decides how to hide library objects |
| The pack is large for a first visit | Only the closure is fetched, compressed and cached; measure in S0 |

## Open questions

- [x] Breakpoints in the IL gutter, and "run to here"? Yes, later: [step 2c](2026-12-18-step-2c-breakpoints-and-input.md).
- [x] Should tags count only objects shown on screen (`#1` for the first object a learner sees) instead of all
      allocations? Decided in step 3, with the heap pane.
- [x] Interactive standard input (pause on `ReadLine`) instead of a text box given before running? Yes, later:
      [step 2c](2026-12-18-step-2c-breakpoints-and-input.md).
