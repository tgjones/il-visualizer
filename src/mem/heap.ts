import type { LoadedType, TypeSystem } from '../types/index.ts';
import { HandleTable } from './handles.ts';
import { HEAP_START, Memory, MemoryError, MT_START, PERM_START } from './memory.ts';
import { TypeTable } from './typetable.ts';

const OBJECT_HEADER = 8;
/** Offset of the length of a string or an array, from the object address. */
export const LENGTH_OFFSET = 8;
export const STRING_CHARS_OFFSET = 12;
export const ARRAY_DATA_OFFSET = 16;

const align8 = (n: number): number => (n + 7) & ~7;

/** Something that holds a reference which the collector may have to read and replace. */
export interface Root {
  get(): number;
  set(addr: number): void;
  /** The reference may point into the middle of an object (a `ref`). */
  interior: boolean;
}

/**
 * The managed heap and the other storage of the interpreter that holds references: statics, strings, handles.
 * Objects are laid out as in CoreCLR, with the object address at the type pointer and the header word before it.
 * Allocation is a bump pointer; nothing is freed until a collector exists.
 */
export class Heap {
  readonly mem: Memory;
  readonly types: TypeSystem;
  readonly handles = new HandleTable();
  /** The type pointers: the `MethodTable` of each type. */
  readonly typeTable: TypeTable;
  /** Called for every store of a reference into memory; a collector uses it as a write barrier. */
  onWriteRef: ((addr: number, value: number) => void) | null = null;
  /** Called to visit the references that live outside the heap: the interpreter adds its frames here. */
  readonly rootProviders = new Set<(visit: (root: Root) => void) => void>();
  /** Bytes allocated since the start. A collector triggers on this, never on time. */
  bytesAllocated = 0;

  private top = HEAP_START;
  private permTop = PERM_START;
  private starts = new Uint32Array(1024);
  private count = 0;
  private readonly staticBlocks = new Map<number, { type: LoadedType; addr: number }>();
  private readonly interned = new Map<string, number>();

  constructor(mem: Memory, types: TypeSystem) {
    this.mem = mem;
    this.types = types;
    this.typeTable = new TypeTable(mem, types);
  }

  // ---- Allocation ---------------------------------------------------------------------------------------------

  /** Allocates `size` zeroed bytes in the heap (header included) and registers the object. Returns its address. */
  private allocate(type: LoadedType, size: number): number {
    size = align8(size);
    const block = this.top;
    this.mem.ensure(block + size);
    this.mem.fill(block, size);
    this.top = block + size;
    this.bytesAllocated += size;
    const addr = block + OBJECT_HEADER;
    this.mem.writeRefRaw(addr, this.typeTable.pointer(type));
    if (this.count === this.starts.length) {
      const bigger = new Uint32Array(this.starts.length * 2);
      bigger.set(this.starts);
      this.starts = bigger;
    }
    this.starts[this.count++] = addr;
    return addr;
  }

  /** An instance of a class, with all fields zero. */
  allocObject(type: LoadedType): number {
    if (type.kind !== 'class' || type.isAbstract || type.isInterface) {
      throw new MemoryError(`Cannot create an instance of ${type.name}.`);
    }
    return this.allocate(type, type.instanceSize);
  }

  /** A boxed value of a struct type, with the value zero. The value starts at offset 8. */
  allocBox(type: LoadedType): number {
    return this.allocate(type, Math.max(24, 16 + type.size));
  }

  /** A one-dimensional array with zero-based index. */
  allocArray(arrayType: LoadedType, length: number): number {
    if (arrayType.kind !== 'szarray') throw new MemoryError(`${arrayType.name} is not a vector type.`);
    if (!Number.isInteger(length) || length < 0) throw new MemoryError('Array length is negative.');
    const bytes = length * arrayType.element!.size;
    if (bytes > 0x4000_0000) throw new MemoryError('Out of memory.');
    const addr = this.allocate(arrayType, OBJECT_HEADER + ARRAY_DATA_OFFSET + bytes);
    this.mem.writeU32(addr + LENGTH_OFFSET, length);
    return addr;
  }

