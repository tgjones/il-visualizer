import { describe, expect, it } from 'vitest';
import { EXIT_PROGRAMS, loadProgram, readExpected } from './helpers.ts';

describe('programs that return an exit code', () => {
  for (const name of EXIT_PROGRAMS) {
    for (const config of ['Debug', 'Release'] as const) {
      it(`${name} (${config}) matches dotnet`, () => {
        const { it, start } = loadProgram(name, config);
        start();
        it.run();
        expect(it.status).toBe('exited');
        expect(it.exitCode).toBe(readExpected(name, config).exitCode);
      });
    }
  }
});
