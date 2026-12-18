import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import type { Event, ListingView } from '../engine/index.ts';
import type { WebCommand, WebEvent } from './worker.ts';
import { ILPane } from './il.ts';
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
  title: $('stripTitle'),
  pseudo: $('stripPseudo'),
  text: $('stripText'),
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

function show(e: Stopped): void {
  if (e.output.reset) console_ = [];
  for (const c of e.output.chunks) console_.push({ fd: c.fd, text: decoder.decode(c.bytes) });
  drawConsole();
  for (const [id, l] of Object.entries(e.listings)) listings.set(Number(id), l);
  ended = e.frame === null;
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
  status.textContent =
    e.reason === 'error' ? `error: ${e.error}` : ended ? `${e.status}, exit code ${e.exitCode}` : 'paused';
}

async function command(cmd: Without<WebCommand>): Promise<void> {
  setBusy(true);
  try {
    const e = await send(cmd);
    if (e.type === 'rejected') status.textContent = `failed: ${e.message}`;
    else if (e.type === 'stopped') show(e);
  } finally {
    setBusy(false);
  }
}

async function start(id: string, fresh: boolean): Promise<void> {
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
  if (opened.type === 'stopped') show(opened);
  setBusy(false);
}

$('into').onclick = () => void command({ type: 'step' });
$('over').onclick = () => void command({ type: 'stepOver' });
$('stepOut').onclick = () => void command({ type: 'stepOut' });
$('back').onclick = () => void command({ type: 'back' });
$('backInto').onclick = () => void command({ type: 'stepBack' });
$('run').onclick = () => void command({ type: 'run' });
$('reset').onclick = () => void start(example, false);

const examples = (await (await fetch(`${base}examples/examples.json`)).json()) as Example[];
const picker = $<HTMLSelectElement>('example');
for (const e of examples) picker.add(new Option(e.title, e.id));
picker.onchange = () => void start(picker.value, true);
void start(picker.value, true);
