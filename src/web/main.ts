import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import type { Event, ListingView } from '../engine/index.ts';
import type { WebCommand, WebEvent } from './worker.ts';
import { ILPane } from './il.ts';
import { Choreographer } from './choreo.ts';
import { drawFrame, drawStrip, el, textOf, type StageParts } from './stage.ts';
import './style.css';

(self as unknown as { MonacoEnvironment: { getWorker: () => Worker } }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

interface Example {
  id: string;
  title: string;
}
type Stopped = Extract<Event, { type: 'stopped' }>;

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const base = new URL(import.meta.env.BASE_URL, location.href).href;
const status = $('status');
const out = $('out');
const stdin = $<HTMLTextAreaElement>('stdin');
const pane = new ILPane($('il'));
const parts: StageParts = {
  stack: $('stack'),
  args: $('args'),
  locals: $('locals'),
  cards: $('cards'),
  breadcrumb: $('breadcrumb'),
  formula: $('formula'),
  title: $('stripTitle'),
  pseudo: $('stripPseudo'),
  text: $('stripText'),
};

const choreo = new Choreographer(parts, $('overlay'), {
  imm: () => pane.operandRect(),
  branch: (il) => void pane.flash(il),
});

// `?audit` collects, for each play, what the reconcile at its end changed on screen (`npm run audit`).
if (new URLSearchParams(location.search).has('audit')) {
  const log: { op: string; step: number; changes: string[] }[] = [];
  (window as unknown as { __audit: typeof log }).__audit = log;
  choreo.audit = (trace, changes) =>
    log.push({ op: trace.name, step: Number($('count').textContent?.slice(5)), changes });
}

/** Milliseconds of one phase at 1×; 0 is instant. With reduced motion everything is instant. `?ms=` is for tools. */
const BASE_MS = Number(new URLSearchParams(location.search).get('ms')) || 700;
const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
const phaseMs = (): number => {
  const f = Number($<HTMLSelectElement>('speed').value);
  return f && !reduced.matches ? BASE_MS / f : 0;
};

// ---- The worker ---------------------------------------------------------------------------------------------------

const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
let nextId = 1;
const waiting = new Map<number, (e: WebEvent) => void>();
worker.onmessage = (m: MessageEvent<WebEvent>) => {
  const e = m.data;
  if (e.type === 'loaded') {
    status.dataset.fetched = String(e.stats.fetched);
    status.dataset.cached = String(e.stats.cached);
  } else waiting.get(e.id)?.(e);
};
type Without<T> = T extends unknown ? Omit<T, 'id'> : never;
const send = (cmd: Without<WebCommand>): Promise<WebEvent> =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    worker.postMessage({ ...cmd, id } as WebCommand);
  });

// ---- The page -----------------------------------------------------------------------------------------------------

const listings = new Map<number, ListingView[]>();
const decoder = new TextDecoder();
let console_: { fd: 1 | 2; text: string }[] = [];
let ended = true;
let example = '';

const buttons = ['into', 'over', 'stepOut', 'back', 'backInto', 'run', 'reset'].map((id) =>
  $<HTMLButtonElement>(id),
);
const setBusy = (b: boolean): void => {
  for (const button of buttons)
    button.disabled =
      b || (ended && button.id !== 'reset' && button.id !== 'back' && button.id !== 'backInto');
};

function drawConsole(): void {
  out.replaceChildren(...console_.map((c) => (c.fd === 2 ? el('span', 'err', c.text) : c.text)));
}

/** Takes in what a stop brings besides the frame: output and listings. */
function absorb(e: Stopped): void {
  if (e.output.reset) console_ = [];
  for (const c of e.output.chunks) console_.push({ fd: c.fd, text: decoder.decode(c.bytes) });
  drawConsole();
  for (const [id, l] of Object.entries(e.listings)) listings.set(Number(id), l);
  ended = e.frame === null;
}

/** Draws the state after a stop: the stage, the IL pane, the strip and the status. */
function draw(e: Stopped): void {
  drawFrame(parts, e.frame, e.objects);
  if (e.frame) {
    pane.show(e.frame.method, listings.get(e.frame.method), e.frame.pc);
    drawStrip(parts, e.frame.next >= 0 ? textOf(e.frame.next) : null);
  } else {
    pane.show(-1, undefined, -1);
    drawStrip(parts, null, {
      text: e.error ?? `The program ended with exit code ${e.exitCode}.`,
      error: e.reason === 'error',
    });
  }
  $('count').textContent = `step ${e.steps}`;
  history.replaceState(null, '', link(example, e.steps));
  status.textContent =
    e.reason === 'error' ? `error: ${e.error}` : ended ? `${e.status}, exit code ${e.exitCode}` : 'paused';
}

/** Shows a stop; a forward step with a trace is played first when the speed is not instant. */
async function show(e: Stopped, animate: boolean): Promise<void> {
  absorb(e);
  const ms = phaseMs();
  if (animate && ms > 0 && e.trace) {
    status.textContent = 'playing';
    await choreo.play(e.trace, { frame: e.frame, objects: e.objects }, ms, () => draw(e), true);
  } else draw(e);
}

