import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter } from '../src/exec/index.ts';
import { hasPack, packLibrary, readExpected, readProgramDll } from './helpers.ts';

/** Programs that return an exit code and print nothing, so they need no Console. */
const PROGRAMS = ['recursion', 'sorting', 'objects', 'delegates', 'features'];

describe.skipIf(!hasPack)('programs that return an exit code', () => {
  for (const name of PROGRAMS) {
    for (const config of ['Debug', 'Release'] as const) {
      it(`${name} (${config}) matches dotnet`, () => {
        const app = new Assembly(readProgramDll(name, config));
        const ctx = new AssemblyContext(packLibrary);
        ctx.add(app);
        const it = new Interpreter(new TypeSystem(ctx));
        it.start(app, []);
        it.run();
        expect(it.status).toBe('exited');
        expect(it.exitCode).toBe(readExpected(name, config).exitCode);
      });
    }
  }
});
