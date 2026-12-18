import { Assembly, AssemblyContext } from '../pe/index.ts';
import { TypeSystem } from '../types/index.ts';
import { Interpreter, MemoryHost } from '../exec/index.ts';
import { Engine, type StopReason } from './engine.ts';
import { Stepper, type Until } from './stepper.ts';
import type { ValueView } from './view.ts';
import { Viewer, type ListingView, type ObjectView } from './view.ts';
import type { Command, Event, OutputChunks } from './protocol.ts';
import { Describer, type Place, type Trace } from '../describe/index.ts';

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
  private stepper: Stepper | null = null;
  private viewer: Viewer | null = null;
  private describer: Describer | null = null;
  /** The methods whose IL the page has been sent. */
  private listed = new Set<number>();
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
        case 'step': {
          const engine = this.need();
          if ((cmd.count ?? 1) !== 1) return this.report(cmd.id, engine.step(cmd.count));
          const watch = this.describer!.begin();
          let reason: StopReason;
          try {
            reason = engine.step(1);
          } catch (e) {
            watch.cancel();
            throw e;
          }
          return this.report(cmd.id, reason, undefined, watch.end());
        }
        case 'stepOver':
          return await this.run(cmd.id, Infinity, this.stepping().overUntil(), true);
        case 'stepOut':
          return await this.run(cmd.id, Infinity, this.stepping().outUntil());
        case 'back':
          return this.report(cmd.id, this.stepping().back());
        case 'stepBack':
          return this.report(cmd.id, this.stepping().stepBackInto());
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

  private stepping(): Stepper {
    this.need();
    return this.stepper!;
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
    this.stepper = new Stepper(this.engine);
    this.viewer = new Viewer(it);
    this.describer = new Describer(it, this.viewer);
    this.listed.clear();
    this.sent = [0, 0, 0];
    this.engine.start(app, cmd.args ?? []);
    this.report(cmd.id, 'limit');
  }

  private async run(id: number, limit: number, until?: Until, describe = false): Promise<void> {
    const engine = this.need();
    const watch = describe ? this.describer!.begin() : null;
    this.running = true;
    this.pauseRequested = false;
    let reason: StopReason | 'error' = 'limit';
    let error: string | undefined;
    try {
      while (limit > 0 && !engine.finished) {
        const before = engine.steps;
        engine.run(Math.min(limit, SLICE), undefined, SLICE, until);
        limit -= engine.steps - before;
        if (limit <= 0 || engine.finished || until?.(engine.it)) break;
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
    // A step over that was paused or failed is not one step that the stage can show.
    let trace: Trace | null = null;
    if (watch) {
      if (reason === 'paused' || reason === 'error') watch.cancel();
      else trace = watch.end();
    }
    this.report(id, reason, error, trace);
  }

  private report(id: number, reason: StopReason | 'error', error?: string, trace: Trace | null = null): void {
    const engine = this.need();
    this.post({
      type: 'stopped',
      id,
      reason,
      steps: engine.steps,
      status: engine.it.status,
      exitCode: engine.it.exitCode,
      output: this.newOutput(),
      frame: this.viewer!.frame(),
      trace,
      objects: trace ? this.cards(trace) : [],
      listings: this.newListings(),
      error,
    });
  }

  private cards(trace: Trace): ObjectView[] {
    const tags = touchedTags(trace);
    return [...tags].flatMap((t) => this.viewer!.object(t) ?? []);
  }

  private newListings(): Record<number, ListingView[]> {
    const f = this.engine!.it.status === 'running' ? this.engine!.it.frame : null;
    if (!f || this.listed.has(f.method.id)) return {};
    this.listed.add(f.method.id);
    return { [f.method.id]: this.viewer!.listing(f) };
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

/** The tags of the objects that a trace names: allocated, read or written, pointed to or thrown. */
export function touchedTags(trace: Trace): Set<number> {
  const tags = new Set<number>(trace.allocated);
  const place = (p: Place): void => {
    if (p.k === 'field' || p.k === 'elem') tags.add(p.obj);
  };
  const val = (v: ValueView): void => {
    if (v.tag) tags.add(v.tag);
  };
  for (const e of trace.phases.flat()) {
    switch (e.t) {
      case 'move':
        place(e.from);
        place(e.to);
        val(e.val);
        break;
      case 'produce':
        val(e.val);
        if (e.at) place(e.at);
        break;
      case 'alloc':
        tags.add(e.obj);
        break;
      case 'ref':
      case 'copy':
        place(e.from);
        place(e.to);
        break;
      case 'zero':
        place(e.at);
        break;
      case 'throw':
        tags.add(e.exc);
        break;
    }
  }
  tags.delete(0);
  tags.delete(-1);
  return tags;
}
