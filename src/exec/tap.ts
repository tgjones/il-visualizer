/**
 * What the interpreter reports from its cold paths, to a sink that only the worker sets and only while it runs a
 * single step for the screen. Throwing, searching for a handler, unwinding and starting a static constructor happen a
 * handful of times in a run, so a check there costs nothing measurable; the main loop has none.
 */
export type TapEvent =
  /** An exception starts: the first pass is about to look for a handler. */
  | { t: 'throw'; exc: number; type: string; rethrow: boolean }
  /** The first pass looked at a region that covers the throw point of a frame (`method`). */
  | {
      t: 'search';
      method: string;
      region: 'catch' | 'filter' | 'finally' | 'fault';
      /** The type a `catch` names, or empty. */
      catchType: string;
      result: 'no match' | 'match' | 'filter';
    }
  /** The result of a filter's code. */
  | { t: 'filter'; method: string; accepted: boolean }
  /** The second pass enters a `finally` or `fault` block of a frame on its way to the handler. */
  | { t: 'unwind'; method: string; region: 'finally' | 'fault' }
  /** The second pass discards the frame of `method`. */
  | { t: 'discard'; method: string }
  /** The second pass reached the handler: control jumps to it, with the exception on the stack. */
  | { t: 'handler'; method: string; region: 'catch' | 'filter' }
  /** Nothing handles the exception. */
  | { t: 'unhandled'; type: string }
  /** The static constructor of a type starts, before the instruction that needed it runs again. */
  | { t: 'cctor'; type: string };

export type TapSink = (e: TapEvent) => void;
