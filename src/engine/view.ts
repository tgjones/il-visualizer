import { K, Tag, kindOf, listMethod, type Frame, type Interpreter } from '../exec/index.ts';
import { STACK_START } from '../mem/index.ts';
import type { LoadedType } from '../types/index.ts';

/** A value as the page shows it. References are tags: `#n` is the n-th object in address order (allocation order). */
export interface ValueView {
  /** The type, in IL names (`int32`, `string`, `Point`). */
  type: string;
  text: string;
  /** For a reference to an object: its tag `n`. */
  tag?: number;
  /** For a reference or a pointer: the address it holds (the describer resolves it to a place). */
  addr?: number;
  /** For a reference to a string: its text, shortened when long. */
  str?: string;
  /** For a struct: its fields. */
  fields?: { name: string; value: ValueView }[];
}

/** A slot or slots of the evaluation stack: a value, by its IL stack type. */
export interface StackView extends ValueView {
  /** `int32`, `int64`, `native int`, `F`, `O`, `&` or `struct`. */
  stackType: string;
  /** How many 8-byte slots it takes. */
  slots: number;
}

/** An object as a card of the stage. */
export interface ObjectView {
  tag: number;
  type: string;
  /** For a string: its whole text. */
  str?: string;
  fields: { name: string; value: ValueView }[];
  /** For an array: its length and its first elements. */
  length?: number;
  elems?: ValueView[];
}

export interface NamedValue {
  name: string;
  value: ValueView;
}

export interface ListingView {
  il: number;
  op: string;
  operand: string;
}

/** What the page draws for the running frame. */
export interface FrameView {
  /** A stable id of the method, as in `listings`. */
  method: number;
  name: string;
  /** The index of the instruction that runs next, and its IL offset. */
  pc: number;
  il: number;
  /** The canonical opcode (`Op`) of the instruction that runs next, or -1 in a native frame. */
  next: number;
  /** The method names of the call stack, from the first call to this frame. */
  calls: string[];
  args: NamedValue[];
  locals: NamedValue[];
  /** The evaluation stack, bottom first. */
  stack: StackView[];
}

const SHORT: Record<string, string> = {
  'System.Boolean': 'bool',
  'System.Char': 'char',
  'System.SByte': 'int8',
  'System.Byte': 'uint8',
  'System.Int16': 'int16',
  'System.UInt16': 'uint16',
  'System.Int32': 'int32',
  'System.UInt32': 'uint32',
  'System.Int64': 'int64',
  'System.UInt64': 'uint64',
  'System.Single': 'float32',
  'System.Double': 'float64',
  'System.IntPtr': 'native int',
  'System.UIntPtr': 'native uint',
  'System.String': 'string',
  'System.Object': 'object',
  'System.Void': 'void',
};

/** The IL name of a type: `int32` for `System.Int32`, the full name for the rest. */
export const typeName = (t: LoadedType): string => SHORT[t.name] ?? t.name;

const STRING_LIMIT = 40;
const ELEM_LIMIT = 16;
const MAX_DEPTH = 4;

const hex = (n: number): string => `0x${n.toString(16)}`;

/** Turns what a running program holds into `ValueView`s. */
export class Viewer {
  private readonly it: Interpreter;

  constructor(it: Interpreter) {
    this.it = it;
  }

  /** The tag of the object at `addr`, from 1; 0 for a null reference. Objects that the heap does not list get -1. */
  tagOf(addr: number): number {
    return addr === 0 ? 0 : this.it.heap.objectIndex(addr) + 1 || -1;
  }

  private ref(addr: number, type: string): ValueView {
    if (addr < 0x1000) return { type, text: 'null' };
    const tag = this.tagOf(addr);
    const v: ValueView = { type, text: tag > 0 ? `#${tag}` : `@${hex(addr)}`, addr };
    if (tag > 0) {
      v.tag = tag;
      if (this.it.heap.typeOf(addr) === this.it.heap.types.string) {
        const s = this.it.heap.readString(addr);
        v.str = s.length > STRING_LIMIT ? `${s.slice(0, STRING_LIMIT)}…` : s;
      }
    }
    return v;
  }

  /** A value in memory, by its declared type. */
  read(addr: number, t: LoadedType, depth = 0): ValueView {
    const dv = this.it.dv;
    const type = typeName(t);
    switch (kindOf(t)) {
      case K.I1:
        return { type, text: String(dv.getInt8(addr)) };
      case K.U1:
        return {
          type,
          text: t.name === 'System.Boolean' ? String(dv.getUint8(addr) !== 0) : String(dv.getUint8(addr)),
        };
      case K.I2:
        return { type, text: String(dv.getInt16(addr, true)) };
      case K.U2: {
        const c = dv.getUint16(addr, true);
        return { type, text: t.name === 'System.Char' ? charText(c) : String(c) };
      }
      case K.I4:
        return {
          type,
          text: String(t.name === 'System.UInt32' ? dv.getUint32(addr, true) : dv.getInt32(addr, true)),
        };
      case K.I8:
        return {
          type,
          text: String(t.name === 'System.UInt64' ? dv.getBigUint64(addr, true) : dv.getBigInt64(addr, true)),
        };
      case K.R4:
        return { type, text: float(dv.getFloat32(addr, true)) };
      case K.R8:
        return { type, text: float(dv.getFloat64(addr, true)) };
      case K.Nat:
        return { type, text: hex(this.it.readNat(addr)) };
      case K.Obj:
        return this.ref(this.it.heap.readRef(addr), type);
      case K.Ref: {
        const a = this.it.heap.readRef(addr);
        return { type, text: `&${hex(a)}`, addr: a };
      }
      default: {
        const v: ValueView = { type, text: '' };
        if (depth < MAX_DEPTH) {
          v.fields = t.instanceFields.map((f) => ({
            name: f.name,
            value: this.read(addr + f.offset, f.shape, depth + 1),
          }));
          v.text = `{ ${v.fields.map((f) => `${f.name}: ${f.value.text}`).join(', ')} }`;
        } else v.text = '{…}';
        return v;
      }
    }
  }

