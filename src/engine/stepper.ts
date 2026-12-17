import type { Interpreter } from '../exec/index.ts';
import type { Engine, StopReason } from './engine.ts';

/** A condition on the interpreter, checked after each instruction. */
export type Until = (it: Interpreter) => boolean;

/**
 * The stepping commands of the page, on top of an `Engine`. A step is one instruction, in the program or in a library.
 * Step into and step back into move by one. Step over and step out run until the frame depth is back at where it was
 * (or, for out, below it). Back is the reverse of step over: it goes to the last earlier step whose depth is at most
 * the current one, and depends only on the step, so it works the same after a link has opened the example at a step.
 */
export class Stepper {
  readonly engine: Engine;

  constructor(engine: Engine) {
    this.engine = engine;
  }

  private get depth(): number {
    return this.engine.it.frames.length;
  }

  /** Runs one instruction. A `call` into IL enters the callee. */
  stepInto(): StopReason {
    return this.engine.step(1);
  }

  /** Runs one instruction, and the callee if it is a call, until the depth is back to what it was or less. */
  overUntil(): Until {
    const depth = this.depth;
    return (it) => it.frames.length <= depth;
  }

  /** Runs until the current frame has returned or been unwound. */
  outUntil(): Until {
    const depth = this.depth;
    return (it) => it.frames.length < depth;
  }

  /** Runs one instruction and goes on until `until`; `slice` instructions at a time, `paused` between slices. */
  runUntil(until: Until, paused?: () => boolean, slice?: number): StopReason {
    return this.engine.run(Infinity, paused, slice, until);
  }

  stepOver(paused?: () => boolean, slice?: number): StopReason {
    return this.runUntil(this.overUntil(), paused, slice);
  }

  stepOut(paused?: () => boolean, slice?: number): StopReason {
    return this.runUntil(this.outUntil(), paused, slice);
  }

  /** Exactly one instruction back. */
  stepBackInto(): StopReason {
    return this.engine.seek(Math.max(0, this.engine.steps - 1));
  }

  /**
   * The step to which Back goes: the last step before the present one whose frame depth was at most the present
   * depth. It looks from the checkpoint before the present step, forward to it, and, when that found nothing, from the
   * checkpoint before that one. Leaves the run at the present step.
   */
  backTarget(): number {
    const e = this.engine;
    const now = e.steps;
    if (now === 0) return 0;
    const depth = Math.max(1, this.depth); // the end of the program counts as the depth of `Main`
    const marks = e.checkpointSteps;
    let upTo = now; // exclusive
    for (let k = marks.length - 1; k >= 0; k--) {
      if (marks[k] >= upTo) continue;
      let found = -1;
      e.seek(marks[k]);
      for (let s = marks[k]; s < upTo; s++) {
        if (e.it.frames.length <= depth) found = s;
        if (s + 1 < upTo) e.it.step();
      }
      if (found >= 0) return found;
      upTo = marks[k];
    }
    return 0;
  }

  back(): StopReason {
    const now = this.engine.steps;
    const target = this.backTarget();
    return this.engine.seek(now === 0 ? 0 : target);
  }
}
