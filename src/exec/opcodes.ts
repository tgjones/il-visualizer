/**
 * IL opcodes. Instructions are decoded into a canonical form: the short forms (`ldarg.0`, `br.s`, `ldc.i4.s` ...) become
 * the long form, with the number as an operand. A one-byte opcode keeps its value; `0xFE xx` becomes `0x100 + xx`.
 */
export const Op = {
  Nop: 0x00,
  Break: 0x01,
  Ldnull: 0x14,
  Ldc4: 0x20,
  Ldc8: 0x21,
  Ldc_r4: 0x22,
  Ldc_r8: 0x23,
  Dup: 0x25,
  Pop: 0x26,
  Jmp: 0x27,
  Call: 0x28,
  Calli: 0x29,
  Ret: 0x2a,
  Br: 0x38,
  Brfalse: 0x39,
  Brtrue: 0x3a,
  Beq: 0x3b,
  Bge: 0x3c,
  Bgt: 0x3d,
  Ble: 0x3e,
  Blt: 0x3f,
  BneUn: 0x40,
  BgeUn: 0x41,
  BgtUn: 0x42,
  BleUn: 0x43,
  BltUn: 0x44,
  Switch: 0x45,
  LdindI1: 0x46,
  LdindU1: 0x47,
  LdindI2: 0x48,
  LdindU2: 0x49,
  LdindI4: 0x4a,
  LdindU4: 0x4b,
  LdindI8: 0x4c,
  LdindI: 0x4d,
  LdindR4: 0x4e,
  LdindR8: 0x4f,
  LdindRef: 0x50,
  StindRef: 0x51,
  StindI1: 0x52,
  StindI2: 0x53,
  StindI4: 0x54,
  StindI8: 0x55,
  StindR4: 0x56,
  StindR8: 0x57,
  Add: 0x58,
  Sub: 0x59,
  Mul: 0x5a,
  Div: 0x5b,
  DivUn: 0x5c,
  Rem: 0x5d,
  RemUn: 0x5e,
  And: 0x5f,
  Or: 0x60,
  Xor: 0x61,
  Shl: 0x62,
  Shr: 0x63,
  ShrUn: 0x64,
  Neg: 0x65,
  Not: 0x66,
  ConvI1: 0x67,
  ConvI2: 0x68,
  ConvI4: 0x69,
  ConvI8: 0x6a,
  ConvR4: 0x6b,
  ConvR8: 0x6c,
  ConvU4: 0x6d,
  ConvU8: 0x6e,
  Callvirt: 0x6f,
  Cpobj: 0x70,
  Ldobj: 0x71,
  Ldstr: 0x72,
  Newobj: 0x73,
  Castclass: 0x74,
  Isinst: 0x75,
  ConvRUn: 0x76,
  Unbox: 0x79,
  Throw: 0x7a,
  Ldfld: 0x7b,
  Ldflda: 0x7c,
  Stfld: 0x7d,
  Ldsfld: 0x7e,
  Ldsflda: 0x7f,
  Stsfld: 0x80,
  Stobj: 0x81,
  ConvOvfI1Un: 0x82,
  ConvOvfI2Un: 0x83,
  ConvOvfI4Un: 0x84,
  ConvOvfI8Un: 0x85,
  ConvOvfU1Un: 0x86,
  ConvOvfU2Un: 0x87,
  ConvOvfU4Un: 0x88,
  ConvOvfU8Un: 0x89,
  ConvOvfIUn: 0x8a,
  ConvOvfUUn: 0x8b,
  Box: 0x8c,
  Newarr: 0x8d,
  Ldlen: 0x8e,
  Ldelema: 0x8f,
  LdelemI1: 0x90,
  LdelemU1: 0x91,
  LdelemI2: 0x92,
  LdelemU2: 0x93,
  LdelemI4: 0x94,
  LdelemU4: 0x95,
  LdelemI8: 0x96,
  LdelemI: 0x97,
  LdelemR4: 0x98,
  LdelemR8: 0x99,
  LdelemRef: 0x9a,
  StelemI: 0x9b,
  StelemI1: 0x9c,
  StelemI2: 0x9d,
  StelemI4: 0x9e,
  StelemI8: 0x9f,
  StelemR4: 0xa0,
  StelemR8: 0xa1,
  StelemRef: 0xa2,
  Ldelem: 0xa3,
  Stelem: 0xa4,
  UnboxAny: 0xa5,
  ConvOvfI1: 0xb3,
  ConvOvfU1: 0xb4,
  ConvOvfI2: 0xb5,
  ConvOvfU2: 0xb6,
  ConvOvfI4: 0xb7,
  ConvOvfU4: 0xb8,
  ConvOvfI8: 0xb9,
  ConvOvfU8: 0xba,
  Refanyval: 0xc2,
  Ckfinite: 0xc3,
  Mkrefany: 0xc6,
  Ldtoken: 0xd0,
  ConvU2: 0xd1,
  ConvU1: 0xd2,
  ConvI: 0xd3,
  ConvOvfI: 0xd4,
  ConvOvfU: 0xd5,
  AddOvf: 0xd6,
  AddOvfUn: 0xd7,
  MulOvf: 0xd8,
  MulOvfUn: 0xd9,
  SubOvf: 0xda,
  SubOvfUn: 0xdb,
  Endfinally: 0xdc,
  Leave: 0xdd,
  StindI: 0xdf,
  ConvU: 0xe0,
  Arglist: 0x100,
  Ceq: 0x101,
  Cgt: 0x102,
  CgtUn: 0x103,
  Clt: 0x104,
  CltUn: 0x105,
  Ldftn: 0x106,
  Ldvirtftn: 0x107,
  Ldarg: 0x109,
  Ldarga: 0x10a,
  Starg: 0x10b,
  Ldloc: 0x10c,
  Ldloca: 0x10d,
  Stloc: 0x10e,
  Localloc: 0x10f,
  Endfilter: 0x111,
  Initobj: 0x115,
  Cpblk: 0x117,
  Initblk: 0x118,
  Rethrow: 0x11a,
  Sizeof: 0x11c,
  Refanytype: 0x11d,
} as const;

