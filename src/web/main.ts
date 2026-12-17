import * as monaco from 'monaco-editor/editor/editor.api.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import type { WebCommand, WebEvent } from './worker.ts';

(self as unknown as { MonacoEnvironment: monaco.Environment }).MonacoEnvironment = {
  getWorker: () => new EditorWorker(),
};

interface Example {
  id: string;
  title: string;
}

const $ = <T extends HTMLElement>(id: string): T => document.getElementById(id) as T;
const base = new URL(import.meta.env.BASE_URL, location.href).href;
const status = $('status');
const out = $('out');

// The IL pane of step 2: empty for now.
monaco.editor.create($('il'), { value: '', readOnly: true, automaticLayout: true, theme: 'vs-dark' });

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
const send = (cmd: Without<Extract<WebCommand, { type: 'run' | 'open' }>>): Promise<WebEvent> =>
  new Promise((resolve) => {
    const id = nextId++;
    waiting.set(id, resolve);
    worker.postMessage({ ...cmd, id } as WebCommand);
  });

async function start(id: string): Promise<void> {
  status.textContent = 'loading';
  out.textContent = '';
  const opened = await send({
    type: 'open',
    base,
    dll: `${base}examples/${id}.dll`,
    input: `${base}examples/${id}.in`,
  });
  if (opened.type === 'rejected') return void (status.textContent = `failed: ${opened.message}`);
  const done = await send({ type: 'run' });
  if (done.type === 'rejected') return void (status.textContent = `failed: ${done.message}`);
  if (done.type === 'stopped') {
    const decoder = new TextDecoder();
    out.textContent = done.output.chunks.map((c) => decoder.decode(c.bytes)).join('');
    status.textContent =
      done.reason === 'error' ? `error: ${done.error}` : `${done.status}, exit code ${done.exitCode}`;
  }
}

const examples = (await (await fetch(`${base}examples/examples.json`)).json()) as Example[];
const picker = $<HTMLSelectElement>('example');
for (const e of examples) picker.add(new Option(e.title, e.id));
picker.onchange = () => void start(picker.value);
void start(picker.value);
