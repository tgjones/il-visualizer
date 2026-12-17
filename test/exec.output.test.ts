import { describe, expect, it } from 'vitest';
import { errorHead, loadProgram, OUTPUT_PROGRAMS, readExpected } from './helpers.ts';

describe('programs that print', () => {
  for (const name of OUTPUT_PROGRAMS) {
    for (const config of ['Debug', 'Release'] as const) {
      it(`${name} (${config}) matches dotnet`, () => {
        const { it, host, start } = loadProgram(name, config);
        start();
        it.run();
        const expected = readExpected(name, config);
        expect(host.text(1)).toBe(expected.stdout);
        expect(errorHead(host.text(2))).toBe(errorHead(expected.stderr ?? ''));
        expect(it.exitCode).toBe(expected.exitCode);
      }, 60_000);
    }
  }
});
