import { afterAll, describe, expect, it } from 'vitest';
import { Engine, Stepper, Viewer, type FrameView, type ValueView } from '../src/engine/index.ts';
import { Describer, sameValue, textOf, type Effect, type Place, type Trace } from '../src/describe/index.ts';
import { OPCODES, PREFIX_CONSTRAINED, Op } from '../src/exec/index.ts';
import { loadProgram, programNames } from './helpers.ts';

/** How far into a program the test looks, and how often it describes an instruction of a library. */
const CAP = 400_000;
const LIBRARY_EVERY = 61;
/** Deeper than this many frames a call is stepped over: describing every instruction of a deep recursion takes too long. */
const DEEP = 64;

const isFrameBound = (p: Place): p is Extract<Place, { k: 'stack' | 'arg' | 'local' }> =>
  p.k === 'stack' || p.k === 'arg' || p.k === 'local';

const valueAt = (view: FrameView | null, p: Place): ValueView | null => {
  if (!view || !isFrameBound(p) || p.frame !== undefined) return null;
  let v: ValueView | undefined =
    p.k === 'stack' ? view.stack[p.i] : (p.k === 'arg' ? view.args : view.locals)[p.n]?.value;
  for (const name of p.path ?? []) {
    if (v && !v.fields) return UNKNOWN; // a struct on the stack whose type the view does not know
    v = v?.fields?.find((f) => f.name === name)?.value;
  }
  return v ?? null;
};
const UNKNOWN: ValueView = { type: '?', text: '?' };

/** The ops that ran in the corpus. */
const executed = new Set<number>();
const kinds = new Set<string>();
const events = new Set<string>();
const ops = new Map<number, string>();
for (const [raw, info] of OPCODES)
  if (raw !== PREFIX_CONSTRAINED && info.name.slice(-1) !== '.') ops.set(info.op, info.name);

const PROGRAMS = programNames().filter((n) => n !== 'stackoverflow');

/**
 * Runs a program and describes what it executes, checking every move against the real states. In a program's own
 * methods every call is stepped into (down to `DEEP` frames), so adding an instruction to a program never hides another one. With `mixed`, a
 * call is sometimes stepped over instead (see `MIXED`): that is how the `over` traces are produced.
 */
const check = (name: string, mixed: boolean): void => {
  {
    const p = loadProgram(name, 'Debug');
    const engine = new Engine(p.it, { interval: 1_000_000 });
    engine.start(p.app);
    const stepper = new Stepper(engine);
    const it = p.it;
    const viewer = new Viewer(it);
    const describer = new Describer(it);
    const problems: string[] = [];
    let described = 0;

    const verify = (tr: Trace, before: FrameView | null, after: FrameView | null): void => {
      const tag = `${name} step ${engine.steps} ${tr.name} (${tr.kind}) in method ${tr.method} pc ${tr.pc}`;
      kinds.add(tr.kind);
      for (const ph of tr.phases)
        for (const e of ph) if (e.t === 'throw') for (const v of e.events) events.add(v.t);
      if (tr.op >= 0) {
        executed.add(tr.op);
        const text = textOf(tr.op);
        if (!text.title || !text.explanation) problems.push(`${tag}: no text`);
      }
      if (tr.stack && before && after) {
        const want = before.stack.length - tr.stack.pops + tr.stack.pushes;
        if (want !== after.stack.length)
          problems.push(`${tag}: stack ${before.stack.length} -> ${after.stack.length}, trace says ${want}`);
      }
      for (const phase of tr.phases) {
        for (const e of phase as Effect[]) {
          if (e.t !== 'move') continue;
          const check = (place: Place, view: FrameView | null, side: string): void => {
            let got: ValueView | null;
            if (isFrameBound(place)) {
              if (place.frame !== undefined) return;
              got = valueAt(view, place);
              if (got === UNKNOWN) return;
              if (!got) {
                problems.push(`${tag}: ${side} ${JSON.stringify(place)} is not in the view`);
                return;
              }
            } else if (place.k === 'field' || place.k === 'elem' || place.k === 'static') {
              got = describer.readPlace(place);
              if (!got) {
                problems.push(`${tag}: ${side} ${JSON.stringify(place)} cannot be read`);
                return;
              }
            } else return;
            if (!sameValue(e.val, got))
              problems.push(
                `${tag}: ${side} ${JSON.stringify(place)} holds ${got.text}, the move says ${e.val.text} :: ${JSON.stringify(e)}`,
              );
          };
          check(e.from, before, 'source');
          check(e.to, after, 'destination');
        }
      }
    };

    while (!engine.finished && engine.steps < CAP) {
      const f = it.frame!;
      const inApp = f.method.asm === p.app;
      const sampled = inApp || engine.steps % LIBRARY_EVERY === 0;
      if (!sampled) {
        stepper.stepInto();
        continue;
      }
      const dec = f.mc.dec;
      const op = !f.native && it.pc < dec.count ? dec.op[it.pc] : -1;
      const isCall = op === Op.Call || op === Op.Callvirt || op === Op.Newobj;
      const over = isCall && (mixed ? engine.steps % 3 === 0 : it.frames.length > DEEP);
      const before = viewer.frame();
      const tr = describer.trace(() => (over ? stepper.stepOver() : stepper.stepInto()));
      verify(tr, before, viewer.frame());
      described++;
      if (problems.length > 20) break;
    }
    expect(problems.slice(0, 20)).toEqual([]);
    expect(described).toBeGreaterThan(0);
  }
};

describe.each(PROGRAMS)('describer: %s', (name) => {
  it(
    'describes every instruction with moves that agree with the real states',
    () => check(name, false),
    120_000,
  );
});

/** Programs that, with a call stepped over now and then, produce every kind of trace and every event of a throw. */
const MIXED = ['exceptions', 'objects'];
describe.each(MIXED)('describer, calls stepped over now and then: %s', (name) => {
  it(
    'describes every instruction with moves that agree with the real states',
    () => check(name, true),
    120_000,
  );
});

describe('describer: coverage of the corpus', () => {
  it('saw every kind of step and every event of a throw', () => {
    expect([...kinds].sort()).toEqual(['cctor', 'enter', 'leave', 'native', 'over', 'step', 'throw']);
    for (const e of ['throw', 'search', 'unwind', 'handler', 'discard', 'filter'])
      expect(events.has(e), `event ${e}`).toBe(true);
  });
});

afterAll(() => {
  const missing = [...ops].filter(([op]) => !executed.has(op)).map(([, n]) => n);
  // The opcodes the corpus never executes. What is left is not emitted by the C# compiler; `programs/opcodes` covers the rest.
  console.log(`opcodes not executed by the corpus (${missing.length}): ${missing.join(' ')}`);
});
