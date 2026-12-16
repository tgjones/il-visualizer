import { describe, expect, it } from 'vitest';
import { AssemblyContext, Table } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { hasPack, packLibrary } from './helpers.ts';

// Loads every type of the libraries a console program uses, builds its method table and resolves every interface
// method: nothing may throw. Generic types are instantiated over a class, a struct and a string.
describe.skipIf(!hasPack)('the type loader on whole libraries', () => {
  it('loads every type and builds every method table', () => {
    const ctx = new AssemblyContext(packLibrary);
    const ts = new TypeSystem(ctx);
    const failures: string[] = [];
    let loaded = 0;
    for (const name of ['System.Private.CoreLib', 'System.Linq', 'System.Collections', 'System.Console']) {
      const asm = ctx.getAssembly(name);
      for (let row = 1; row <= asm.md.rows(Table.TypeDef); row++) {
        const n = ts.genericParamCount(asm, row);
        const args =
          n === 0 ? [[]] : [ts.object, ts.primitive('Int32'), ts.string].map((a) => Array(n).fill(a));
        for (const a of args) {
          try {
            const t = ts.loadTypeDef(asm, row, a);
            void t.staticFields;
            ts.buildMethodTable(t);
            for (const m of t.methods) void m.signature;
            for (const i of t.interfaces)
              for (const im of i.methods) if (!im.isStatic) ts.resolveInterfaceMethod(t, im);
            loaded++;
          } catch (e) {
            failures.push(`${name} row ${row}: ${(e as Error).message}`);
          }
        }
      }
    }
    expect(failures).toEqual([]);
    expect(loaded).toBeGreaterThan(4000);
  });
});
