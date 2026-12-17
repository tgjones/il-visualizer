import { Assembly, AssemblyContext } from '../pe/index.ts';
import { TypeSystem } from '../types/index.ts';
import { Interpreter, MemoryHost } from '../exec/index.ts';
import { Engine, type StopReason } from './engine.ts';
import type { Command, Event, OutputChunks } from './protocol.ts';

/** How many instructions run before the server looks for a `pause`. */
const SLICE = 50_000;

const yieldToMessages = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/**
 * The engine behind a message channel: it receives `Command`s and sends `Event`s through `post`. It is the whole of the
 * worker; the page needs only the protocol. A `run` goes on in slices and gives the channel a turn between them, so
 * that a `pause` can arrive.
 */
export class EngineServer {
  private readonly post: (e: Event) => void;
  private engine: Engine | null = null;
  private host: MemoryHost | null = null;
  private running = false;
  private pauseRequested = false;
  /** How many chunks of each output the page has been sent. */
  private sent = [0, 0, 0];

  constructor(post: (e: Event) => void) {
    this.post = post;
  }

  async handle(cmd: Command): Promise<void> {
    if (cmd.type === 'pause') {
      this.pauseRequested = this.running;
      return;
    }
    if (this.running) return this.reject(cmd.id, 'The program is running: pause it first.');
    try {
      switch (cmd.type) {
        case 'init':
          return this.init(cmd);
        case 'step':
          return this.report(cmd.id, this.need().step(cmd.count ?? 1));
        case 'seek':
          return this.report(cmd.id, this.need().seek(cmd.step));
        case 'run':
          return await this.run(cmd.id, cmd.limit ?? Infinity);
      }
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (this.engine) this.report(cmd.id, 'error', message);
      else this.reject(cmd.id, message);
    }
  }

  private need(): Engine {
    if (!this.engine) throw new Error('The program has not been started: send init first.');
    return this.engine;
  }

  private reject(id: number, message: string): void {
    this.post({ type: 'rejected', id, message });
  }

  private init(cmd: Extract<Command, { type: 'init' }>): void {
    const app = new Assembly(cmd.app);
    const ctx = new AssemblyContext((name) => cmd.libraries[name]);
    ctx.add(app);
    this.host = new MemoryHost(cmd.stdin);
    const it = new Interpreter(new TypeSystem(ctx), this.host);
    it.heap.gcEvery = cmd.gcEvery ?? 0;
    this.engine = new Engine(it, { interval: cmd.interval });
    this.sent = [0, 0, 0];
    this.engine.start(app, cmd.args ?? []);
    this.report(cmd.id, 'limit');
  }

  private async run(id: number, limit: number): Promise<void> {
    const engine = this.need();
    this.running = true;
    this.pauseRequested = false;
    let reason: StopReason | 'error' = 'limit';
    let error: string | undefined;
    try {
      while (limit > 0 && !engine.finished) {
        const before = engine.steps;
        engine.run(Math.min(limit, SLICE));
        limit -= engine.steps - before;
        if (limit <= 0 || engine.finished) break;
        await yieldToMessages();
        if (this.pauseRequested) {
          reason = 'paused';
          break;
        }
      }
      if (reason !== 'paused') reason = engine.finished ? 'exited' : 'limit';
    } catch (e) {
      reason = 'error';
      error = e instanceof Error ? e.message : String(e);
    } finally {
      this.running = false;
    }
    this.report(id, reason, error);
  }

  private report(id: number, reason: StopReason | 'error', error?: string): void {
    const engine = this.need();
    this.post({
      type: 'stopped',
      id,
      reason,
      steps: engine.steps,
      status: engine.it.status,
      exitCode: engine.it.exitCode,
      output: this.newOutput(),
      error,
    });
  }

  private newOutput(): OutputChunks {
    const out = this.host!.out;
    const reset = out.some((o, fd) => o.length < this.sent[fd]);
    if (reset) this.sent = [0, 0, 0];
    const chunks: OutputChunks['chunks'] = [];
    for (const fd of [1, 2] as const) {
      for (const bytes of out[fd].slice(this.sent[fd])) chunks.push({ fd, bytes });
      this.sent[fd] = out[fd].length;
    }
    return { reset, chunks };
  }
}