  /** An array of rank 2 or more, with lower bounds of zero. */
  allocMdArray(arrayType: LoadedType, lengths: number[]): number {
    if (arrayType.kind !== 'array' || lengths.length !== arrayType.rank) {
      throw new MemoryError(`${arrayType.name} needs ${arrayType.rank} lengths.`);
    }
    let total = 1;
    for (const l of lengths) {
      if (!Number.isInteger(l) || l < 0) throw new MemoryError('Array length is negative.');
      total *= l;
    }
    const bytes = total * arrayType.element!.size;
    if (bytes > 0x4000_0000) throw new MemoryError('Out of memory.');
    const dataOffset = ARRAY_DATA_OFFSET + 8 * arrayType.rank;
    const addr = this.allocate(arrayType, OBJECT_HEADER + dataOffset + bytes);
    this.mem.writeU32(addr + LENGTH_OFFSET, total);
    lengths.forEach((l, i) => this.mem.writeU32(addr + ARRAY_DATA_OFFSET + 4 * i, l));
    return addr; // lower bounds are zero
  }

  /** A string of `length` UTF-16 units, all zero. */
  allocString(length: number): number {
    const addr = this.allocate(this.types.string, OBJECT_HEADER + STRING_CHARS_OFFSET + 2 * length + 2);
    this.mem.writeU32(addr + LENGTH_OFFSET, length);
    return addr;
  }

  newString(s: string): number {
    const addr = this.allocString(s.length);
    const u16 = new Uint16Array(this.mem.u8.buffer, addr + STRING_CHARS_OFFSET, s.length);
    for (let i = 0; i < s.length; i++) u16[i] = s.charCodeAt(i);
    return addr;
  }

  /** The one string object for a literal. Interned strings are roots. */
  intern(s: string): number {
    let a = this.interned.get(s);
    if (a === undefined) this.interned.set(s, (a = this.newString(s)));
    return a;
  }

  // ---- Reading objects ----------------------------------------------------------------------------------------

  typeOf(addr: number): LoadedType {
    return this.typeTable.type(this.mem.readU32(addr));
  }

  stringLength(addr: number): number {
    return this.mem.readU32(addr + LENGTH_OFFSET);
  }

  readString(addr: number): string {
    const n = this.stringLength(addr);
    const u16 = new Uint16Array(this.mem.u8.buffer, addr + STRING_CHARS_OFFSET, n);
    let s = '';
    for (let i = 0; i < n; i += 4096) s += String.fromCharCode(...u16.subarray(i, Math.min(n, i + 4096)));
    return s;
  }

  arrayLength(addr: number): number {
    return this.mem.readU32(addr + LENGTH_OFFSET);
  }

  /** The address of the first element. */
  arrayData(addr: number): number {
    const t = this.typeOf(addr);
    return addr + ARRAY_DATA_OFFSET + (t.kind === 'array' ? 8 * t.rank : 0);
  }

  elementAddress(addr: number, index: number): number {
    return this.arrayData(addr) + index * this.typeOf(addr).element!.size;
  }

  /** The size in bytes of an object, header included. */
  objectSize(addr: number): number {
    const t = this.typeOf(addr);
    switch (t.kind) {
      case 'szarray':
      case 'array':
        return align8(
          OBJECT_HEADER + (this.arrayData(addr) - addr) + this.arrayLength(addr) * t.element!.size,
        );
      case 'struct':
        return align8(Math.max(24, 16 + t.size));
      default:
        return t === this.types.string
          ? align8(OBJECT_HEADER + STRING_CHARS_OFFSET + 2 * this.stringLength(addr) + 2)
          : t.instanceSize;
    }
  }