export const OP_NAMES = new Map<number, string>(Object.entries(Op).map(([k, v]) => [v, k]));

export type Operand =
  'none' | 'i8' | 'u8' | 'u16' | 'i32' | 'i64' | 'r4' | 'r8' | 'brs' | 'br' | 'switch' | 'tok' | 'sig';

interface Info {
  name: string;
  /** The canonical opcode this one is decoded to. */
  op: number;
  operand: Operand;
  /** The number that replaces the operand for forms like `ldloc.2` and `ldc.i4.5`. */
  imm?: number;
}

/** Every opcode by its raw value (`0xFE xx` as `0x100 + xx`). */
export const OPCODES = new Map<number, Info>();
const def = (raw: number, name: string, operand: Operand = 'none', op = raw, imm?: number): void => {
  OPCODES.set(raw, { name, op, operand, imm });
};

const simple: [number, string][] = [
  [0x00, 'nop'], [0x01, 'break'], [0x14, 'ldnull'], [0x25, 'dup'], [0x26, 'pop'], [0x2a, 'ret'],
  [0x46, 'ldind.i1'], [0x47, 'ldind.u1'], [0x48, 'ldind.i2'], [0x49, 'ldind.u2'], [0x4a, 'ldind.i4'],
  [0x4b, 'ldind.u4'], [0x4c, 'ldind.i8'], [0x4d, 'ldind.i'], [0x4e, 'ldind.r4'], [0x4f, 'ldind.r8'],
  [0x50, 'ldind.ref'], [0x51, 'stind.ref'], [0x52, 'stind.i1'], [0x53, 'stind.i2'], [0x54, 'stind.i4'],
  [0x55, 'stind.i8'], [0x56, 'stind.r4'], [0x57, 'stind.r8'], [0x58, 'add'], [0x59, 'sub'], [0x5a, 'mul'],
  [0x5b, 'div'], [0x5c, 'div.un'], [0x5d, 'rem'], [0x5e, 'rem.un'], [0x5f, 'and'], [0x60, 'or'], [0x61, 'xor'],
  [0x62, 'shl'], [0x63, 'shr'], [0x64, 'shr.un'], [0x65, 'neg'], [0x66, 'not'], [0x67, 'conv.i1'],
  [0x68, 'conv.i2'], [0x69, 'conv.i4'], [0x6a, 'conv.i8'], [0x6b, 'conv.r4'], [0x6c, 'conv.r8'],
  [0x6d, 'conv.u4'], [0x6e, 'conv.u8'], [0x76, 'conv.r.un'], [0x7a, 'throw'], [0x82, 'conv.ovf.i1.un'],
  [0x83, 'conv.ovf.i2.un'], [0x84, 'conv.ovf.i4.un'], [0x85, 'conv.ovf.i8.un'], [0x86, 'conv.ovf.u1.un'],
  [0x87, 'conv.ovf.u2.un'], [0x88, 'conv.ovf.u4.un'], [0x89, 'conv.ovf.u8.un'], [0x8a, 'conv.ovf.i.un'],
  [0x8b, 'conv.ovf.u.un'], [0x8e, 'ldlen'], [0x90, 'ldelem.i1'], [0x91, 'ldelem.u1'], [0x92, 'ldelem.i2'],
  [0x93, 'ldelem.u2'], [0x94, 'ldelem.i4'], [0x95, 'ldelem.u4'], [0x96, 'ldelem.i8'], [0x97, 'ldelem.i'],
  [0x98, 'ldelem.r4'], [0x99, 'ldelem.r8'], [0x9a, 'ldelem.ref'], [0x9b, 'stelem.i'], [0x9c, 'stelem.i1'],
  [0x9d, 'stelem.i2'], [0x9e, 'stelem.i4'], [0x9f, 'stelem.i8'], [0xa0, 'stelem.r4'], [0xa1, 'stelem.r8'],
  [0xa2, 'stelem.ref'], [0xb3, 'conv.ovf.i1'], [0xb4, 'conv.ovf.u1'], [0xb5, 'conv.ovf.i2'],
  [0xb6, 'conv.ovf.u2'], [0xb7, 'conv.ovf.i4'], [0xb8, 'conv.ovf.u4'], [0xb9, 'conv.ovf.i8'],
  [0xba, 'conv.ovf.u8'], [0xc3, 'ckfinite'], [0xd1, 'conv.u2'], [0xd2, 'conv.u1'], [0xd3, 'conv.i'],
  [0xd4, 'conv.ovf.i'], [0xd5, 'conv.ovf.u'], [0xd6, 'add.ovf'], [0xd7, 'add.ovf.un'], [0xd8, 'mul.ovf'],
  [0xd9, 'mul.ovf.un'], [0xda, 'sub.ovf'], [0xdb, 'sub.ovf.un'], [0xdc, 'endfinally'], [0xdf, 'stind.i'],
  [0xe0, 'conv.u'], [0x100, 'arglist'], [0x101, 'ceq'], [0x102, 'cgt'], [0x103, 'cgt.un'], [0x104, 'clt'],
  [0x105, 'clt.un'], [0x10f, 'localloc'], [0x111, 'endfilter'], [0x117, 'cpblk'], [0x118, 'initblk'],
  [0x11a, 'rethrow'], [0x11d, 'refanytype'],
]; // prettier-ignore
for (const [raw, name] of simple) def(raw, name);

