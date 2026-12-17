import type { Memory } from '../mem/index.ts';

/** The unit in which checkpoints copy the memory. */
export const PAGE = 4096;

/**
 * Finds the pages of the memory that changed since the last time it looked, by comparing them with its own copy of the
 * last state it saw. The memory has no write tracking on purpose: every opcode writes straight into it.
 */
export class PageDiff {
  private shadow = new Uint8Array(0);

  /**
   * The pages inside `ranges` that differ from the last call, by page number, copied. Afterwards the copy is the
   * memory as it is now (inside the ranges).
   */
  diff(mem: Memory, ranges: [number, number][]): Map<number, Uint8Array> {
    if (this.shadow.length < mem.byteLength) {
      const bigger = new Uint8Array(mem.byteLength);
      bigger.set(this.shadow);
      this.shadow = bigger;
    }
    const now = new Uint32Array(mem.u8.buffer, 0, mem.byteLength >> 2);
    const old = new Uint32Array(this.shadow.buffer);
    const changed = new Map<number, Uint8Array>();
    const words = PAGE >> 2;
    for (const [start, end] of ranges) {
      for (let page = Math.floor(start / PAGE); page * PAGE < end; page++) {
        const at = page * words;
        let i = 0;
        while (i < words && now[at + i] === old[at + i]) i++;
        if (i === words) continue;
        const copy = mem.u8.slice(page * PAGE, (page + 1) * PAGE);
        this.shadow.set(copy, page * PAGE);
        changed.set(page, copy);
      }
    }
    return changed;
  }
}

/** Puts pages (from `PageDiff.diff`, oldest first) into a memory that is all zero. */
export function applyPages(mem: Memory, pages: Iterable<Map<number, Uint8Array>>): void {
  for (const set of pages) for (const [page, bytes] of set) mem.u8.set(bytes, page * PAGE);
}
