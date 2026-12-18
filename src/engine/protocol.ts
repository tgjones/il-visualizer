import type { RunStatus } from '../exec/index.ts';
import type { StopReason } from './engine.ts';
import type { FrameView, ListingView, ObjectView } from './view.ts';
import type { Trace } from '../describe/index.ts';

/** What the page sends to the worker. Each command has an `id`, which the answer carries back. */
export type Command =
  | {
      id: number;
      type: 'init';
      /** The program: a DLL. */
      app: Uint8Array;
      /** The IL of the libraries it may use, by simple name, as `Assembly` reads it (not compressed). */
      libraries: Record<string, Uint8Array>;
      args?: string[];
      /** What the program reads from standard input. */
      stdin?: Uint8Array;
      /** A checkpoint is taken every this many instructions. */
      interval?: number;
      /** The test collector: collect every this many allocations. */
      gcEvery?: number;
    }
  /** Step into: `count` instructions (one by default). */
  | { id: number; type: 'step'; count?: number }
  /** Runs until the frame depth is back to what it was or less; a call is run to its end. */
  | { id: number; type: 'stepOver' }
  /** Runs until the current frame has returned or been unwound. */
  | { id: number; type: 'stepOut' }
  /** The reverse of step over: the last earlier step at the current frame depth or less. */
  | { id: number; type: 'back' }
  /** Exactly one instruction back. */
  | { id: number; type: 'stepBack' }
  | { id: number; type: 'run'; limit?: number }
  /** Stops a `run` at the end of its slice. It has no answer of its own: the `run` answers with reason `paused`. */
  | { id: number; type: 'pause' }
  | { id: number; type: 'seek'; step: number };

/** The output of the program since the last report, or all of it when `reset` is set (after going back). */
export interface OutputChunks {
  reset: boolean;
  chunks: { fd: 1 | 2; bytes: Uint8Array }[];
}

/** What the worker sends back. */
export type Event =
  /** The command `id` ended: the program is where `steps` says. */
  | {
      type: 'stopped';
      id: number;
      reason: StopReason | 'error';
      steps: number;
      status: RunStatus;
      exitCode: number;
      output: OutputChunks;
      /** The running frame, or null when the program has ended. */
      frame: FrameView | null;
      /** What a single forward step (`step` of one instruction, or `stepOver`) did, for the stage; otherwise null. */
      trace: Trace | null;
      /** The objects that `trace` touched, as they are after the step: the transient cards. */
      objects: ObjectView[];
      /** The IL of the method of `frame`, when it has not been sent before (since `init`). */
      listings: Record<number, ListingView[]>;
      /** Set when the reason is `error`: what stopped the program (an unsupported feature, a failure). */
      error?: string;
    }
  /** The command `id` could not be carried out: it was wrong, or came at the wrong time. */
  | { type: 'rejected'; id: number; message: string };
