import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { hasPack, packLibrary, readProgramDll, root } from './helpers.ts';

interface Recorded {
  name: string;
  kind: 'class' | 'struct';
  size: number;
  fields: { name: string; offset: number | null }[];
}

const recorded: Recorded[] = JSON.parse(readFileSync(join(root, 'programs/types/layouts.json'), 'utf8'));

describe.skipIf(!hasPack)('type layout matches the real runtime', () => {
  const app = new Assembly(readProgramDll('types', 'Debug'));
  const ctx = new AssemblyContext(packLibrary);
  ctx.add(app);
  const ts = new TypeSystem(ctx);

  it.each(recorded.map((r) => [r.name, r] as const))('%s', (_name, r) => {
    const t = ts.loadByName(r.name, [app, ts.corelib, ctx.getAssembly('System.Collections')]);
    expect(t.kind).toBe(r.kind);
    const actual: Record<string, number> = {};
    for (const f of t.instanceFields) if (f.owner === t) actual[f.name] = f.offset;
    const expected: Record<string, number> = {};
    for (const f of r.fields) if (f.offset !== null) expected[f.name] = f.offset;
    expect(actual).toEqual(expected);
    expect(r.kind === 'class' ? t.instanceSize : t.size).toBe(r.size);
  });
});
