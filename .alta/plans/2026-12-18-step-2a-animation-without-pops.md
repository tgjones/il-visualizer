---
title: "Step 2a: animation without pops"
status: draft
created: 2026-12-18
summary: Nothing on the stage may pop. Every value flies to the exact element of its place, keeps its shape or morphs smoothly, rows and cards grow and shrink instead of appearing and vanishing, and the redraw at the end of a play changes nothing. `npm run audit` measures it and becomes a test.
---

# Step 2a: animation without pops

Read the [step 2 plan](2026-12-17-step-2-one-method.md) first (S4 is the choreographer this step reworks) and the
[roadmap](2026-12-16-roadmap.md). This step comes before [step 2b](2026-12-17-step-2b-compile-csharp.md): 2b puts
the same stage in front of more programs, and step 3 adds a heap pane and frame cards, which all need the stage
described here.

## Goal

A learner never sees an element jump. A value that moves is **one element** that leaves the box of its source and
arrives in the box of its destination, with the same look at both ends, or a smooth change of look in between. Rows
appear by growing and go by shrinking; what is below slides. When the play is over, the redraw from the "after" view
finds the screen already right, and changes nothing.

A value that is stored (`stfld`, `stelem`, `stloc`, `starg`, `stsfld`, `stind`) flies to **the element of that exact
field, element, local or static**, including a field inside a struct inside an object.

**In scope:** the choreographer and the stage; the keyed redraw; the audit as a gate; the places that have no element
today; the viewer values that differ from what the describer says. **Not in scope:** new effects or opcodes, the heap
pane and frame cards (step 3), the dispatch and two-pass exception views (step 5), Back and Step back into (they do not
animate, as decided in step 2).

## What is wrong now

Evidence from the clip of `ldloc` of a struct in `points` (2026-12-18), from the first fix (a chip that keeps its shape,
typed structs on the stack, `.stack > li`; commit 99871ef) and from `npm run audit`, which lists what the redraw at
the end of a play changes. Its first run over the nine examples (80 steps each) found **1,638 changes in 119 kinds**.
The largest:

| Count | Change at reconcile | Cause |
|---|---|---|
| ~200 | a stack row vanishes (`int32`, `object`, `ref`) | the popped row stays until the redraw, then is deleted at once |
| ~175 | the `empty` placeholder appears | the stack became empty |
| ~105 | the rows below a vanished row move up | no sliding |
| 66 + 22 | a callee's locals and arguments appear or change text on `ret` | the frame on screen is swapped at once |
| 25 | a local reads `bool true` after landing as `int32 1` | the move carries the stack's view of the value; the local shows its declared type |
| 21 | cards move, a card's field moves or resizes | a card or its siblings appear and the layout shifts |
| 11 | a stack row's text changes on `ret` and `call` | the value lands in a ghost row and the real row differs |

Also found, by reading the code:

- A place with a `path` (a field of a struct) or in a caller's frame has **no element**: `fly()` drops the chip and the
  whole host flashes (`whole` in `choreo.ts`). This is what `stfld` does for a struct in a local (`ldloca; stfld X`),
  and for `Corner.Y` inside an object. The value does not fly to its field.
- Elements of an array past the first 16 and static fields have no element (a static falls back to the cards area).
- The marks of the source (`gone` at 35% opacity, `hit` background) switch on in one frame.
- `produce`, `alloc` and the card fly-ins were not examined in the first fix; `born` scales from 60%.
- The audit measures the stack, arguments, locals and cards only: the formula area, the strip, the breadcrumb and the IL
  pane (current line, scroll) are not measured.

## Decisions

| Topic | Decision | Why |
|---|---|---|
| One look per value | One component renders a value (`valueEl`) with the same CSS in every host; what differs between hosts (index, name, stack-type label) belongs to the row, not the chip | The first fix showed that three renderings meant three pops |
| A place is an element | Every place a trace names has an element: stack slot, argument, local, field, element, static, each with its **path** into structs. Resolving a place never falls back to "flash the host" | `stfld` must fly to its exact field |
| The destination's value | A chip lands showing what the after view shows at the place (`bool true` in a local, not `int32 1`); if that differs from what it left with, the chip crossfades | Reconcile must change nothing; the change of type is part of the lesson |
| Keyed redraw | The stage keeps its elements by key (`stack[i]`, `arg[n]`, `local[n]`, `card#tag`, `card#tag.field.path`) and **patches**: same key and text, nothing; changed text, crossfade; changed box, animate the box; new key, grow in; gone key, shrink out | A redraw that replaces children can only pop |
| Rows | A new row grows from height 0; a removed row shrinks to 0 while its value flies away or fades; rows slide by FLIP (measure, change, animate the difference) | The same mechanism for stack, arguments, locals, cards and fields |
| Frames | `enter` crossfades the callee's arguments and locals in over the caller's; `leave` the other way, with the return value flying first | A frame swap is the biggest pop left |
| The gate | `npm run audit` is also a test: a play may change only what an allowlist names; the list ends empty | The measurement that found the pops keeps them out |
| Reduced motion | Unchanged: no motion at all, and the same final screen | |

