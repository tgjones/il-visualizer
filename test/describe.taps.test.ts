import { describe, expect, it } from 'vitest';
import { Describer, type ThrowEvent, type Trace } from '../src/describe/index.ts';
import { loadProgram } from './helpers.ts';

/** Runs a program to its end one step at a time, describing each; `tap` tells whether the describer watches. */
function run(name: string, watch: boolean): { traces: Trace[]; steps: number; out: string; code: number } {
  const p = loadProgram(name, 'Debug');
  p.start();
  const d = new Describer(p.it);
  const traces: Trace[] = [];
  while (p.it.status === 'running') {
    if (watch) traces.push(d.trace(() => p.it.step()));
    else p.it.step();
  }
  return {
    traces,
    steps: p.it.steps,
    out: Buffer.concat(p.host.out[1]).toString(),
    code: p.it.exitCode,
  };
}

const eventsOf = (traces: Trace[]): ThrowEvent[][] =>
  traces.flatMap((t) => t.phases.flatMap((ph) => ph.flatMap((e) => (e.t === 'throw' ? [e.events] : []))));

describe('taps', { timeout: 120_000 }, () => {
  it('do not change the run', () => {
    const a = run('exceptions', true);
    const b = run('exceptions', false);
    expect(a.steps).toBe(b.steps);
    expect(a.out).toBe(b.out);
    expect(a.code).toBe(b.code);
  });

  it('report a throw, the regions the search looked at, and where it was handled', () => {
    const all = eventsOf(run('exceptions', true).traces);
    const starts = all.filter((e) => e[0].t === 'throw');
    expect(starts.length).toBeGreaterThan(0);
    const caught = starts.find(
      (e) => e.some((x) => x.t === 'search' && x.result === 'match') && e.some((x) => x.t === 'handler'),
    );
    expect(caught, 'a throw found and reached its catch').toBeDefined();
    expect(caught![0].t).toBe('throw');
  });

  it('report the finally blocks that the unwinding enters, and the frames it discards', () => {
    const all = eventsOf(run('exceptions', true).traces).flat();
    expect(all.some((e) => e.t === 'unwind' && e.region === 'finally')).toBe(true);
    expect(all.some((e) => e.t === 'discard')).toBe(true);
  });

  it('report an exception that nothing handles', () => {
    const all = eventsOf(run('unhandled', true).traces).flat();
    expect(all.some((e) => e.t === 'unhandled')).toBe(true);
  });

  it('report a static constructor starting, and its failure', () => {
    const traces = run('initfail', true).traces;
    expect(traces.some((t) => t.kind === 'cctor')).toBe(true);
    expect(
      eventsOf(traces)
        .flat()
        .some((e) => e.t === 'throw'),
    ).toBe(true);
  });

  it('are off outside a watched step', () => {
    const p = loadProgram('hello', 'Debug');
    p.start();
    const d = new Describer(p.it);
    d.trace(() => p.it.step());
    expect(p.it.tap).toBeNull();
    expect(() =>
      d.trace(() => {
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(p.it.tap).toBeNull();
  });
});