/** A command that the user gave: whatever plays is cut short first, so that the page agrees with the engine. */
async function command(cmd: Without<WebCommand>, animate = false): Promise<void> {
  if (running) return;
  await choreo.cancel();
  setBusy(true);
  let e: WebEvent;
  try {
    e = await send(cmd);
  } finally {
    setBusy(false);
  }
  if (e.type === 'rejected') status.textContent = `failed: ${e.message}`;
  else if (e.type === 'stopped') await show(e, animate);
}

// ---- Run: Step over again and again, or in slices to the end when instant -----------------------------------------

let running = false;
let paused = false;
const runButton = $<HTMLButtonElement>('run');

async function run(): Promise<void> {
  if (running) {
    // The button is Pause: stop the slices in the engine, or the loop of steps.
    paused = true;
    void choreo.cancel();
    worker.postMessage({ id: nextId++, type: 'pause' } satisfies WebCommand);
    return;
  }
  await choreo.cancel();
  running = true;
  paused = false;
  runButton.textContent = 'Pause';
  setBusy(true);
  runButton.disabled = false;
  $<HTMLButtonElement>('reset').disabled = false;
  try {
    while (!paused && !ended) {
      const ms = phaseMs();
      const e = await send(ms > 0 ? { type: 'stepOver' } : { type: 'run' });
      if (e.type === 'rejected') {
        status.textContent = `failed: ${e.message}`;
        break;
      }
      if (e.type !== 'stopped') break;
      await show(e, true);
      if (e.reason === 'error' || e.reason === 'exited' || e.reason === 'paused') break;
      if (ms === 0 && e.reason !== 'limit') break;
    }
  } finally {
    running = false;
    runButton.textContent = 'Run';
    setBusy(false);
  }
}

async function start(id: string, fresh: boolean): Promise<void> {
  paused = true;
  if (running) worker.postMessage({ id: nextId++, type: 'pause' } satisfies WebCommand);
  while (running) await new Promise((r) => setTimeout(r, 10));
  await choreo.cancel();
  example = id;
  status.textContent = 'loading';
  setBusy(true);
  if (fresh) stdin.value = await (await fetch(`${base}examples/${id}.in`)).text();
  listings.clear();
  pane.clear();
  console_ = [];
  const opened = await send({
    type: 'open',
    base,
    dll: `${base}examples/${id}.dll`,
    stdin: new TextEncoder().encode(stdin.value),
  });
  if (opened.type === 'rejected') {
    status.textContent = `failed: ${opened.message}`;
    return setBusy(false);
  }
  if (opened.type === 'stopped') await show(opened, false);
  setBusy(false);
}

/** The address of an example at an engine step; that is all a share link holds. */
function link(id: string, step: number): string {
  const url = new URL(location.href);
  url.hash = step > 0 ? `${id}@${step}` : id;
  return url.href;
}

/** `#example@step` (or `#example`) from the address; the example must be in the list. */
function fromHash(ids: string[]): { id: string; step: number } | undefined {
  const m = /^#([\w.-]+?)(?:@(\d+))?$/.exec(location.hash);
  return m && ids.includes(m[1]) ? { id: m[1], step: Number(m[2] ?? 0) } : undefined;
}

const actions: Record<string, () => void> = {
  into: () => void command({ type: 'step' }, true),
  over: () => void command({ type: 'stepOver' }, true),
  stepOut: () => void command({ type: 'stepOut' }),
  back: () => void command({ type: 'back' }),
  backInto: () => void command({ type: 'stepBack' }),
  run: () => void run(),
  reset: () => void start(example, false),
  share: () => {
    const text = link(example, Number($('count').textContent?.replace('step ', '') ?? 0));
    void navigator.clipboard?.writeText(text).catch(() => undefined);
    status.textContent = 'link copied';
  },
};
for (const [id, action] of Object.entries(actions)) $(id).onclick = action;

const KEYS: Record<string, string> = {
  ArrowRight: 'into',
  ArrowDown: 'over',
  ArrowUp: 'stepOut',
  ArrowLeft: 'back',
  ' ': 'run',
  r: 'reset',
  R: 'reset',
};
document.addEventListener(
  'keydown',
  (ev) => {
    const target = ev.target as HTMLElement;
    if (ev.ctrlKey || ev.metaKey || ev.altKey || /^(TEXTAREA|INPUT|SELECT)$/.test(target.tagName)) return;
    const id = ev.shiftKey && ev.key === 'ArrowLeft' ? 'backInto' : KEYS[ev.key];
    if (!id) return;
    ev.preventDefault();
    const button = $<HTMLButtonElement>(id);
    if (!button.disabled) button.click();
  },
  true,
);

const examples = (await (await fetch(`${base}examples/examples.json`)).json()) as Example[];
const picker = $<HTMLSelectElement>('example');
for (const e of examples) picker.add(new Option(e.title, e.id));
picker.onchange = () => void start(picker.value, true);
const shared = fromHash(examples.map((e) => e.id));
if (shared) picker.value = shared.id;
await start(picker.value, true);
// A shared link opens at the same engine step: the engine seeks there, and nothing is animated.
if (shared && shared.step > 0 && !ended) await command({ type: 'seek', step: shared.step });
