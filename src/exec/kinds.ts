import type { LoadedType } from '../types/index.ts';

/** How a value is stored in memory (a field, local, argument or array element) and loaded onto the stack. */
export const K = {
  I1: 0,
  U1: 1,
  I2: 2,
  U2: 3,
  I4: 4,
  I8: 5,
  R4: 6,
  R8: 7,
  /** native int, unmanaged pointers and function pointers */
  Nat: 8,
  Obj: 9,
  /** a managed pointer (`ref`) */
  Ref: 10,
  Struct: 11,
} as const;

/** The tag that goes with every 8-byte slot of the evaluation stack, arguments and locals. */
export const Tag = {
  None: 0,
  I4: 1,
  I8: 2,
  Nat: 3,
  R4: 4,
  R8: 5,
  Obj: 6,
  Ref: 7,
  /** the first slot of a struct value */
  Struct: 8,
  /** a later slot of a struct value */
  Cont: 9,
} as const;

/** The stack tag of each kind of value. */
export const KIND_TAG: number[] = [
  Tag.I4, Tag.I4, Tag.I4, Tag.I4, Tag.I4, Tag.I8, Tag.R4, Tag.R8, Tag.Nat, Tag.Obj, Tag.Ref, Tag.Struct,
]; // prettier-ignore

/** The width in memory of a value of each kind; structs use their own size. */
export const KIND_SIZE: number[] = [1, 1, 2, 2, 4, 8, 4, 8, 8, 8, 8, 0];

const PRIMITIVE_KINDS: Record<string, number> = {
  'System.Boolean': K.U1,
  'System.Char': K.U2,
  'System.SByte': K.I1,
  'System.Byte': K.U1,
  'System.Int16': K.I2,
  'System.UInt16': K.U2,
  'System.Int32': K.I4,
  'System.UInt32': K.I4,
  'System.Int64': K.I8,
  'System.UInt64': K.I8,
  'System.Single': K.R4,
  'System.Double': K.R8,
  'System.IntPtr': K.Nat,
  'System.UIntPtr': K.Nat,
};

export function kindOf(t: LoadedType): number {
  if (t.valueKind >= 0) return t.valueKind;
  let k: number;
  switch (t.kind) {
    case 'class':
    case 'szarray':
    case 'array':
      k = K.Obj;
      break;
    case 'byref':
      k = K.Ref;
      break;
    case 'ptr':
    case 'fnptr':
      k = K.Nat;
      break;
    default:
      k = t.isEnum ? kindOf(t.instanceFields[0].shape) : (PRIMITIVE_KINDS[t.name] ?? K.Struct);
  }
  t.valueKind = k;
  return k;
}

/** How many 8-byte slots a value of this type takes on the evaluation stack. */
export function slotsOf(t: LoadedType): number {
  return kindOf(t) === K.Struct ? Math.max(1, (t.size + 7) >> 3) : 1;
}
