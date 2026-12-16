import { ClrError, type EhRegion, type MethodBody } from '../pe/index.ts';
import {
  OPCODES,
  PREFIX_CONSTRAINED,
  PREFIX_NO,
  PREFIX_READONLY,
  PREFIX_TAIL,
  PREFIX_UNALIGNED,
  PREFIX_VOLATILE,
  OP_NAMES,
} from './opcodes.ts';

/** An exception region in instruction indexes: `[tryStart, tryEnd)` and `[handlerStart, handlerEnd)`. */
export interface Region {
  kind: EhRegion['kind'];
  tryStart: number;
  tryEnd: number;
  handlerStart: number;
  handlerEnd: number;
  catchToken: number;
  /** Filters: index of the first instruction of the filter code. */
  filterStart: number;
}

/**
 * A method body in a compact form, as parallel arrays. Operands that need the type system (types, methods, fields)
 * stay as tokens in `arg` and are resolved on the first execution of the instruction, into `res`.
 */
export interface Decoded {
  count: number;
  op: Uint16Array;
  /** The number operand: constants, local and argument indexes, tokens, branch targets (as instruction indexes). */
  arg: Int32Array;
  /** A second token: the type of a `constrained.` prefix, or 0. */
  constrained: Int32Array;
  /** Wide constants (`ldc.i8` as bigint, `ldc.r4`/`r8` as number) and switch targets (an `Int32Array`). */
  wide: unknown[];
  /** Operands resolved on first use, and the resolved type of a `constrained.` prefix. */
  res: unknown[];
  res2: unknown[];
  /** The IL offset of each instruction. */
  il: Int32Array;
  regions: Region[];
}

/** Decodes the IL of a method body. */
export function decode(body: MethodBody, name: string): Decoded {
  const code = body.code;
  const dv = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const ops: number[] = [];
  const args: number[] = [];
  const cons: number[] = [];
  const wide: unknown[] = [];
  const offsets: number[] = [];
  const branchFix: number[] = []; // instruction indexes whose arg is an IL offset to turn into an index
  const switchFix: number[] = [];
  let constrained = 0;
  let prefixStart = -1; // where the prefixes of the next instruction began: a branch may target them
  let p = 0;
  while (p < code.length) {
    const start = p;
    let raw = code[p++];
    if (raw === 0xfe) raw = 0x100 + code[p++];
    const info = OPCODES.get(raw);
    if (!info) {
      throw new ClrError(
        'BadImage',
        `Unknown opcode 0x${raw.toString(16)} at IL_${start.toString(16).padStart(4, '0')} of ${name}.`,
      );
    }
    let arg = info.imm ?? 0;
    let w: unknown = undefined;
    switch (info.operand) {
      case 'none':
        break;
      case 'i8':
        arg = dv.getInt8(p);
        p += 1;
        break;
      case 'u8':
        arg = code[p];
        p += 1;
        break;
      case 'u16':
        arg = dv.getUint16(p, true);
        p += 2;
        break;
      case 'i32':
      case 'tok':
      case 'sig':
        arg = dv.getInt32(p, true);
        p += 4;
        break;
      case 'i64':
        w = dv.getBigInt64(p, true);
        p += 8;
        break;
      case 'r4':
        w = dv.getFloat32(p, true);
        p += 4;
        break;
      case 'r8':
        w = dv.getFloat64(p, true);
        p += 8;
        break;
      case 'brs':
        arg = dv.getInt8(p);
        p += 1;
        arg += p;
        branchFix.push(ops.length);
        break;
      case 'br':
        arg = dv.getInt32(p, true);
        p += 4;
        arg += p;
        branchFix.push(ops.length);
        break;
      case 'switch': {
        const n = dv.getUint32(p, true);
        p += 4;
        const targets = new Int32Array(n);
        const base = p + 4 * n;
        for (let i = 0; i < n; i++) targets[i] = dv.getInt32(p + 4 * i, true) + base;
        p = base;
        w = targets;
        switchFix.push(ops.length);
        break;
      }
    }
    if (
      raw === PREFIX_UNALIGNED ||
      raw === PREFIX_VOLATILE ||
      raw === PREFIX_TAIL ||
      raw === PREFIX_NO ||
      raw === PREFIX_READONLY
    ) {
      if (prefixStart < 0) prefixStart = start;
      continue; // no effect in this interpreter
    }
    if (raw === PREFIX_CONSTRAINED) {
      constrained = arg;
      if (prefixStart < 0) prefixStart = start;
      continue;
    }
    offsets.push(prefixStart >= 0 ? prefixStart : start);
    prefixStart = -1;
    ops.push(info.op);
    args.push(arg);
    cons.push(constrained);
    constrained = 0;
    wide.push(w);
  }
  const indexAt = new Map<number, number>();
  offsets.forEach((o, i) => indexAt.set(o, i));
  const at = (ilOffset: number): number => {
    const i = indexAt.get(ilOffset);
    if (i === undefined)
      throw new ClrError('BadImage', `Branch into the middle of an instruction in ${name}.`);
    return i;
  };
  for (const i of branchFix) args[i] = at(args[i]);
  for (const i of switchFix) {
    const t = wide[i] as Int32Array;
    for (let k = 0; k < t.length; k++) t[k] = at(t[k]);
  }
  const end = (ilOffset: number): number => (ilOffset >= code.length ? ops.length : at(ilOffset));
  const regions: Region[] = body.eh.map((e) => ({
    kind: e.kind,
    tryStart: at(e.tryOffset),
    tryEnd: end(e.tryOffset + e.tryLength),
    handlerStart: at(e.handlerOffset),
    handlerEnd: end(e.handlerOffset + e.handlerLength),
    catchToken: e.catchToken,
    filterStart: e.kind === 'filter' ? at(e.filterOffset) : -1,
  }));
  return {
    count: ops.length,
    op: Uint16Array.from(ops),
    arg: Int32Array.from(args),
    constrained: Int32Array.from(cons),
    wide,
    res: new Array(ops.length).fill(undefined),
    res2: new Array(ops.length).fill(undefined),
    il: Int32Array.from(offsets),
    regions,
  };
}

/** A readable listing, for debugging and tests. */
export function disassemble(d: Decoded): string[] {
  return Array.from({ length: d.count }, (_, i) => {
    const w = d.wide[i];
    const operand = w === undefined ? d.arg[i] : w instanceof Int32Array ? `[${w.join(',')}]` : String(w);
    return `${i}: IL_${d.il[i].toString(16).padStart(4, '0')} ${OP_NAMES.get(d.op[i]) ?? d.op[i].toString(16)} ${operand}`;
  });
}