for (let i = 0; i < 4; i++) {
  def(0x02 + i, `ldarg.${i}`, 'none', Op.Ldarg, i);
  def(0x06 + i, `ldloc.${i}`, 'none', Op.Ldloc, i);
  def(0x0a + i, `stloc.${i}`, 'none', Op.Stloc, i);
}
def(0x0e, 'ldarg.s', 'u8', Op.Ldarg);
def(0x0f, 'ldarga.s', 'u8', Op.Ldarga);
def(0x10, 'starg.s', 'u8', Op.Starg);
def(0x11, 'ldloc.s', 'u8', Op.Ldloc);
def(0x12, 'ldloca.s', 'u8', Op.Ldloca);
def(0x13, 'stloc.s', 'u8', Op.Stloc);
def(0x109, 'ldarg', 'u16');
def(0x10a, 'ldarga', 'u16');
def(0x10b, 'starg', 'u16');
def(0x10c, 'ldloc', 'u16');
def(0x10d, 'ldloca', 'u16');
def(0x10e, 'stloc', 'u16');
def(0x15, 'ldc.i4.m1', 'none', Op.Ldc4, -1);
for (let i = 0; i <= 8; i++) def(0x16 + i, `ldc.i4.${i}`, 'none', Op.Ldc4, i);
def(0x1f, 'ldc.i4.s', 'i8', Op.Ldc4);
def(0x20, 'ldc.i4', 'i32');
def(0x21, 'ldc.i8', 'i64');
def(0x22, 'ldc.r4', 'r4');
def(0x23, 'ldc.r8', 'r8');
def(0x27, 'jmp', 'tok');
def(0x28, 'call', 'tok');
def(0x29, 'calli', 'sig');
const branches = [
  'br',
  'brfalse',
  'brtrue',
  'beq',
  'bge',
  'bgt',
  'ble',
  'blt',
  'bne.un',
  'bge.un',
  'bgt.un',
  'ble.un',
  'blt.un',
];
branches.forEach((n, i) => {
  def(0x2b + i, `${n}.s`, 'brs', 0x38 + i);
  def(0x38 + i, n, 'br');
});
def(0x45, 'switch', 'switch');
for (const [raw, name] of [
  [0x6f, 'callvirt'],
  [0x70, 'cpobj'],
  [0x71, 'ldobj'],
  [0x73, 'newobj'],
  [0x74, 'castclass'],
  [0x75, 'isinst'],
  [0x79, 'unbox'],
  [0x7b, 'ldfld'],
  [0x7c, 'ldflda'],
  [0x7d, 'stfld'],
  [0x7e, 'ldsfld'],
  [0x7f, 'ldsflda'],
  [0x80, 'stsfld'],
  [0x81, 'stobj'],
  [0x8c, 'box'],
  [0x8d, 'newarr'],
  [0x8f, 'ldelema'],
  [0xa3, 'ldelem'],
  [0xa4, 'stelem'],
  [0xa5, 'unbox.any'],
  [0xc2, 'refanyval'],
  [0xc6, 'mkrefany'],
  [0xd0, 'ldtoken'],
  [0x106, 'ldftn'],
  [0x107, 'ldvirtftn'],
  [0x115, 'initobj'],
  [0x11c, 'sizeof'],
] as [number, string][])
  def(raw, name, 'tok');
def(0x72, 'ldstr', 'tok');
def(0xdd, 'leave', 'br');
def(0xde, 'leave.s', 'brs', Op.Leave);
// Prefixes: the decoder attaches them to the next instruction.
def(0x112, 'unaligned.', 'u8');
def(0x113, 'volatile.');
def(0x114, 'tail.');
def(0x116, 'constrained.', 'tok');
def(0x119, 'no.', 'u8');
def(0x11e, 'readonly.');

export const PREFIX_UNALIGNED = 0x112;
export const PREFIX_VOLATILE = 0x113;
export const PREFIX_TAIL = 0x114;
export const PREFIX_CONSTRAINED = 0x116;
export const PREFIX_NO = 0x119;
export const PREFIX_READONLY = 0x11e;
