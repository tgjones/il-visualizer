import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter } from '../src/exec/index.ts';
import { hasPack, packLibrary, readExpected, readProgramDll } from './helpers.ts';

/**
 * programs/ops runs arithmetic, conversions and comparisons over edge values. Its `Compute` method returns every
 * result as an int64; the program prints them, so the recorded output has them as text, one per line.
 */
describe.skipIf(!hasPack)('opcodes over edge values', () => {
  for (const config of ['Debug', 'Release'] as const) {
    it(`give the results of dotnet (${config})`, () => {
      const app = new Assembly(readProgramDll('ops', config));
      const ctx = new AssemblyContext(packLibrary);
      ctx.add(app);
      const ts = new TypeSystem(ctx);
      const interp = new Interpreter(ts);
      const compute = ts.findMethod(ts.loadByName('Program', [app]), 'Compute');
      const arr = interp.invoke(compute) as number;
      const got: string[] = [];
      for (let i = 0; i < interp.heap.arrayLength(arr); i++) {
        got.push(interp.mem.readI64(interp.heap.elementAddress(arr, i)).toString());
      }
      const want = readExpected('ops', config).stdout.trimEnd().split('\n');
      expect(got.length).toBe(want.length);
      const mismatches = got.flatMap((g, i) => (g === want[i] ? [] : [`#${i}: got ${g}, want ${want[i]}`]));
      expect(mismatches.slice(0, 12), `${mismatches.length} of ${got.length} results differ`).toEqual([]);
    });
  }
});
