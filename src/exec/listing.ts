import { Table, tokenRow, tokenTable, type Assembly } from '../pe/index.ts';
import type { MethodInfo, TypeSystem } from '../types/index.ts';
import type { Decoded } from './decode.ts';
import { OPCODES } from './opcodes.ts';

/** The name that an IL token stands for in the context of a method: a type, a member, a field or a string. */
export function operandName(ts: TypeSystem, m: MethodInfo, tok: number): string {
  tok >>>= 0;
  const ctx = { typeArgs: m.owner.typeArgs, methodArgs: m.typeArgs };
  try {
    switch (tokenTable(tok)) {
      case Table.MethodDef:
      case Table.MemberRef:
      case Table.MethodSpec:
        try {
          return String(ts.resolveMethod(m.asm, tok, ctx));
        } catch {
          return `member 0x${tok.toString(16)}`;
        }
      case Table.Field:
        return String(ts.resolveField(m.asm, tok, ctx).name);
      case 0x70:
        return JSON.stringify(userString(m.asm, tok));
      default:
        return ts.fromToken(m.asm, tok, ctx).name;
    }
  } catch (e) {
    return `?${(e as Error).message}`;
  }
}

const userString = (asm: Assembly, tok: number): string => asm.md.userString(tokenRow(tok));

/** One instruction of a method, as the IL pane shows it. */
export interface ListingLine {
  /** The IL offset of the instruction. */
  il: number;
  /** The mnemonic. */
  op: string;
  /** The operand as text: a label, a number, a name or the labels of a `switch`; empty when there is none. */
  operand: string;
}

const label = (d: Decoded, i: number): string =>
  i < d.count ? `IL_${d.il[i].toString(16).padStart(4, '0')}` : 'IL_end';

/**
 * The IL of a method as lines, in the canonical form of the decoder (`ldloc.0` is `ldloc 0`, `br.s` is `br`), with
 * labels for branch targets and names for tokens. A `constrained.` prefix is shown at the end of its instruction.
 */
export function listMethod(ts: TypeSystem, m: MethodInfo, d: Decoded): ListingLine[] {
  return Array.from({ length: d.count }, (_, i) => {
    const info = OPCODES.get(d.op[i])!;
    const w = d.wide[i];
    let operand = '';
    switch (info.operand) {
      case 'none':
        break;
      case 'brs':
      case 'br':
        operand = label(d, d.arg[i]);
        break;
      case 'switch':
        operand = `(${[...(w as Int32Array)].map((t) => label(d, t)).join(', ')})`;
        break;
      case 'sig':
        operand = 'signature';
        break;
      case 'tok':
        operand = operandName(ts, m, d.arg[i]);
        if (d.constrained[i]) operand += ` [constrained ${operandName(ts, m, d.constrained[i])}]`;
        break;
      case 'i64':
      case 'r4':
      case 'r8':
        operand = String(w);
        break;
      default:
        operand = String(d.arg[i]);
    }
    return { il: d.il[i], op: info.name, operand };
  });
}
