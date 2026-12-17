import type { Heap, Root } from '../mem/index.ts';

/**
 * A piece of the state of a run that lives in TypeScript, outside the memory, and belongs to one `Interpreter`: a table
 * of addresses that a native call made, a cache of what the program did. Declaring it here, and not in a `WeakMap` of
 * the module, is what lets the interpreter copy it (checkpoints) and show its references to the collector.
 */
export interface StateDef<T> {
  name: string;
  init(): T;
  /** A copy that does not share what a later change of the state would touch. */
  clone(v: T): T;
  /** The references that the state holds, which a collector may move. */
  roots?(v: T, visit: (root: Root) => void, heap: Heap): void;
}

export const defineState = <T>(def: StateDef<T>): StateDef<T> => def;

/** A root for the value `get` reads and `set` replaces. */
export const cell = (
  get: () => number,
  set: (v: number) => void,
  visit: (root: Root) => void,
  interior = false,
): void => visit({ get, set, interior });

/** The roots of a map whose values are references. */
export const mapRoots = <K>(m: Map<K, number>, visit: (root: Root) => void): void => {
  for (const [k, v] of m)
    cell(
      () => v,
      (to) => m.set(k, to),
      visit,
    );
};
