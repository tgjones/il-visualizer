// The Web Worker of the page: it loads an example and the libraries it needs, then is the engine of `src/engine`.
import { Assembly } from '../pe/index.ts';
import type { Command, Event } from '../engine/index.ts';
import { EngineServer } from '../engine/index.ts';
import { closure, loadLibraries, type Manifest, type PackStats } from './pack.ts';

/** What the page sends besides the engine's commands: start an example. */
export type OpenCommand = { id: number; type: 'open'; base: string; dll: string; input?: string };
export type WebCommand = Command | OpenCommand;
/** What the page gets besides the engine's events: the libraries are in. */
export type WebEvent = Event | { type: 'loaded'; id: number; stats: PackStats; libraries: string[] };

const scope = globalThis as unknown as {
  postMessage(message: WebEvent): void;
  onmessage: ((event: { data: WebCommand }) => void) | null;
};
const server = new EngineServer((e) => scope.postMessage(e));

const bytes = async (url: string): Promise<Uint8Array> => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`Could not fetch ${url}: ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};

async function open(cmd: OpenCommand): Promise<void> {
  try {
    // The manifest is fetched on every load: its hashes say which cached libraries are still good.
    const manifest = (await (
      await fetch(`${cmd.base}pack/manifest.json`, { cache: 'no-store' })
    ).json()) as Manifest;
    const [app, stdin] = await Promise.all([bytes(cmd.dll), cmd.input ? bytes(cmd.input) : undefined]);
    const names = closure(manifest, new Assembly(app).referencedAssemblies());
    const { libraries, stats } = await loadLibraries(cmd.base, manifest, names);
    scope.postMessage({ type: 'loaded', id: cmd.id, stats, libraries: names });
    await server.handle({ id: cmd.id, type: 'init', app, libraries, stdin });
  } catch (e) {
    scope.postMessage({ type: 'rejected', id: cmd.id, message: e instanceof Error ? e.message : String(e) });
  }
}

scope.onmessage = (event) => {
  const cmd = event.data;
  void (cmd.type === 'open' ? open(cmd) : server.handle(cmd));
};
