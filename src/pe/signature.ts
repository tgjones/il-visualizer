import { ClrError } from './errors.ts';
import { makeToken, tokenRow } from './metadata.ts';
import { Table } from './schema.ts';

export type PrimitiveName =
  | 'Void'
  | 'Boolean'
  | 'Char'
  | 'SByte'
  | 'Byte'
  | 'Int16'
  | 'UInt16'
  | 'Int32'
  | 'UInt32'
  | 'Int64'
  | 'UInt64'
  | 'Single'
  | 'Double'
  | 'String'
  | 'TypedReference'
  | 'IntPtr'
  | 'UIntPtr'
  | 'Object';

export type TypeSig =
  | { k: 'prim'; name: PrimitiveName }
  | { k: 'class' | 'valuetype'; token: number }
  | { k: 'szarray' | 'byref' | 'ptr' | 'pinned'; elem: TypeSig }
  | { k: 'array'; elem: TypeSig; rank: number; sizes: number[]; lowerBounds: number[] }
  | { k: 'var' | 'mvar'; index: number }
  | { k: 'generic'; def: TypeSig & { k: 'class' | 'valuetype' }; args: TypeSig[] }
  | { k: 'fnptr'; sig: MethodSig }
  | { k: 'mod'; required: boolean; token: number; inner: TypeSig };

export interface MethodSig {
  /** Low four bits of the header: 0 default, 5 vararg, 8 property, and so on. */
  callingConvention: number;
  hasThis: boolean;
  explicitThis: boolean;
  genericParamCount: number;
  returnType: TypeSig;
  /** All parameters, including the ones after a vararg sentinel. */
  params: TypeSig[];
  /** How many parameters come before the vararg sentinel. */
  requiredCount: number;
}

const PRIMS: Record<number, PrimitiveName> = {
  0x01: 'Void',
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
  0x16: 'TypedReference',
  0x18: 'IntPtr',
  0x19: 'UIntPtr',
  0x1c: 'Object',
};

/** Reads the compressed integers and element types of a signature or custom attribute blob. */
export class BlobReader {
  pos = 0;
  readonly bytes: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.bytes = bytes;
  }

  get atEnd(): boolean {
    return this.pos >= this.bytes.length;
  }
  byte(): number {
    if (this.pos >= this.bytes.length) throw new ClrError('BadImage', 'Signature ends too early.');
    return this.bytes[this.pos++];
  }
  peek(): number {
    return this.bytes[this.pos];
  }
  compressed(): number {
    const b = this.byte();
    if ((b & 0x80) === 0) return b;
    if ((b & 0xc0) === 0x80) return ((b & 0x3f) << 8) | this.byte();
    return ((b & 0x1f) << 24) | (this.byte() << 16) | (this.byte() << 8) | this.byte();
  }
  /** A signed compressed integer (array lower bounds): the sign is the lowest bit, rotated. */
  signedCompressed(): number {
    const start = this.bytes[this.pos];
    const v = this.compressed();
    const neg = (v & 1) === 1;
    const half = v >>> 1;
    if (!neg) return half;
    const width = (start & 0x80) === 0 ? 7 : (start & 0xc0) === 0x80 ? 14 : 29;
    return half - (1 << (width - 1));
  }
  /** A TypeDefOrRef coded index inside a signature, as a token. */
  typeDefOrRef(): number {
    const v = this.compressed();
    const tab = [Table.TypeDef, Table.TypeRef, Table.TypeSpec][v & 3];
    if (tab === undefined) throw new ClrError('BadImage', 'Bad type token in signature.');
    return makeToken(tab, v >>> 2);
  }

  type(): TypeSig {
    const code = this.byte();
    const prim = PRIMS[code];
    if (prim) return { k: 'prim', name: prim };
    switch (code) {
      case 0x0f:
        return { k: 'ptr', elem: this.type() };
      case 0x10:
        return { k: 'byref', elem: this.type() };
      case 0x11:
        return { k: 'valuetype', token: this.typeDefOrRef() };
      case 0x12:
        return { k: 'class', token: this.typeDefOrRef() };
      case 0x13:
        return { k: 'var', index: this.compressed() };
      case 0x1e:
        return { k: 'mvar', index: this.compressed() };
      case 0x14: {
        const elem = this.type();
        const rank = this.compressed();
        const sizes: number[] = [];
        for (let n = this.compressed(); n > 0; n--) sizes.push(this.compressed());
        const lowerBounds: number[] = [];
        for (let n = this.compressed(); n > 0; n--) lowerBounds.push(this.signedCompressed());
        return { k: 'array', elem, rank, sizes, lowerBounds };
      }
      case 0x15: {
        const kind = this.byte();
        if (kind !== 0x11 && kind !== 0x12) throw new ClrError('BadImage', 'Bad generic instantiation.');
        const def: TypeSig & { k: 'class' | 'valuetype' } = {
          k: kind === 0x11 ? 'valuetype' : 'class',
          token: this.typeDefOrRef(),
        };
        const args: TypeSig[] = [];
        for (let n = this.compressed(); n > 0; n--) args.push(this.type());
        return { k: 'generic', def, args };
      }
      case 0x1b:
        return { k: 'fnptr', sig: this.methodSig() };
      case 0x1d:
        return { k: 'szarray', elem: this.type() };
      case 0x1f:
      case 0x20: {
        const token = this.typeDefOrRef();
        return { k: 'mod', required: code === 0x1f, token, inner: this.type() };
      }
      case 0x45:
        return { k: 'pinned', elem: this.type() };
      default:
        throw new ClrError('BadImage', `Unknown element type 0x${code.toString(16)} in signature.`);
    }
  }

  /** A method, property or standalone method signature, starting at its header byte. */
  methodSig(): MethodSig {
    const header = this.byte();
    const generic = (header & 0x10) !== 0;
    const genericParamCount = generic ? this.compressed() : 0;
    const n = this.compressed();
    const returnType = this.type();
    const params: TypeSig[] = [];
    let requiredCount = -1;
    for (let i = 0; i < n; i++) {
      if (this.peek() === 0x41) {
        this.pos++;
        requiredCount = i;
      }
      params.push(this.type());
    }
    return {
      callingConvention: header & 0xf,
      hasThis: (header & 0x20) !== 0,
      explicitThis: (header & 0x40) !== 0,
      genericParamCount,
      returnType,
      params,
      requiredCount: requiredCount < 0 ? n : requiredCount,
    };
  }
}

