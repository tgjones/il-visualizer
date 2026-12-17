/** What the program can see of the machine it runs on: its console and, later, its clock. */
export interface Host {
  /** Receives the bytes the program writes to standard output (1) or standard error (2). */
  write(fd: number, bytes: Uint8Array): void;
  /** Returns up to `max` bytes of standard input, or an empty array at the end. */
  read(max: number): Uint8Array;
}

/** A host that collects output in memory and reads from a fixed input. */
export class MemoryHost implements Host {
  readonly out: Uint8Array[][] = [[], [], []];
  private input: Uint8Array;
  private pos = 0;
  constructor(input: Uint8Array = new Uint8Array(0)) {
    this.input = input;
  }
  write(fd: number, bytes: Uint8Array): void {
    this.out[fd]?.push(bytes.slice());
  }
  read(max: number): Uint8Array {
    const r = this.input.subarray(this.pos, this.pos + max);
    this.pos += r.length;
    return r;
  }
  text(fd: number): string {
    return Buffer.concat(this.out[fd]).toString('utf8');
  }
}