  /** One value of the evaluation stack that starts at slot address `addr`; `n` slots for a struct. */
  slot(addr: number, n: number): StackView {
    const it = this.it;
    const tag = it.tags[(addr - STACK_START) >> 3];
    const base = { slots: 1 };
    switch (tag) {
      case Tag.I4:
        return { ...base, stackType: 'int32', type: 'int32', text: String(it.dv.getInt32(addr, true)) };
      case Tag.I8:
        return { ...base, stackType: 'int64', type: 'int64', text: String(it.dv.getBigInt64(addr, true)) };
      case Tag.Nat:
        return { ...base, stackType: 'native int', type: 'native int', text: hex(it.readNat(addr)) };
      case Tag.R4:
      case Tag.R8:
        return {
          ...base,
          stackType: 'F',
          type: tag === Tag.R4 ? 'float32' : 'float64',
          text: float(it.dv.getFloat64(addr, true)),
        };
      case Tag.Obj:
        return { ...base, stackType: 'O', ...this.ref(it.heap.readRef(addr), 'object') };
      case Tag.Ref:
        return {
          ...base,
          stackType: '&',
          type: 'ref',
          text: `&${hex(it.heap.readRef(addr))}`,
          addr: it.heap.readRef(addr),
        };
      default: {
        // A struct: its type is known when a load or a call pushed it; a value of an unknown type shows as bytes.
        const id = it.tagType[(addr - STACK_START) >> 3];
        const t = id > 0 ? it.ts.types[id - 1] : undefined;
        if (t) return { ...this.read(addr, t), stackType: 'struct', slots: n };
        const bytes = Array.from(it.mem.u8.subarray(addr, addr + 8 * n), (b) =>
          b.toString(16).padStart(2, '0'),
        ).join(' ');
        return { stackType: 'struct', type: 'struct', text: bytes, slots: n };
      }
    }
  }

  /** The values of the evaluation stack between two addresses. */
  stack(from: number, to: number): StackView[] {
    const out: StackView[] = [];
    for (let a = from; a < to;) {
      let n = 1;
      if (this.it.tags[(a - STACK_START) >> 3] === Tag.Struct)
        while (a + 8 * n < to && this.it.tags[(a + 8 * n - STACK_START) >> 3] === Tag.Cont) n++;
      out.push(this.slot(a, n));
      a += 8 * n;
    }
    return out;
  }

  /** The view of the running frame, or null when the program is not running. */
  frame(): FrameView | null {
    const it = this.it;
    const frames = it.frames;
    if (it.status !== 'running' || frames.length === 0) return null;
    const f = it.frame!;
    const mc = f.mc;
    const args = mc.argTypes.map((t, i) => ({
      name: argName(f, i),
      value: this.read(f.argBase + mc.argOffsets[i], t),
    }));
    const locals = mc.localTypes.map((t, i) => ({
      name: `V_${i}`,
      value: this.read(f.locals + mc.localOffsets[i], t),
    }));
    return {
      method: f.method.id,
      name: f.method.toString(),
      pc: it.pc,
      il: mc.dec.count > it.pc ? mc.dec.il[it.pc] : -1,
      next: mc.dec.count > it.pc ? mc.dec.op[it.pc] : -1,
      calls: frames.map((x) => `${x.method.owner.name.split('.').pop()}.${x.method.name}`),
      args,
      locals,
      stack: this.stack(f.evalBase, it.sp),
    };
  }

  /** The object with tag `tag` as a card: its type and its fields or its first elements. Null for an unknown tag. */
  object(tag: number): ObjectView | null {
    const heap = this.it.heap;
    if (tag < 1 || tag > heap.objectCount) return null;
    const addr = heap.objectAt(tag - 1);
    const t = heap.typeOf(addr);
    const card: ObjectView = { tag, type: typeName(t), fields: [] };
    if (t === heap.types.string) {
      card.str = heap.readString(addr);
      card.fields.push({ name: 'Length', value: { type: 'int32', text: String(card.str.length) } });
    } else if (t.kind === 'szarray' || t.kind === 'array') {
      const n = heap.arrayLength(addr);
      card.length = n;
      card.fields.push({ name: 'Length', value: { type: 'int32', text: String(n) } });
      card.elems = [];
      for (let i = 0; i < Math.min(n, ELEM_LIMIT); i++)
        card.elems.push(this.read(heap.elementAddress(addr, i), t.element!));
    } else if (t.isValueType) {
      // A box: the value sits after the header.
      card.fields.push({ name: '$value', value: this.read(addr + 8, t) });
    } else {
      for (const f of t.instanceFields)
        card.fields.push({ name: f.name, value: this.read(addr + f.offset, f.shape) });
    }
    return card;
  }

  /** The IL of a method, to be sent once. */
  listing(f: Frame): ListingView[] {
    return listMethod(this.it.ts, f.method, f.mc.dec);
  }
}

const argName = (f: Frame, i: number): string =>
  f.method.hasThis ? (i === 0 ? 'this' : `arg${i - 1}`) : `arg${i}`;

const float = (x: number): string => (Number.isInteger(x) && Math.abs(x) < 1e15 ? `${x}.0` : String(x));

const charText = (c: number): string =>
  c >= 0x20 && c < 0x7f ? `'${String.fromCharCode(c)}'` : `'\\u${c.toString(16).padStart(4, '0')}'`;
