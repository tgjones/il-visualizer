import { describe, expect, it } from 'vitest';
import { Engine } from '../src/engine/index.ts';
import { loadProgram } from './helpers.ts';
import { firstDifference, random, stateOf } from './compare.ts';

const PROGRAMS = ['lists', 'exceptions', 'linq', 'dictionary', 'modern', 'strings', 'exceptions2', 'structs'];

describe.each([0, 13])('seek, with the test collector every %i allocations', (every) => {
  for (const name of PROGRAMS) {
    it(`${name}: a state reached by seeking is the state of a straight run`, () => {
      const make = (): ReturnType<typeof loadProgram> => {
        const p = loadProgram(name, 'Release');
        p.it.heap.gcEvery = every;
        return p;
      };
      // The whole run once, to know how long it is and to leave checkpoints behind.
      const seeker = make();
      const engine = new Engine(seeker.it, { interval: 3_000 });
      engine.start(seeker.app);
      engine.run();
      const total = engine.steps;
      expect(engine.checkpointSteps.length).toBeGreaterThan(1);
      const next = random(total);
      // Some places that are hard (a checkpoint, just before and after one, the first and last instructions) and
      // some at random, visited in an order that goes back and forth.
      const c = engine.checkpointSteps[1];
      const targets = [
        total,
        1,
        c,
        c - 1,
        c + 1,
        ...Array.from({ length: 6 }, () => Math.floor(next() * total)),
      ];
      for (const target of targets) {
        engine.seek(target);
        const straight = make();
        straight.start();
        straight.it.run(undefined, target);
        expect(seeker.it.steps).toBe(straight.it.steps);
        expect(stateOf(seeker.it), `state at step ${target}`).toEqual(stateOf(straight.it));
        expect(firstDifference(seeker.it, straight.it), `memory at step ${target}`).toBeNull();
        expect(seeker.host.text(1)).toBe(straight.host.text(1));
        expect(seeker.host.text(2)).toBe(straight.host.text(2));
      }
    }, 120_000);
  }
});
