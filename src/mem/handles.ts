/** Handles keep an object alive and findable from TypeScript code while the collector may move it. */
export class HandleTable {
  private slots: number[] = [0];
  private free: number[] = [];

  /** A handle for the object at `addr` (0 for null). Handle 0 is never returned. */
  create(addr: number): number {
    const h = this.free.pop();
    if (h !== undefined) {
      this.slots[h] = addr;
      return h;
    }
    this.slots.push(addr);
    return this.slots.length - 1;
  }
  get(h: number): number {
    return this.slots[h];
  }
  set(h: number, addr: number): void {
    this.slots[h] = addr;
  }
  release(h: number): void {
    this.slots[h] = 0;
    this.free.push(h);
  }
  get count(): number {
    return this.slots.length - 1 - this.free.length;
  }
  /** Calls `visit` for every live handle with the object address and a way to replace it. */
  forEach(visit: (addr: number, update: (to: number) => void) => void): void {
    const freed = new Set(this.free);
    for (let h = 1; h < this.slots.length; h++) {
      if (!freed.has(h)) visit(this.slots[h], (to) => (this.slots[h] = to));
    }
  }

  snapshot(): { slots: number[]; free: number[] } {
    return { slots: [...this.slots], free: [...this.free] };
  }
  restore(s: { slots: number[]; free: number[] }): void {
    this.slots = [...s.slots];
    this.free = [...s.free];
  }
}
