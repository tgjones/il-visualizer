import { describe, expect, it } from 'vitest';
import { Engine, Stepper, Viewer } from '../src/engine/index.ts';
import { loadProgram, programNames } from './helpers.ts';
import { firstDifference, random, stateOf } from './compare.ts';

/** How far into a program the tests look: long runs would only make the brute-force search slow. */
const CAP = 50_000;

const start = (name: string, interval = 10_000) => {
  const p = loadProgram(name, 'Debug');
  const engine = new Engine(p.it, { interval });
  engine.start(p.app);
  return { ...p, engine, stepper: new Stepper(engine) };
};

/** The depth of the frame stack before each step, up to `CAP` steps and the end of the program. */
function depths(name: string): number[] {
  const { it, engine } = start(name);
  const out: number[] = [];
  while (!engine.finished && out.length < CAP) {
    out.push(Math.max(1, it.frames.length));
    it.step();
  }
  out.push(Math.max(1, it.frames.length));
  return out;
}

/** `stackoverflow` holds 250,000 frames, and every checkpoint copies them all: it does not fit a test that takes many. */
const PROGRAMS = programNames().filter((n) => n !== 'stackoverflow');

describe.each(PROGRAMS)('stepper: %s', (name) => {
  const all = depths(name);
  const total = all.length - 1;
  const picks = (n: number): number[] => {
    const next = random(total + 7);
    return [0, 1, total, ...Array.from({ length: n }, () => Math.floor(next() * total))];
  };

  it('Back is the last earlier step at the current depth or less', () => {
    const { engine, stepper } = start(name);
    for (const at of picks(8)) {
      engine.seek(at);
      if (engine.steps !== at) continue; // the program ended before
      stepper.back();
      let expected = 0;
      for (let s = at - 1; s >= 0; s--) {
        if (all[s] <= Math.max(1, all[at])) {
          expected = s;
          break;
        }
      }
      expect(engine.steps, `back from ${at}`).toBe(at === 0 ? 0 : expected);
    }
  });

  it('Step over then Back returns to the start, unless the step returned', () => {
    const { it, engine, stepper } = start(name);
    const reference = start(name);
    for (const at of picks(4)) {
      engine.seek(at);
      if (engine.steps !== at || engine.finished) continue;
      const depth = it.frames.length;
      stepper.stepOver(undefined, 7);
      if (it.frames.length < depth) continue;
      if (engine.finished) continue;
      stepper.back();
      expect(engine.steps).toBe(at);
      reference.engine.seek(at);
      expect(stateOf(it)).toEqual(stateOf(reference.it));
      expect(firstDifference(it, reference.it)).toBeNull();
    }
  });

  it('Step into then Step back into is the identity, and over does not depend on slices', () => {
    const a = start(name);
    const b = start(name);
    for (const at of picks(4)) {
      a.engine.seek(at);
      b.engine.seek(at);
      if (a.engine.steps !== at || a.engine.finished) continue;
      a.stepper.stepInto();
      a.stepper.stepBackInto();
      expect(a.engine.steps).toBe(at);
      a.stepper.stepOver(undefined, 1_000_000);
      b.stepper.stepOver(undefined, 5);
      expect(a.engine.steps).toBe(b.engine.steps);
      expect(a.it.frames.length).toBe(b.it.frames.length);
    }
  });

  it('the frame view can be built at every kind of place', () => {
    const { it, engine } = start(name);
    const viewer = new Viewer(it);
    for (const at of picks(12)) {
      engine.seek(at);
      const view = viewer.frame();
      if (it.status !== 'running') {
        expect(view).toBeNull();
        continue;
      }
      expect(view!.calls.length).toBe(it.frames.length);
      expect(view!.pc).toBe(it.pc);
      if (it.frame!.mc.dec.count > 0) expect(viewer.listing(it.frame!).length).toBe(it.frame!.mc.dec.count);
    }
  });
});

describe('frame view', () => {
  it('shows the arguments, locals and stack of Main in the recursion program', () => {
    const { it, engine, stepper } = start('recursion');
    const viewer = new Viewer(it);
    const first = viewer.frame()!;
    expect(first.calls).toHaveLength(1);
    expect(first.pc).toBe(0);
    // Step into the first call: the callee sits on top of Main, and its arguments are in its view.
    for (let i = 0; i < 200 && it.frames.length < 2; i++) stepper.stepInto();
    const callee = viewer.frame()!;
    expect(callee.calls).toHaveLength(2);
    expect(callee.args.length).toBeGreaterThan(0);
    expect(callee.args[0].value.type).toMatch(/^(int32|int64)$/);
    stepper.stepOut();
    expect(it.frames.length).toBe(1);
    expect(engine.steps).toBeGreaterThan(0);
  });

  it('gives tags to objects and the text of strings', () => {
    const { it, stepper } = start('strings');
    const viewer = new Viewer(it);
    let found = false;
    for (let i = 0; i < 5_000 && !found; i++) {
      stepper.stepInto();
      const view = viewer.frame();
      found = !!view?.stack.some((s) => s.stackType === 'O' && s.str !== undefined);
    }
    expect(found).toBe(true);
  });
});
