// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter, MemoryHost } from '../src/exec/index.ts';
import { EngineServer, type Event } from '../src/engine/index.ts';
import { Choreographer } from '../src/web/choreo.ts';
import { drawFrame, type StageParts } from '../src/web/stage.ts';
import { packLibrary, readInput, readProgramDll } from './helpers.ts';

type Stopped = Extract<Event, { type: 'stopped' }>;

function librariesOf(name: string): Record<string, Uint8Array> {
  const found: Record<string, Uint8Array> = {};
  const app = new Assembly(readProgramDll(name, 'Debug'));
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

function stage(): { parts: StageParts; overlay: HTMLElement } {
  document.body.innerHTML = `<ol id="stack"></ol><table id="args"></table><table id="locals"></table>
    <div id="cards"></div><div id="breadcrumb"></div><div id="formula"></div><div id="overlay"></div>
    <span id="t"></span><code id="p"></code><p id="x"></p>`;
  const $ = (id: string): HTMLElement => document.getElementById(id)!;
  return {
    parts: {
      stack: $('stack'),
      args: $('args'),
      locals: $('locals'),
      cards: $('cards'),
      breadcrumb: $('breadcrumb'),
      formula: $('formula'),
      title: $('t'),
      pseudo: $('p'),
      text: $('x'),
    },
    overlay: $('overlay'),
  };
}

/** The visible stack values just before the stage is reconciled must be the ones of the state after the step. */
function stackShown(parts: StageParts): string[] {
  return [...parts.stack.querySelectorAll<HTMLElement>(':scope > li[data-slot]')].map(
    (li) => li.querySelector(':scope > .val .x')?.textContent ?? '',
  );
}

async function play(
  name: string,
  steps: number,
  ms: number,
): Promise<{ unresolved: string[]; wrong: string[] }> {
  const events: Event[] = [];
  const server = new EngineServer((e) => events.push(e));
  await server.handle({
    id: 1,
    type: 'init',
    app: readProgramDll(name, 'Debug'),
    libraries: librariesOf(name),
    stdin: readInput(name),
    interval: 10_000,
  });
  const { parts, overlay } = stage();
  const choreo = new Choreographer(parts, overlay, { imm: () => null, branch: () => undefined });
  const first = events[events.length - 1] as Stopped;
  drawFrame(parts, first.frame, first.objects);
  const wrong: string[] = [];
  for (let i = 0; i < steps; i++) {
    await server.handle({ id: 10 + i, type: 'step' });
    const e = events[events.length - 1] as Stopped;
    if (e.reason === 'error' || !e.trace) break;
    const t = e.trace;
    await choreo.play(t, { frame: e.frame, objects: e.objects }, ms, () => {
      // Plain steps keep the frame: the slots that they touch must already show the new values.
      if (t.kind === 'step' && t.stack && e.frame) {
        const shown = stackShown(parts);
        e.frame.stack.forEach((v, n) => {
          if (n >= e.frame!.stack.length - t.stack!.pushes && v.stackType !== 'struct' && shown[n] !== v.text)
            wrong.push(`${name} step ${e.steps} ${t.name}: slot ${n} shows ${shown[n]}, not ${v.text}`);
        });
      }
      drawFrame(parts, e.frame, e.objects);
    });
    if (!e.frame) break;
  }
  return { unresolved: choreo.unresolved, wrong };
}

describe('choreographer', () => {
  it.each([
    'hello',
    'recursion',
    'structs',
    'objects',
    'exceptions',
    'numbers',
    'lists',
    'strings',
    'delegates',

    'sorting',
    'linq',
  ])(
    'plays %s: every place is found and the stack shows the result before the reconcile',
    async (name) => {
      const r = await play(name, 400, 0);
      expect(r.unresolved).toEqual([]);
      expect(r.wrong).toEqual([]);
    },
    60_000,
  );

  it('animated and instant plays end on the same screen', async () => {
    const a = await play('structs', 60, 1);
    const b = await play('structs', 60, 0);
    expect(a.unresolved).toEqual(b.unresolved);
    expect(a.wrong).toEqual(b.wrong);
  }, 60_000);

  it('a cancelled play still reconciles', async () => {
    const events: Event[] = [];
    const server = new EngineServer((e) => events.push(e));
    await server.handle({
      id: 1,
      type: 'init',
      app: readProgramDll('hello', 'Debug'),
      libraries: librariesOf('hello'),
      interval: 10_000,
    });
    const { parts, overlay } = stage();
    const choreo = new Choreographer(parts, overlay, { imm: () => null, branch: () => undefined });
    await server.handle({ id: 2, type: 'step' });
    const e = events[events.length - 1] as Stopped;
    let reconciled = 0;
    const p = choreo.play(e.trace!, { frame: e.frame, objects: e.objects }, 5000, () => void reconciled++);
    await choreo.cancel();
    await p;
    expect(reconciled).toBe(1);
  });
});