## Design

### One value component, and what a chip shows

- `valueEl` stays the only renderer. Check that `.val` has no host-dependent rule left (the `.stack li` scoping was the
  first; look for others: `.fields li`, table cells, cards).
- The describer's `move` carries the value as the **source** has it. At landing the choreographer takes the
  destination's value from the after view by place: a stack slot from `after.frame.stack`, a local or argument from
  `after.frame.locals` and `args`, a field or element from `after.objects`. When the trace is more than one step
  (a step over), or the place is gone in the after view, the move's value is used. This closes the `bool` / `int32`
  case (25 changes) without the describer knowing about declared types.
- When the two texts differ, the existing crossfade box (`.morph`) runs; its duration follows the flight.
- Source marks (`gone`, `hit`) become transitions (opacity, background over ~150 ms), not instant switches.

### Places and exact targets (`stfld` and the rest)

Today `host(place)` finds a row, a cell or a card. This step makes it find the **leaf**:

- `valueEl` marks every struct field it draws: `<li data-path="Corner.Y">` with a stable path of field names, in every
  host (stack, argument, local, card field, element).
- `host()` resolves `{k:'local'|'arg'|'stack', path}` to the row's `.val`, then walks the `data-path` of the leaf.
  `{k:'field', obj, field, path}` goes to the card's row `data-field`, then the leaf. `{k:'elem', obj, index, path}` goes
  to `data-i`, then the leaf.
- Elements past the 16 shown: the card shows the element that is touched (the viewer sends a window around the touched
  indices, with `…` for the rest), so every `elem` place has an element.
- Statics: a transient **statics card** (`static Type`) with a row per touched field, in the cards area, like an object
  card. Step 3's heap pane will keep it.
- A place in a caller's frame (`frame` set): the caller's frame is on screen as a collapsed row group below the callee's
  (the breadcrumb already names it); until step 3's frame cards, a one-line row for each touched caller slot, in the
  same area.
- `pending` hides exactly the destination leaf until the chip lands, so `stfld Y` leaves `X` visible.
- `ldflda`/`ldelema`/`ldloca` `ref` arrows end at the same leaf.

`stfld` families to check, one test each: a field of an object (`this.x`, `b.Label`), a struct field of an object
(`b.Corner.Y`), a struct field of a local (`p.X`), of an argument, of a boxed struct (`$value`), of a struct on the
stack, an array element (`stelem`), a struct field of an element, a static (`stsfld`), and through a `ref` (`stind`).

### Keyed redraw (the reconcile)

`drawFrame` and `drawCards` build new DOM every time. They become a patch over keyed elements (`src/web/stage.ts`,
with the keys of `audit.ts`):

1. Build the target description (as now); diff it against the DOM by key.
2. Same text and box: leave the element. Different text: crossfade (a 120 ms overlay of the old text). Different box
   (size or place): FLIP.
3. New key: insert at height 0 and grow. Gone key: shrink, fade, remove. The rows that follow slide with it.
4. A play ends with `reconcile`; with a correct play the patch is empty. Instant speed and Back apply the patch with
   no animation (durations 0), so the screen is identical in every mode.

This also gives the animated play something to be tested against: the patch of a play is a list of the pops left.

### Row lifecycle

