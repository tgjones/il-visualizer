// Runs `EngineServer` in a `node:worker_threads` worker, as `src/engine/worker.ts` runs in a browser.
import { parentPort } from 'node:worker_threads';
import type { Command } from '../src/engine/index.ts';
import { EngineServer } from '../src/engine/index.ts';

const port = parentPort!;
const server = new EngineServer((e) => port.postMessage(e));
port.on('message', (c: Command) => void server.handle(c));
