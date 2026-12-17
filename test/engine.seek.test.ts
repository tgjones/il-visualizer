import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { Assembly } from '../src/pe/index.ts';
import { LoadedType } from '../src/types/index.ts';
import { Engine } from '../src/engine/index.ts';
import type { Interpreter } from '../src/exec/index.ts';
import { loadProgram } from './helpers.ts';

/** A value as plain data that two runs can be compared by; the loaded assemblies and types become their names. */
function plain(v: unknown, seen = new Set<unknown>()): unknown {
  if (typeof v === 'bigint') return `${v}n`;
  if (typeof v === 'function') return `function ${v.name}`;
  if (v === null || typeof v !== 'object') return v;
  if (ArrayBuffer.isView(v))
    return createHash('sha1')
      .update(new Uint8Array(v.buffer, v.byteOffset, v.byteLength))
      .digest('hex');
  if (v instanceof Assembly) return `assembly ${v.name}`;
  if (v instanceof LoadedType) return `type ${v.id}`;
  if (v instanceof Map) return [...v].map(([k, x]) => [plain(k, seen), plain(x, seen)]);
  if (seen.has(v)) return 'cycle';
  seen.add(v);
  const out = Array.isArray(v)
    ? v.map((x) => plain(x, seen))
    : Object.fromEntries(Object.entries(v).map(([k, x]) => [k, plain(x, seen)]));
  seen.delete(v);
  return out;
}

/** The state of a run outside the memory. */
function stateOf(it: Interpreter): unknown {
  const s = it.snapshot();
  return plain({
    ...s,
    frames: s.frames.map((f) => ({ ...f, method: f.method.id, mc: undefined })),
    states: [...s.states].map(([def, v]) => [def.name, v]),
  });
}

/** Where the memory in use of two runs first differs, or null when it is the same. */
function firstDifference(a: Interpreter, b: Interpreter): string | null {
  const ra = a.usedRanges();
  if (JSON.stringify(ra) !== JSON.stringify(b.usedRanges())) return 'the ranges in use differ';
  for (const [start, end] of ra)
    for (let i = start; i < end; i++)
      if (a.mem.u8[i] !== b.mem.u8[i]) return `byte 0x${i.toString(16)} (range 0x${start.toString(16)})`;
  return null;
}

/** A fixed series of numbers in [0, 1), so that a failure can be repeated. */
const random = (seed: number) => () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 2 ** 32;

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