- **Pop** (`pop`, `stloc`, arithmetic, `brtrue`, a call's arguments): the consumed row's value flies away (to the
  formula, a local, a field, the call box) and the row shrinks while it goes. Nothing remains to vanish at the
  redraw.
- **Push**: the row grows in as the chip arrives (done in the first fix for the ghost row's height; this makes it a
  growth, not a step).
- **`empty` placeholder**: crossfades with the last row going or the first arriving.
- **`call` stepped into**: arguments become the callee's arguments (today: drawn hidden, then revealed); the callee's
  locals grow in; the caller's frame collapses to its breadcrumb row. **`ret`**: the return value flies first to the
  caller's stack, then the callee's rows shrink and the caller's expand.
- **Cards**: a card appears by growing at its slot (today: `born`, a scale from 60%); cards that are no longer touched
  shrink away; the others slide. Fields that gain a value (`Newobj` zeroing) do not move.

### The audit as a gate

- `src/web/audit.ts` extends its snapshot to the operation area, the strip, the breadcrumb and the IL pane (current
  line, scroll offset).
- `npm run audit -- --check` runs the examples as now and **fails** on any change not in `tools/audit/allowed.txt`
  (kinds with the opcodes they are allowed on). The file starts with every kind found today and each milestone
  deletes the lines it fixes; at the end it is empty and stays so.
- Flight geometry: the choreographer records, for every flight, the box of its source, of its destination (after
  landing) and a sample of its boxes. `audit --check` fails if a chip does not start at the corner of its source
  element, does not end at the corner of its destination element, or changes size where the two ends have the same
  text. The `ldloc` struct test in `e2e` is the first case of this.
- Run it over the corpus programs too, not only the examples: it needs no new programs, only `?audit` and a driver
  that steps a program with the stepper heuristics of the corpus test (into, with an over now and then).

## Work

One commit per milestone, when its checks pass. Each one removes lines from `allowed.txt`.

### A0: the gate

- [ ] Extend the snapshot (operation area, strip, breadcrumb, IL pane); `--check`; `allowed.txt` with today's kinds
- [ ] Flight geometry records and checks; the struct `ldloc` case moves from `e2e` into it
- [ ] Add `audit --check` to CI beside `e2e`

**Check:** the check passes with today's list and fails when a line is removed.

### A1: values look like their destination

- [ ] Destination value from the after view by place; the crossfade when it differs
- [ ] Source marks become transitions
- [ ] Review every host for rules that depend on it (`.fields li`, cells, cards)

**Check:** `locals[n]`/`args[n]` text changes and `stack[n]` text changes leave the list.

### A2: exact places

- [ ] `data-path` on struct fields everywhere; `host()` resolves leaves; `pending` hides the leaf only
- [ ] A window of elements around the touched ones; the statics card; rows for touched caller slots
- [ ] The `stfld` family tests above, plus `ldfld`, `ldflda`, `stelem`, `stsfld` and `stind` into structs

**Check:** no move is drawn as "flash the host"; the geometry check passes for every move of every example.

### A3: keyed redraw

- [ ] Patch `drawFrame` and `drawCards` by key; text crossfade; FLIP for boxes
- [ ] Grow in and shrink out for stack, argument, local and field rows
- [ ] Instant, Back and Step back into apply the patch with zero duration

**Check:** jsdom tests of the patch (same, text, box, new, gone); the `appeared`, `gone` and `moved` kinds of the stack,
arguments and locals leave the list.

### A4: row lifecycle and frames

- [ ] Pop flies away while the row shrinks; the `empty` placeholder crossfades
- [ ] `enter` and `leave` crossfade the frames; the return value flies first
- [ ] Cards grow in, shrink out and slide

**Check:** the allowed list is empty.

## Testing

- `npm run audit -- --check` (the gate) over the examples and the corpus, in CI.
- Geometry of flights (start corner, end corner, size) for every move.
- jsdom: the keyed patch (the five cases), `host()` for every place kind including paths, and the choreography test of
  step 2 (every place found, the stack shows the result before the reconcile, a cancelled play reconciles).
- Playwright: the `stfld` family on `points`, `boxing` and `arrays`; screenshots at the three sizes, before and after.
- A reduced-motion run ends on the same screen as an animated one.

## Risks

| Risk | Response |
|---|---|
| FLIP and growing rows fight the stack's `column-reverse` layout | Prototype A3 on the stack first; if it fights, lay the stack out with explicit order |
| The after view at a place is not the value of the move (a step over, a later write in the same trace) | Use the after view only for single-step traces and when the place still holds a value of the same type; otherwise the move's own value |
| A window of elements instead of the first 16 changes how arrays look | The window is the first elements plus those around the touched index, with `…` between; tested on `arrays` and `sorting` |
| A patching redraw is slower on large cards | Cards are small and transient until step 3; measure on `linq` and `dictionary` |
| The audit allowlist hides regressions | Kinds are keyed by opcode too, and the list can only shrink: CI fails on a line that no longer matches anything |

## Open questions

- [ ] Do the caller's touched slots deserve a real frame card now, or wait for step 3? (This plan: rows, no cards.)
- [ ] Should `ret` keep the callee's rows on screen for a moment, greyed out, as a trail? (This plan: no.)
- [ ] Animate the IL pane's scroll and the current-line decoration (Monaco): measure first with the extended audit.