  /** The object that contains an address (an interior pointer), or 0 when it is not inside the heap. */
  objectContaining(addr: number): number {
    if (addr < HEAP_START || addr >= this.top) return 0;
    let lo = 0;
    let hi = this.count - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.starts[mid] <= addr) lo = mid;
      else hi = mid - 1;
    }
    const start = this.starts[lo];
    return addr >= start - OBJECT_HEADER && addr < start - OBJECT_HEADER + this.objectSize(start) ? start : 0;
  }

  /** Calls `visit` with the address of every object, in address order. */
  forEachObject(visit: (addr: number) => void): void {
    for (let i = 0; i < this.count; i++) visit(this.starts[i]);
  }

  get objectCount(): number {
    return this.count;
  }

  /** `size` zeroed bytes in the permanent region, which is never moved or freed. */
  allocPermanent(size: number): number {
    const addr = this.permTop;
    size = align8(Math.max(8, size));
    if (addr + size > MT_START) throw new MemoryError('Out of permanent memory.');
    this.mem.ensure(addr + size);
    this.permTop = addr + size;
    return addr;
  }

  // ---- Statics ------------------------------------------------------------------------------------------------

  /** The address of the block that holds the static fields of a type, created on first use. */
  staticsOf(type: LoadedType): number {
    const known = this.staticBlocks.get(type.id);
    if (known) return known.addr;
    const fields = type.staticFields; // computes the size
    const size = Math.max(8, type.staticSize);
    const addr = this.permTop;
    if (addr + size > MT_START) throw new MemoryError('Out of memory for static fields.');
    this.mem.ensure(addr + size);
    this.permTop = addr + size;
    this.staticBlocks.set(type.id, { type, addr });
    for (const f of fields) {
      if (f.rva === 0) continue;
      const image = type.asm!.image;
      const from = image.rvaToOffset(f.rva);
      this.mem.u8.set(image.bytes.subarray(from, from + f.shape.size), addr + f.offset);
    }
    return addr;
  }

  // ---- Stores of references -----------------------------------------------------------------------------------

  readRef(addr: number): number {
    return this.mem.readRef(addr);
  }

  /** The only way to store a reference into memory. */
  writeRef(addr: number, value: number): void {
    this.mem.writeRefRaw(addr, value);
    this.onWriteRef?.(addr, value);
  }

  /** Copies a value of a struct type, storing each reference through `writeRef`. */
  copyValue(dst: number, src: number, type: LoadedType): void {
    this.mem.copy(dst, src, type.size);
    for (const off of type.gc.refOffsets) this.writeRef(dst + off, this.mem.readRef(src + off));
  }

  /** Copies the fields of a class instance to another instance of the same type (`MemberwiseClone`). */
  copyObjectFields(dst: number, src: number, type: LoadedType): void {
    // The object spans `instanceSize` bytes from its header word; the fields follow the type pointer.
    this.mem.copy(dst + 8, src + 8, type.instanceSize - 16);
    for (const off of type.gc.refOffsets) this.writeRef(dst + off, this.mem.readRef(src + off));
  }

  /** Copies `count` array elements; the ranges may overlap. */
  copyElements(dst: number, src: number, count: number, elem: LoadedType): void {
    const bytes = count * elem.size;
    this.mem.copy(dst, src, bytes);
    const refs = elem.isReference ? [0] : elem.kind === 'struct' ? elem.gc.refOffsets : [];
    if (refs.length === 0) return;
    for (let i = 0; i < count; i++) {
      const at = i * elem.size;
      for (const off of refs) this.writeRef(dst + at + off, this.mem.readRef(dst + at + off));
    }
  }

  // ---- Roots --------------------------------------------------------------------------------------------------

  /** Visits every reference that is not inside a heap object: statics, interned strings, handles and frames. */
  forEachRoot(visit: (root: Root) => void): void {
    const slot = (addr: number, interior: boolean): Root => ({
      get: () => this.mem.readRef(addr),
      set: (v) => this.writeRef(addr, v),
      interior,
    });
    for (const { type, addr } of this.staticBlocks.values()) {
      for (const off of type.staticGc.refOffsets) visit(slot(addr + off, false));
      for (const off of type.staticGc.interiorOffsets) visit(slot(addr + off, true));
    }
    for (const [s, a] of this.interned) {
      visit({ get: () => a, set: (v) => this.interned.set(s, v), interior: false });
    }
    this.handles.forEach((a, update) => visit({ get: () => a, set: update, interior: false }));
    for (const p of this.rootProviders) p(visit);
  }
}
