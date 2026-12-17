// The entry point of the Web Worker: it connects `EngineServer` to the messages of the page. Start it with
// `new Worker(url, { type: 'module' })` and send an `init` command (see `protocol.ts`).
import type { Command } from './protocol.ts';
import { EngineServer } from './server.ts';

const scope = globalThis as unknown as {
  postMessage(message: unknown): void;
  onmessage: ((event: { data: Command }) => void) | null;
};
const server = new EngineServer((e) => scope.postMessage(e));
scope.onmessage = (event) => void server.handle(event.data);
