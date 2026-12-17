import type { LoadedType, TypeSystem } from '../types/index.ts';
import { MemoryError, MT_END, MT_START, type Memory } from './memory.ts';

/** The bytes of one entry: the `MethodTable` (64 bytes) and its `MethodTableAuxiliaryData` (24 bytes). */
const ENTRY = 128;
const AUX = 64;

// The bits of `MethodTable.Flags` that the libraries read (see MethodTable.CoreCLR.cs).
const CATEGORY_CLASS = 0;
const CATEGORY_VALUETYPE = 0x00040000;
const CATEGORY_NULLABLE = 0x00050000;
const CATEGORY_PRIMITIVE = 0x00060000;
const CATEGORY_TRUE_PRIMITIVE = 0x00070000;
const CATEGORY_ARRAY = 0x00080000;
const CATEGORY_INTERFACE = 0x000c0000;
const FLAG_SZARRAY = 0x00020000;
const FLAG_GENERIC_INST = 0x10;
const FLAG_GENERIC_TYPE_DEF = 0x30;
const FLAG_CONTAINS_GC_POINTERS = 0x01000000;
const FLAG_HAS_COMPONENT_SIZE = 0x80000000;

export interface TypeTableState {
  byAddr: (LoadedType | undefined)[];
  addrs: Map<number, number>;
  next: number;
}

/**
 * The type pointer of an object is the address of a `MethodTable` in the memory, laid out as the real one is, with the
 * fields that library code reads: the flags, the sizes, the parent and the element type. The real IL of `Array.Copy`
 * and many other methods reads these directly, so they work without being replaced. Nothing else of the runtime's
 * type system is here: types are `LoadedType` objects, found again from the address.
 */
export class TypeTable {
  private readonly mem: Memory;
  private readonly ts: TypeSystem;
  private readonly byAddr: (LoadedType | undefined)[] = [];
  private readonly addrs = new Map<number, number>();
  private offsets: Record<string, number> | null = null;
  private next = MT_START;

  constructor(mem: Memory, ts: TypeSystem) {
    this.mem = mem;
    this.ts = ts;
  }

  /** The end of the tables written so far. */
  get end(): number {
    return this.next;
  }

  snapshot(): TypeTableState {
    return { byAddr: [...this.byAddr], addrs: new Map(this.addrs), next: this.next };
  }

  restore(s: TypeTableState): void {
    this.byAddr.length = 0;
    this.byAddr.push(...s.byAddr);
    this.addrs.clear();
    for (const [k, v] of s.addrs) this.addrs.set(k, v);
    this.next = s.next;
  }

  /** The type pointer of a type, with its table written on first use. */
  pointer(t: LoadedType): number {
    let a = this.addrs.get(t.id);
    if (a === undefined) {
      a = this.next;
      if (a + ENTRY > MT_END) throw new MemoryError('Out of memory for type tables.');
      this.next += ENTRY;
      this.mem.ensure(this.next);
      this.addrs.set(t.id, a);
      this.byAddr[(a - MT_START) / ENTRY] = t;
      this.write(a, t);
    }
    return a;
  }

  /** The type that a type pointer stands for. */
  type(ptr: number): LoadedType {
    const t = this.byAddr[(ptr - MT_START) / ENTRY];
    if (!t || (ptr - MT_START) % ENTRY !== 0)
      throw new MemoryError(`0x${ptr.toString(16)} is not a type pointer.`);
    return t;
  }

  private field(name: string): number {
    if (!this.offsets) {
      const mt = this.ts.core('System.Runtime.CompilerServices', 'MethodTable');
      this.offsets = {};
      for (const f of mt.instanceFields) this.offsets[f.name] = f.offset;
    }
    return this.offsets[name];
  }

  private write(a: number, t: LoadedType): void {
    const mem = this.mem;
    const isArray = t.kind === 'szarray' || t.kind === 'array';
    const isString = t === this.ts.string;
    let flags: number;
    let baseSize: number;
    let component = 0;
    switch (t.kind) {
      case 'szarray':
        flags = CATEGORY_ARRAY | FLAG_SZARRAY;
        baseSize = 24;
        component = t.element!.size;
        break;
      case 'array':
        flags = CATEGORY_ARRAY;
        baseSize = 24 + 8 * t.rank;
        component = t.element!.size;
        break;
      case 'struct':
        flags = t.isPrimitive
          ? CATEGORY_TRUE_PRIMITIVE
          : t.isEnum
            ? CATEGORY_PRIMITIVE
            : t.name.startsWith('System.Nullable`1')
              ? CATEGORY_NULLABLE
              : CATEGORY_VALUETYPE;
        baseSize = 16 + t.size;
        if (t.hasRefs) flags |= FLAG_CONTAINS_GC_POINTERS;
        break;
      default:
        flags = t.isInterface ? CATEGORY_INTERFACE : CATEGORY_CLASS;
        baseSize = t.isInterface ? 0 : t.instanceSize;
        if (t.kind === 'class' && t.gc.refOffsets.length > 0) flags |= FLAG_CONTAINS_GC_POINTERS;
    }
    if (isString) {
      baseSize = 22;
      component = 2;
    }
    if (isArray && t.element!.isReference) flags |= FLAG_CONTAINS_GC_POINTERS;
    if (isArray && t.element!.kind === 'struct' && t.element!.hasRefs) flags |= FLAG_CONTAINS_GC_POINTERS;
    if (isArray || isString) flags = (flags | FLAG_HAS_COMPONENT_SIZE | component) >>> 0;
    else if (t.isOpenDefinition) flags |= FLAG_GENERIC_TYPE_DEF;
    else if (t.typeArgs.length > 0) flags |= FLAG_GENERIC_INST;
    mem.writeU32(a + this.field('Flags'), flags >>> 0);
    mem.writeU32(a + this.field('BaseSize'), baseSize);
    const parent = t.base && (t.kind === 'class' || t.kind === 'struct') ? this.pointer(t.base) : 0;
    mem.writeRefRaw(a + this.field('ParentMethodTable'), parent);
    mem.writeRefRaw(a + this.field('AuxiliaryData'), a + AUX);
    if (isArray) mem.writeRefRaw(a + this.field('ElementType'), this.pointer(t.element!));
  }
}
