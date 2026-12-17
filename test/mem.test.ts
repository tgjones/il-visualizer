import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext, Table } from '../src/pe/index.ts';
import {
  ARRAY_DATA_OFFSET,
  Heap,
  HEAP_START,
  Memory,
  MemoryError,
  STRING_CHARS_OFFSET,
} from '../src/mem/index.ts';
import { TypeSystem, type LoadedType } from '../src/types/index.ts';
import { packLibrary, readProgramDll } from './helpers.ts';

describe('memory and heap', () => {
  const app = new Assembly(readProgramDll('types', 'Debug'));
  const ctx = new AssemblyContext(packLibrary);
  ctx.add(app);
  const ts = new TypeSystem(ctx);
  const load = (n: string): LoadedType => ts.loadByName(n, [app, ts.corelib]);
  const fresh = (): Heap => new Heap(new Memory(), ts);

  it('rejects address 0 and the first page', () => {
    const mem = new Memory();
    expect(() => mem.check(0, 1)).toThrow(MemoryError);
    expect(() => mem.check(0x8000, 4)).toThrow(MemoryError);
    expect(() => mem.check(0x10000, 4)).not.toThrow();
  });

  it('writes a MethodTable for each type, with the flags and sizes that library code reads', () => {
    const h = fresh();
    const mt = ts.core('System.Runtime.CompilerServices', 'MethodTable');
    const off = (n: string): number => mt.instanceFields.find((f) => f.name === n)!.offset;
    const flags = (t: LoadedType): number => h.mem.readU32(h.typeTable.pointer(t) + off('Flags'));
    const baseSize = (t: LoadedType): number => h.mem.readU32(h.typeTable.pointer(t) + off('BaseSize'));
    const ints = ts.arrayOf(ts.primitive('Int32'), 1, true);
    const strs = ts.arrayOf(ts.string, 1, true);
    expect(h.typeTable.type(h.typeTable.pointer(ints))).toBe(ints);
    // IsArray: category bits 0x80000; HasComponentSize: bit 31 with the element size in the low bits.
    expect(flags(ints) & 0xc0000).toBe(0x80000);
    expect(flags(ints) >>> 31).toBe(1);
    expect(flags(ints) & 0xffff).toBe(4);
    expect(baseSize(ints)).toBe(24); // the size of a one-dimensional array without elements
    expect(flags(strs) & 0x01000000).not.toBe(0); // contains references
    expect(flags(ts.primitive('Int32')) & 0xf0000).toBe(0x70000); // a true primitive
    expect(flags(ts.string) & 0xffff).toBe(2); // the size of a character
    // The parent and the element type are type pointers too.
    const parent = h.mem.readU32(h.typeTable.pointer(ts.string) + off('ParentMethodTable'));
    expect(h.typeTable.type(parent)).toBe(ts.object);
    const elem = h.mem.readU32(h.typeTable.pointer(strs) + off('ElementType'));
    expect(h.typeTable.type(elem)).toBe(ts.string);
    expect(() => h.typeTable.type(0x1234)).toThrow(MemoryError);
  });

  it('allocates objects as CoreCLR does: type pointer at the address, header word before it', () => {
    const h = fresh();
    const mixed = load('Layouts.Mixed');
    const a = h.allocObject(mixed);
    const b = h.allocObject(mixed);
    expect(a).toBeGreaterThanOrEqual(HEAP_START + 8);
    expect(b - a).toBe(mixed.instanceSize);
    expect(h.typeOf(a)).toBe(mixed);
    expect(h.mem.readU32(a - 8)).toBe(0); // header word
    expect(h.objectSize(a)).toBe(mixed.instanceSize);
    // Fields are zero and live at the offsets of the layout.
    const l = mixed.instanceFields.find((f) => f.name === 'L')!;
    h.mem.writeI64(a + l.offset, 0x1122334455667788n);
    expect(h.mem.readI64(a + l.offset)).toBe(0x1122334455667788n);
    expect(h.mem.readI64(b + l.offset)).toBe(0n);
    expect(() => h.allocObject(load('Layouts.Shape'))).toThrow(MemoryError);
    expect(() => h.allocObject(load('Layouts.IA'))).toThrow(MemoryError);
  });

  it('keeps strings with the length at 8 and characters at 12', () => {
    const h = fresh();
    const s = h.newString('héllo');
    expect(h.typeOf(s)).toBe(ts.string);
    expect(h.mem.readU32(s + 8)).toBe(5);
    expect(h.mem.readU16(s + STRING_CHARS_OFFSET)).toBe('h'.charCodeAt(0));
    expect(h.mem.readU16(s + STRING_CHARS_OFFSET + 2 * 5)).toBe(0); // terminator
    expect(h.readString(s)).toBe('héllo');
    expect(h.objectSize(s)).toBe(32);
    expect(h.objectSize(h.allocString(0))).toBe(24);
    // The string type has the same fields: _stringLength at 8 and _firstChar at 12.
    expect(ts.string.instanceFields.map((f) => [f.name, f.offset])).toEqual([
      ['_stringLength', 8],
      ['_firstChar', 12],
    ]);
    expect(h.intern('x')).toBe(h.intern('x'));
    expect(h.intern('x')).not.toBe(h.newString('x'));
  });

  it('keeps arrays with the length at 8 and the data at 16', () => {
    const h = fresh();
    const ints = h.allocArray(load('System.Int32[]'), 3);
    expect(h.mem.readU32(ints + 8)).toBe(3);
    expect(h.arrayData(ints)).toBe(ints + ARRAY_DATA_OFFSET);
    expect(h.elementAddress(ints, 2)).toBe(ints + 16 + 8);
    expect(h.objectSize(ints)).toBe(8 + 16 + 12 + 4);
    const pairs = h.allocArray(load('Layouts.Pair`2<System.Byte,System.Int64>[]'), 2);
    expect(h.elementAddress(pairs, 1) - h.elementAddress(pairs, 0)).toBe(16);
    expect(h.objectSize(h.allocArray(load('System.Int32[]'), 0))).toBe(24);
    expect(() => h.allocArray(load('System.Int32[]'), -1)).toThrow(MemoryError);
    // Rank 2: the length, then bounds and lower bounds, then the data.
    const grid = h.allocMdArray(load('System.Int32[,]'), [2, 3]);
    expect(h.mem.readU32(grid + 8)).toBe(6);
    expect(h.mem.readU32(grid + 16)).toBe(2);
    expect(h.mem.readU32(grid + 20)).toBe(3);
    expect(h.arrayData(grid)).toBe(grid + 32);
    expect(h.objectSize(grid)).toBe(8 + 32 + 24);
  });

  it('boxes a struct with the value at 8', () => {
    const h = fresh();
    const t = load('Layouts.Big');
    const b = h.allocBox(t);
    expect(h.typeOf(b)).toBe(t);
    expect(h.objectSize(b)).toBe(40);
    expect(h.objectSize(h.allocBox(ts.primitive('Int32')))).toBe(24);
  });

  it('finds the object that contains an interior address', () => {
    const h = fresh();
    const a = h.allocObject(load('Layouts.Mixed'));
    const arr = h.allocArray(load('System.Int32[]'), 10);
    const s = h.newString('abc');
    expect(h.objectContaining(a)).toBe(a);
    expect(h.objectContaining(a + 30)).toBe(a);
    expect(h.objectContaining(h.elementAddress(arr, 9))).toBe(arr);
    expect(h.objectContaining(s + STRING_CHARS_OFFSET + 2)).toBe(s);
    expect(h.objectContaining(0x20000)).toBe(0);
    expect(h.objectContaining(HEAP_START + 100_000)).toBe(0);
    const all: number[] = [];
    h.forEachObject((o) => all.push(o));
    expect(all).toEqual([a, arr, s]);
  });

  it('stores references through writeRef, including struct and array copies', () => {
    const h = fresh();
    const stores: number[] = [];
    h.onWriteRef = (addr) => stores.push(addr);
    const node = load('Layouts.Node`1<System.String>');
    const a = h.allocObject(node);
    const b = h.allocObject(node);
    const next = node.instanceFields.find((f) => f.name === 'Next')!;
    h.writeRef(a + next.offset, b);
    expect(h.readRef(a + next.offset)).toBe(b);
    expect(stores).toEqual([a + next.offset]);
    // A struct with one reference: copying stores that reference through writeRef.
    const wr = load('Layouts.WithRef');
    const src = h.allocBox(wr);
    const dst = h.allocBox(wr);
    h.writeRef(src + 8, a);
    stores.length = 0;
    h.copyValue(dst + 8, src + 8, wr);
    expect(h.readRef(dst + 8)).toBe(a);
    expect(stores).toEqual([dst + 8]);
    // Array copy.
    const arr = h.allocArray(load('Layouts.Node`1<System.String>[]'), 3);
    h.writeRef(h.elementAddress(arr, 0), a);
    h.writeRef(h.elementAddress(arr, 1), b);
    stores.length = 0;
    h.copyElements(h.elementAddress(arr, 1), h.elementAddress(arr, 0), 2, node);
    expect(stores).toEqual([h.elementAddress(arr, 1), h.elementAddress(arr, 2)]);
    expect([0, 1, 2].map((i) => h.readRef(h.elementAddress(arr, i)))).toEqual([a, a, b]);
  });

  it('allocates statics once, with the data of static array initialisers', () => {
    const h = fresh();
    const t = load('Layouts.Cases');
    expect(h.staticsOf(t)).toBe(h.staticsOf(t));
    // A type with static fields holding references and data.
    const env = load('System.String');
    const addr = h.staticsOf(env);
    const empty = env.staticFields.find((f) => f.name === 'Empty')!;
    expect(empty.shape.isReference).toBe(true);
    expect(env.staticGc.refOffsets).toContain(empty.offset);
    expect(addr).toBeGreaterThanOrEqual(0x10000);
    expect(addr).toBeLessThan(0x0200_0000);
  });

  it('copies the initial data of static fields that have an RVA', () => {
    const h = fresh();
    const md = ts.corelib.md;
    // The first field of CoreLib with initial data, and the type that declares it.
    const field = md.get(Table.FieldRVA, 1, 'Field');
    let owner = 1;
    while (owner < md.rows(Table.TypeDef) && md.get(Table.TypeDef, owner + 1, 'FieldList') <= field) owner++;
    const t = ts.loadTypeDef(ts.corelib, owner);
    const f = t.staticFields.find((x) => x.row === field)!;
    expect(f.rva).toBeGreaterThan(0);
    const addr = h.staticsOf(t) + f.offset;
    const image = ts.corelib.image;
    const from = image.rvaToOffset(f.rva);
    const size = f.shape.size;
    expect(size).toBeGreaterThan(0);
    expect(Array.from(h.mem.u8.subarray(addr, addr + size))).toEqual(
      Array.from(image.bytes.subarray(from, from + size)),
    );
  });

  it('visits every root: statics, interned strings and handles', () => {
    const h = fresh();
    const str = load('System.String');
    h.staticsOf(str);
    const lit = h.intern('lit');
    const obj = h.allocObject(load('Layouts.Mixed'));
    const handle = h.handles.create(obj);
    const seen: number[] = [];
    h.forEachRoot((r) => seen.push(r.get()));
    expect(seen).toContain(lit);
    expect(seen).toContain(obj);
    // A collector can replace what a root holds.
    h.forEachRoot((r) => {
      if (r.get() === obj) r.set(lit);
    });
    expect(h.handles.get(handle)).toBe(lit);
    h.handles.release(handle);
    expect(h.handles.count).toBe(0);
  });

  it('grows the memory on demand', () => {
    const h = fresh();
    const before = h.mem.byteLength;
    h.allocArray(load('System.Byte[]'), 4 << 20);
    expect(h.mem.byteLength).toBeGreaterThan(before);
  });
});
