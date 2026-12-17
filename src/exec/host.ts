/** What the program can see of the machine it runs on: its console and its clock. */
export interface Host {
  /** Receives the bytes the program writes to standard output (1) or standard error (2). */
  write(fd: number, bytes: Uint8Array): void;
  /** Returns up to `max` bytes of standard input, or an empty array at the end. */
  read(max: number): Uint8Array;
  /** The time in nanoseconds since 1970-01-01 UTC. Every call may return a later time; none returns an earlier one. */
  clock(): bigint;
}

/** 2026-01-01T00:00:00Z, the time at which a `MemoryHost` starts by default. */
export const DEFAULT_START_NS = 1_767_225_600_000_000_000n;

/** The clock of the machine the interpreter runs on. */
export const systemClock = (): bigint => BigInt(Date.now()) * 1_000_000n;

/** A host that collects output in memory and reads from a fixed input. */
export class MemoryHost implements Host {
  readonly out: Uint8Array[][] = [[], [], []];
  private input: Uint8Array;
  private pos = 0;
  private now: bigint;
  private readonly step: bigint;
  /**
   * The clock starts at `start` and moves on by `stepNs` at each reading, so a run is always the same and a program
   * that waits for the time to pass still ends.
   */
  constructor(input: Uint8Array = new Uint8Array(0), start = DEFAULT_START_NS, stepNs = 1_000_000n) {
    this.input = input;
    this.now = start;
    this.step = stepNs;
  }
  clock(): bigint {
    const t = this.now;
    this.now += this.step;
    return t;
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
