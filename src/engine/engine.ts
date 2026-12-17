import type { Assembly } from '../pe/index.ts';
import type { Interpreter, InterpreterState } from '../exec/index.ts';
import { applyPages, PageDiff } from './pages.ts';

/** A state of the run that `seek` can go back to: the registers and tables, and the pages of the memory that changed. */
interface Checkpoint {
  step: number;
  state: InterpreterState;
  /** The pages that differ from the checkpoint before this one. */
  pages: Map<number, Uint8Array>;
}

/** Why a call to `run` or `step` came back. */
export type StopReason = 'limit' | 'exited' | 'paused';

export interface EngineOptions {
  /** A checkpoint is taken every this many instructions. */
  interval?: number;
}

/**
 * Drives an `Interpreter`: runs it, steps it, and moves it to any instruction (`seek`) by going back to the nearest
 * checkpoint and running forward, which gives exactly the state of a straight run because the interpreter is
 * deterministic (a fixed clock and random seeds, no threads, a collector that triggers on allocation counts).
 */
export class Engine {
  readonly it: Interpreter;
  readonly interval: number;
  private readonly diff = new PageDiff();
  private readonly checkpoints: Checkpoint[] = [];

  constructor(it: Interpreter, options: EngineOptions = {}) {
    this.it = it;
    this.interval = options.interval ?? 100_000;
  }

  /** The number of instructions executed so far. */
  get steps(): number {
    return this.it.steps;
  }

  get finished(): boolean {
    return this.it.status === 'exited';
  }

  /** Prepares the program and takes the first checkpoint. */
  start(app: Assembly, args: string[] = []): void {
    this.checkpoints.length = 0;
    this.it.start(app, args);
    this.checkpoint();
  }

  /** The instructions at which a checkpoint exists. */
  get checkpointSteps(): number[] {
    return this.checkpoints.map((c) => c.step);
  }

  private checkpoint(): void {
    this.checkpoints.push({
      step: this.it.steps,
      state: this.it.snapshot(),
      pages: this.diff.diff(this.it.mem, this.it.usedRanges()),
    });
  }

  /** Executes up to `count` instructions (one by default). */
  step(count = 1): StopReason {
    return this.run(count);
  }

  /**
   * Executes up to `limit` instructions, or until the program ends, or `until` (checked after each instruction) is
   * true, or `paused` (checked between slices of `slice` instructions) says to stop. Checkpoints are taken on the way.
   */
  run(
    limit = Infinity,
    paused?: () => boolean,
    slice = this.interval,
    until?: (it: Interpreter) => boolean,
  ): StopReason {
    const last = (): number => this.checkpoints[this.checkpoints.length - 1].step;
    while (limit > 0 && !this.finished) {
      if (paused?.()) return 'paused';
      const boundary = (Math.floor(this.it.steps / this.interval) + 1) * this.interval;
      const n = Math.min(limit, boundary - this.it.steps, slice);
      const before = this.it.steps;
      this.it.run(until, n);
      limit -= this.it.steps - before;
      if (this.it.steps === boundary && boundary > last() && !this.finished) this.checkpoint();
      if (until?.(this.it)) break;
    }
    return this.finished ? 'exited' : 'limit';
  }

  /**
   * Moves the run to the state after `target` instructions (or to its end, when the program ends first). Going back
   * restores the nearest checkpoint before `target` and runs forward from it; going forward goes on from here, unless a
   * checkpoint nearer to `target` exists.
   */
  seek(target: number): StopReason {
    let from = this.checkpoints[0];
    for (const c of this.checkpoints) if (c.step <= target) from = c;
    if (target < this.it.steps || from.step > this.it.steps) this.restore(from);
    return this.run(target - this.it.steps);
  }

  private restore(c: Checkpoint): void {
    const mem = this.it.mem;
    mem.u8.fill(0);
    applyPages(
      mem,
      this.checkpoints.slice(0, this.checkpoints.indexOf(c) + 1).map((x) => x.pages),
    );
    this.it.restore(c.state);
  }
}
