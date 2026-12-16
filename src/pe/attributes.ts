import { ClrError } from './errors.ts';
import { BlobReader, type MethodSig, type PrimitiveName, type TypeSig } from './signature.ts';

/** A decoded custom attribute value. 64-bit integers are BigInt; floats keep their bit pattern for exact dumps. */
export type AttrValue =
  | null
  | boolean
  | number
  | bigint
  | string
  | { char: number }
  | { float: number; bits: bigint; width: 32 | 64 }
  | { type: string | null }
  | AttrValue[];

export interface DecodedAttribute {
  fixed: AttrValue[];
  named: { kind: 'field' | 'property'; name: string; value: AttrValue }[];
}

export interface AttributeContext {
  /** The full name (`Ns.Outer+Inner`) of a type token of the declaring assembly. */
  typeName(token: number): string;
  /** The underlying primitive of an enum by its full name. */
  enumUnderlying(fullName: string): PrimitiveName;
}

/** The type name of a serialized type, without its assembly: cuts at the first comma outside brackets. */
export function stripAssembly(name: string): string {
  let depth = 0;
  for (let i = 0; i < name.length; i++) {
    const c = name[i];
    if (c === '[') depth++;
    else if (c === ']') depth--;
    else if (c === ',' && depth === 0) return name.slice(0, i);
  }
  return name;
}

const SERIALIZED: Record<number, PrimitiveName> = {
  0x02: 'Boolean',
  0x03: 'Char',
  0x04: 'SByte',
  0x05: 'Byte',
  0x06: 'Int16',
  0x07: 'UInt16',
  0x08: 'Int32',
  0x09: 'UInt32',
  0x0a: 'Int64',
  0x0b: 'UInt64',
  0x0c: 'Single',
  0x0d: 'Double',
  0x0e: 'String',
};

const SERIALIZED_TYPE = 0x50;
const SERIALIZED_ENUM = 0x55;
const SERIALIZED_BOXED = 0x51;
const SERIALIZED_SZARRAY = 0x1d;

class AttrReader extends BlobReader {
  private get dv(): DataView {
    return new DataView(this.bytes.buffer, this.bytes.byteOffset, this.bytes.byteLength);
  }
  take(n: number): number {
    if (this.pos + n > this.bytes.length)
      throw new ClrError('BadImage', 'Custom attribute blob ends too early.');
    const at = this.pos;
    this.pos += n;
    return at;
  }
  int32(): number {
    return this.dv.getInt32(this.take(4), true);
  }
  prim(p: PrimitiveName): AttrValue {
    const v = this.dv;
    switch (p) {
      case 'Boolean':
        return v.getUint8(this.take(1)) !== 0;
      case 'Char':
        return { char: v.getUint16(this.take(2), true) };
      case 'SByte':
        return v.getInt8(this.take(1));
      case 'Byte':
        return v.getUint8(this.take(1));
      case 'Int16':
        return v.getInt16(this.take(2), true);
      case 'UInt16':
        return v.getUint16(this.take(2), true);
      case 'Int32':
        return v.getInt32(this.take(4), true);
      case 'UInt32':
        return v.getUint32(this.take(4), true);
      case 'Int64':
        return v.getBigInt64(this.take(8), true);
      case 'UInt64':
        return v.getBigUint64(this.take(8), true);
      case 'Single': {
        const at = this.take(4);
        return { float: v.getFloat32(at, true), bits: BigInt(v.getUint32(at, true)), width: 32 };
      }
      case 'Double': {
        const at = this.take(8);
        return { float: v.getFloat64(at, true), bits: v.getBigUint64(at, true), width: 64 };
      }
      default:
        throw new ClrError('BadImage', `Cannot read ${p} in a custom attribute.`);
    }
  }
  string(): string | null {
    if (this.peek() === 0xff) {
      this.pos++;
      return null;
    }
    const n = this.compressed();
    const at = this.take(n);
    return new TextDecoder().decode(this.bytes.subarray(at, at + n));
  }
  typeValue(): AttrValue {
    const s = this.string();
    return { type: s === null ? null : stripAssembly(s) };
  }
  array(elem: () => AttrValue): AttrValue {
    const n = this.int32();
    if (n === -1) return null;
    const out: AttrValue[] = [];
    for (let i = 0; i < n; i++) out.push(elem());
    return out;
  }
  /** A value tagged by a serialized type code (the `object` case and named arguments). */
  tagged(tag: number, ctx: AttributeContext, enumName?: string): AttrValue {
    const prim = SERIALIZED[tag];
    if (prim === 'String') return this.string();
    if (prim) return this.prim(prim);
    switch (tag) {
      case SERIALIZED_TYPE:
        return this.typeValue();
      case SERIALIZED_ENUM:
        return this.prim(ctx.enumUnderlying(enumName ?? stripAssembly(this.string() ?? '')));
      case SERIALIZED_BOXED:
        return this.boxed(ctx);
      default:
        throw new ClrError('BadImage', `Unknown custom attribute tag 0x${tag.toString(16)}.`);
    }
  }
  boxed(ctx: AttributeContext): AttrValue {
    const tag = this.byte();
    if (tag === SERIALIZED_SZARRAY) {
      const elem = this.byte();
      const enumName = elem === SERIALIZED_ENUM ? stripAssembly(this.string() ?? '') : undefined;
      return this.array(() => this.tagged(elem, ctx, enumName));
    }
    return this.tagged(tag, ctx);
  }
  typed(t: TypeSig, ctx: AttributeContext): AttrValue {
    switch (t.k) {
      case 'prim':
        if (t.name === 'String') return this.string();
        if (t.name === 'Object') return this.boxed(ctx);
        return this.prim(t.name);
      case 'szarray':
        return this.array(() => this.typed(t.elem, ctx));
      case 'valuetype':
        return this.prim(ctx.enumUnderlying(ctx.typeName(t.token)));
      case 'class':
        return this.typeValue(); // only System.Type is allowed
      default:
        throw new ClrError('BadImage', 'Unsupported custom attribute parameter type.');
    }
  }
}

/** Decodes a custom attribute value blob, given the signature of the attribute constructor. */
export function decodeAttribute(blob: Uint8Array, ctor: MethodSig, ctx: AttributeContext): DecodedAttribute {
  const r = new AttrReader(blob);
  if (r.byte() !== 1 || r.byte() !== 0) throw new ClrError('BadImage', 'Bad custom attribute prolog.');
  const fixed = ctor.params.map((p) => r.typed(p, ctx));
  const named: DecodedAttribute['named'] = [];
  if (!r.atEnd) {
    const n = new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getUint16(r.take(2), true);
    for (let i = 0; i < n; i++) {
      const kind = r.byte() === 0x53 ? 'field' : 'property';
      const tag = r.byte();
      let value: AttrValue;
      let enumName: string | undefined;
      let elemTag = 0;
      if (tag === SERIALIZED_ENUM) enumName = stripAssembly(r.string() ?? '');
      if (tag === SERIALIZED_SZARRAY) {
        elemTag = r.byte();
        if (elemTag === SERIALIZED_ENUM) enumName = stripAssembly(r.string() ?? '');
      }
      const name = r.string() ?? '';
      if (tag === SERIALIZED_SZARRAY) value = r.array(() => r.tagged(elemTag, ctx, enumName));
      else value = r.tagged(tag, ctx, enumName);
      named.push({ kind, name, value });
    }
  }
  return { fixed, named };
}
