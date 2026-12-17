/**
 * The address space of the interpreter: one growable `ArrayBuffer`. An address is an offset into it.
 *
 * ```
 * 0x0000_0000  never valid (null and the first pages)
 * 0x0001_0000  permanent: statics, never moved
 * 0x0180_0000  type tables: the `MethodTable` of each type, see `TypeTable`
 * 0x0200_0000  stack: frames, arguments, locals and evaluation stack slots
 * 0x0400_0000  heap: objects, allocated upwards
 * ```
 */
export const FIRST_VALID = 0x10000;
export const PERM_START = 0x10000;
/** The type tables: one `MethodTable` for each loaded type that an object or a type object refers to. */
export const MT_START = 0x0180_0000;
export const MT_END = 0x0200_0000;
export const STACK_START = 0x0200_0000;
export const HEAP_START = 0x0400_0000;
/** The largest the memory may grow to; type pointers start above it. */
export const MAX_MEMORY = 0x4000_0000;

export class MemoryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MemoryError';
  }
}

export class Memory {
  private buf: ArrayBuffer;
  u8: Uint8Array;
  dv: DataView;

  constructor(initialBytes = HEAP_START + (1 << 20)) {
    this.buf = new ArrayBuffer(initialBytes, { maxByteLength: MAX_MEMORY });
    this.u8 = new Uint8Array(this.buf);
    this.dv = new DataView(this.buf);
  }

  get byteLength(): number {
    return this.buf.byteLength;
  }

  /** Makes sure that addresses below `end` can be used. New bytes are zero. */
  ensure(end: number): void {
    if (end <= this.buf.byteLength) return;
    if (end > MAX_MEMORY) throw new MemoryError('Out of memory.');
    const grown = Math.min(MAX_MEMORY, Math.max(end, this.buf.byteLength * 2));
    this.buf.resize(grown);
  }

  /** Throws when `[addr, addr + size)` is not inside the memory or touches the first pages. */
  check(addr: number, size: number): void {
    if (addr < FIRST_VALID || addr + size > this.buf.byteLength) {
      throw new MemoryError(`Invalid address 0x${addr.toString(16)}.`);
    }
  }

  readU8(a: number): number {
    return this.u8[a];
  }
  readI8(a: number): number {
    return this.dv.getInt8(a);
  }
  readU16(a: number): number {
    return this.dv.getUint16(a, true);
  }
  readI16(a: number): number {
    return this.dv.getInt16(a, true);
  }
  readI32(a: number): number {
    return this.dv.getInt32(a, true);
  }
  readU32(a: number): number {
    return this.dv.getUint32(a, true);
  }
  readI64(a: number): bigint {
    return this.dv.getBigInt64(a, true);
  }
  readU64(a: number): bigint {
    return this.dv.getBigUint64(a, true);
  }
  readF32(a: number): number {
    return this.dv.getFloat32(a, true);
  }
  readF64(a: number): number {
    return this.dv.getFloat64(a, true);
  }
  writeU8(a: number, v: number): void {
    this.u8[a] = v;
  }
  writeI16(a: number, v: number): void {
    this.dv.setInt16(a, v, true);
  }
  writeU16(a: number, v: number): void {
    this.dv.setUint16(a, v, true);
  }
  writeI32(a: number, v: number): void {
    this.dv.setInt32(a, v, true);
  }
  writeU32(a: number, v: number): void {
    this.dv.setUint32(a, v, true);
  }
  writeI64(a: number, v: bigint): void {
    this.dv.setBigInt64(a, v, true);
  }
  writeF32(a: number, v: number): void {
    this.dv.setFloat32(a, v, true);
  }
  writeF64(a: number, v: number): void {
    this.dv.setFloat64(a, v, true);
  }

  /** A reference or native integer: 8 bytes, but every address fits in 32 bits. */
  readRef(a: number): number {
    return this.dv.getUint32(a, true);
  }
  /** Raw store of a reference. Only the heap's `writeRef` should call this for a reference field. */
  writeRefRaw(a: number, v: number): void {
    this.dv.setUint32(a, v, true);
    this.dv.setUint32(a + 4, 0, true);
  }

  copy(dst: number, src: number, size: number): void {
    this.u8.copyWithin(dst, src, src + size);
  }
  fill(dst: number, size: number, value = 0): void {
    this.u8.fill(value, dst, dst + size);
  }
}