export const parseMethodSig = (blob: Uint8Array): MethodSig => new BlobReader(blob).methodSig();
export const parseTypeSpec = (blob: Uint8Array): TypeSig => new BlobReader(blob).type();

export function parseFieldSig(blob: Uint8Array): TypeSig {
  const r = new BlobReader(blob);
  if (r.byte() !== 0x06) throw new ClrError('BadImage', 'Not a field signature.');
  return r.type();
}
export function parseLocalSig(blob: Uint8Array): TypeSig[] {
  const r = new BlobReader(blob);
  if (r.byte() !== 0x07) throw new ClrError('BadImage', 'Not a local variable signature.');
  const out: TypeSig[] = [];
  for (let n = r.compressed(); n > 0; n--) out.push(r.type());
  return out;
}
export function parseMethodSpec(blob: Uint8Array): TypeSig[] {
  const r = new BlobReader(blob);
  if (r.byte() !== 0x0a) throw new ClrError('BadImage', 'Not a method instantiation signature.');
  const out: TypeSig[] = [];
  for (let n = r.compressed(); n > 0; n--) out.push(r.type());
  return out;
}

const hex = (n: number): string => '0x' + n.toString(16).padStart(8, '0');
export const formatToken = hex;

/** Text form used by the metadata dumps; the C# dump tool prints the same text. */
export function formatType(t: TypeSig): string {
  switch (t.k) {
    case 'prim':
      return t.name;
    case 'class':
    case 'valuetype':
      return `${t.k}:${hex(t.token)}`;
    case 'szarray':
      return `${formatType(t.elem)}[]`;
    case 'array':
      return `${formatType(t.elem)}[${t.rank};${t.sizes.join(',')};${t.lowerBounds.join(',')}]`;
    case 'byref':
      return `${formatType(t.elem)}&`;
    case 'ptr':
      return `${formatType(t.elem)}*`;
    case 'pinned':
      return `pinned ${formatType(t.elem)}`;
    case 'var':
      return `!${t.index}`;
    case 'mvar':
      return `!!${t.index}`;
    case 'generic':
      return `${formatType(t.def)}<${t.args.map(formatType).join(',')}>`;
    case 'fnptr':
      return `fnptr(${formatMethodSig(t.sig)})`;
    case 'mod':
      return `${t.required ? 'modreq' : 'modopt'}(${hex(t.token)}) ${formatType(t.inner)}`;
  }
}

export function formatMethodSig(s: MethodSig): string {
  const ps = s.params.map(formatType);
  if (s.requiredCount < ps.length) ps.splice(s.requiredCount, 0, '...');
  const hdr = `cc=${s.callingConvention}${s.hasThis ? ' this' : ''}${s.explicitThis ? ' explicit' : ''}${
    s.genericParamCount > 0 ? ` generic=${s.genericParamCount}` : ''
  }`;
  return `[${hdr}] ${formatType(s.returnType)}(${ps.join(',')})`;
}

export { tokenRow };
