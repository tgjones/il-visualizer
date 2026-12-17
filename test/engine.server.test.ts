import { Worker } from 'node:worker_threads';
import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter, MemoryHost } from '../src/exec/index.ts';
import { EngineServer, type Command, type Event } from '../src/engine/index.ts';
import { packLibrary, readExpected, readInput, readProgramDll } from './helpers.ts';

/** The IL of every library that a program loads, found by running it once. */
function librariesOf(name: string): Record<string, Uint8Array> {
  const found: Record<string, Uint8Array> = {};
  const app = new Assembly(readProgramDll(name, 'Release'));
  const ctx = new AssemblyContext((n) => {
    const b = packLibrary(n);
    if (b) found[n] = b;
    return b;
  });
  ctx.add(app);
  const it = new Interpreter(new TypeSystem(ctx), new MemoryHost(readInput(name)));
  it.start(app, []);
  it.run();
  return found;
}

const text = (e: Extract<Event, { type: 'stopped' }>, fd: 1 | 2): string =>
  Buffer.concat(e.output.chunks.filter((c) => c.fd === fd).map((c) => c.bytes)).toString('utf8');

type Stopped = Extract<Event, { type: 'stopped' }>;

describe('engine server', () => {
  const name = 'linq';
  const libraries = librariesOf(name);
  const init = (id: number): Command => ({
    id,
    type: 'init',
    app: readProgramDll(name, 'Release'),
    libraries,
    interval: 10_000,
  });

  it('steps, runs with a limit, pauses, seeks and runs to the end', async () => {
    const events: Event[] = [];
    const server = new EngineServer((e) => events.push(e));
    const last = (): Stopped => events[events.length - 1] as Stopped;

    await server.handle(init(1));
    expect(last()).toMatchObject({ type: 'stopped', id: 1, steps: 0, status: 'running' });

    await server.handle({ id: 2, type: 'step', count: 5 });
    expect(last()).toMatchObject({ id: 2, reason: 'limit', steps: 5 });

    await server.handle({ id: 3, type: 'run', limit: 1000 });
    expect(last()).toMatchObject({ id: 3, reason: 'limit', steps: 1005 });

    // `run` goes on after its first slice; `pause` reaches it while it waits to give the channel a turn.
    const running = server.handle({ id: 4, type: 'run' });
    await server.handle({ id: 5, type: 'pause' });
    await running;
    expect(last()).toMatchObject({ id: 4, reason: 'paused' });
    expect(last().steps).toBeGreaterThan(1005);
    expect(events.filter((e) => e.type === 'stopped' && e.id === 5)).toHaveLength(0);

    await server.handle({ id: 6, type: 'run' });
    const end = last();
    expect(end).toMatchObject({ id: 6, reason: 'exited', status: 'exited' });
    expect(end.exitCode).toBe(readExpected(name, 'Release').exitCode);
    const all = (): string => events.map((e) => (e.type === 'stopped' ? text(e, 1) : '')).join('');
    expect(all()).toBe(readExpected(name, 'Release').stdout);

    // Going back takes the output back too: the page is told to start over.
    await server.handle({ id: 7, type: 'seek', step: 1 });
    expect(last()).toMatchObject({ id: 7, steps: 1, status: 'running' });
    expect(last().output).toEqual({ reset: true, chunks: [] });
    await server.handle({ id: 8, type: 'run' });
    expect(last()).toMatchObject({ reason: 'exited', exitCode: end.exitCode });
    expect(last().output.reset).toBe(false);
    expect(text(last(), 1)).toBe(readExpected(name, 'Release').stdout);

    // A command while it runs, or before `init`, is rejected.
    await server.handle({ id: 9, type: 'seek', step: 0 });
    const busy = server.handle({ id: 10, type: 'run' });
    await server.handle({ id: 11, type: 'seek', step: 0 });
    await server.handle({ id: 12, type: 'pause' });
    await busy;
    expect(events).toContainEqual({ type: 'rejected', id: 11, message: expect.stringContaining('running') });
    const fresh = new EngineServer((e) => events.push(e));
    await fresh.handle({ id: 13, type: 'step' });
    expect(events[events.length - 1]).toMatchObject({ type: 'rejected', id: 13 });
  }, 60_000);

  it('steps into, over and out, and back, and sends each listing once', async () => {
    const events: Event[] = [];
    const server = new EngineServer((e) => events.push(e));
    const last = (): Stopped => events[events.length - 1] as Stopped;
    await server.handle(init(1));
    const main = last().frame!;
    expect(main.pc).toBe(0);
    expect(main.calls).toHaveLength(1);
    expect(Object.keys(last().listings)).toEqual([String(main.method)]);

    // Into: step until a callee is on top of Main; its listing comes once.
    let id = 2;
    while (last().frame!.calls.length < 2) await server.handle({ id: id++, type: 'step' });
    const callee = last().frame!;
    expect(Object.keys(last().listings)).toEqual([String(callee.method)]);
    const into = last().steps;
    await server.handle({ id: id++, type: 'stepOut' });
    expect(last().frame!.method).toBe(main.method);
    expect(last().listings).toEqual({});
    expect(last().steps).toBeGreaterThan(into);

    // Back from here goes to the last step at depth 1: the call, in Main, before the callee.
    await server.handle({ id: id++, type: 'back' });
    expect(last().frame!.calls).toHaveLength(1);
    expect(last().steps).toBeLessThan(into);
    await server.handle({ id: id++, type: 'stepOver' });
    expect(last().frame!.calls).toHaveLength(1);
    // One instruction back is the `ret` of the callee that was stepped over.
    await server.handle({ id, type: 'stepBack' });
    expect(last().frame!.calls).toHaveLength(2);
  }, 60_000);

  it('runs in a worker thread', async () => {
    const worker = new Worker(new URL('./worker-node.ts', import.meta.url));
    const next = (): Promise<Event> => new Promise((resolve) => worker.once('message', resolve));
    try {
      worker.postMessage(init(1));
      expect(await next()).toMatchObject({ type: 'stopped', id: 1, steps: 0 });
      worker.postMessage({ id: 2, type: 'run' } satisfies Command);
      const end = (await next()) as Stopped;
      expect(end).toMatchObject({ id: 2, reason: 'exited' });
      expect(text(end, 1)).toBe(readExpected(name, 'Release').stdout);
    } finally {
      await worker.terminate();
    }
  }, 60_000);
});
