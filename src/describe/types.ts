import type { TapEvent } from '../exec/index.ts';
import type { ValueView } from '../engine/view.ts';
import type { OpText } from './texts.ts';

/**
 * A place where a value lives or goes. Places of the frame on screen need no `frame`; one in a frame below (a reference
 * that a caller passed down) names it by its depth, from 0 for the first frame.
 */
export type Place =
  | { k: 'stack'; i: number; path?: string[]; frame?: number } // a value on the evaluation stack (a path: a field in a struct)
  | { k: 'arg' | 'local'; n: number; path?: string[]; frame?: number } // path: a field inside a struct
  | { k: 'field'; obj: number; field: string; path?: string[] } // obj: the tag of the object
  | { k: 'elem'; obj: number; index: number; path?: string[] }
  | { k: 'static'; type: string; field: string }
  | { k: 'imm' } // the operand in the IL pane
  | { k: 'op'; slot: string } // the formula area
  | { k: 'call' } // the call box (step over)
  | { k: 'raw'; addr: number }; // memory we cannot name (pointers, localloc)

/** What the first and second pass of a throw did, as the taps of the interpreter reported it. */
export type ThrowEvent = Exclude<TapEvent, { t: 'cctor' }>;

export type Effect =
  /** A value goes from one place to another; `copy` says that the source keeps it. */
  | { t: 'move'; from: Place; to: Place; val: ValueView; copy: boolean }
  /** What the operation computes, as text with the operands named `a`, `b`, `r`... */
  | { t: 'formula'; template: string }
  /** A value appears at a place (the result of an operation). */
  | { t: 'produce'; val: ValueView; at?: Place }
  /** A card appears for the object with this tag. */
  | { t: 'alloc'; obj: number }
  | {
      t: 'check';
      what: 'type' | 'bounds' | 'overflow' | 'null' | 'divide' | 'finite';
      ok: boolean;
      detail: string;
    }
  /** An arrow from a reference to its target. */
  | { t: 'ref'; from: Place; to: Place }
  /** The value at `at` is set to zero. */
  | { t: 'zero'; at: Place }
  /** A block of bytes is copied. */
  | { t: 'copy'; from: Place; to: Place; size: number }
  /** Control goes to the IL offset `to`; `final` is where the jump ends up when a `finally` block comes first. */
  | { t: 'branch'; taken: boolean; to: number; final?: number }
  /** Step into a callee, or return to the caller. */
  | { t: 'enter' | 'leave'; method: string }
  /** The exception with this tag (-1 when it was thrown before this step) goes through the passes. */
  | { t: 'throw'; exc: number; type: string; events: ThrowEvent[] };

/** What one step (one instruction, or an instruction stepped over) did, for the stage to animate. */
export interface Trace {
  /** The canonical opcode that ran (`Op`), or -1 for a step with no instruction of IL (a native frame). */
  op: number;
  name: string;
  /** The method it ran in (as in `FrameView.method`), its instruction index and IL offset. */
  method: number;
  pc: number;
  il: number;
  kind: 'step' | 'enter' | 'leave' | 'over' | 'throw' | 'cctor' | 'native';
  /** Effects in order; those of a phase play together. */
  phases: Effect[][];
  /** How many engine steps it took (more than one when the instruction was stepped over). */
  steps: number;
  text: OpText;
  /** The stack accounting of a step that stays in its frame: it removed `pops` values from the top and added `pushes`. */
  stack: { pops: number; pushes: number } | null;
  /** The tags of the objects the instruction allocated. */
  allocated: number[];
}
