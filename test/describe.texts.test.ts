import { describe, expect, it } from 'vitest';
import { OPCODES } from '../src/exec/index.ts';
import { textOf, textedOps } from '../src/describe/index.ts';

const isPrefix = (name: string): boolean => name.endsWith('.') && name !== 'ret.';

describe('opcode texts', () => {
  const decoded = new Map<number, string>();
  for (const info of OPCODES.values()) if (!isPrefix(info.name)) decoded.set(info.op, info.name);

  it('give every opcode of the decoder a title, an explanation and pseudo-code', () => {
    const missing: string[] = [];
    for (const [op, name] of decoded) {
      const t = textOf(op);
      if (
        !t.title.trim() ||
        t.explanation.trim().length < 20 ||
        !t.pseudo.trim() ||
        t.title === 'Instruction'
      )
        missing.push(name);
    }
    expect(missing).toEqual([]);
  });

  it('have no text for an opcode the decoder does not know', () => {
    expect(textedOps().filter((op) => !decoded.has(op))).toEqual([]);
  });

  it('say different things for different opcodes', () => {
    const seen = new Map<string, string>();
    const same: string[] = [];
    for (const [op, name] of decoded) {
      const key = textOf(op).title;
      if (seen.has(key)) same.push(`${seen.get(key)} and ${name}`);
      seen.set(key, name);
    }
    expect(same).toEqual([]);
  });
});
