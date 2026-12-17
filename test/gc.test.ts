import { describe, expect, it } from 'vitest';
import { errorHead, EXIT_PROGRAMS, loadProgram, OUTPUT_PROGRAMS, readExpected } from './helpers.ts';

// The test collector moves every live object and fills the old space with junk. A program that still gives the output
// of `dotnet` has all its references found and updated: the roots are exact.
describe.each([1, 13])('test collector after every %i allocations', (every) => {
  for (const name of [...EXIT_PROGRAMS, ...OUTPUT_PROGRAMS]) {
    // Collecting at every allocation takes a while: Release is enough there.
    for (const config of every === 1 ? (['Release'] as const) : (['Debug', 'Release'] as const)) {
      it(`${name} (${config}) matches dotnet`, () => {
        const { it, host, start } = loadProgram(name, config);
        it.heap.gcEvery = every;
        start();
        it.run();
        const expected = readExpected(name, config);
        expect(host.text(1)).toBe(expected.stdout);
        expect(errorHead(host.text(2))).toBe(errorHead(expected.stderr ?? ''));
        expect(it.exitCode).toBe(expected.exitCode);
        expect(it.heap.collections).toBeGreaterThan(0);
      }, 120_000);
    }
  }
});
