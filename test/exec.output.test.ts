import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter, MemoryHost } from '../src/exec/index.ts';
import { packLibrary, readExpected, readInput, readProgramDll } from './helpers.ts';

/** Programs that print through the real `Console`: output and exit code must match `dotnet`. */
const PROGRAMS = [
  'hello',
  'lists',
  'dictionary',
  'linq',
  'strings',
  'input',
  'exceptions',
  'unhandled',
  'initfail',
  'exceptions2',
  'stackoverflow',
  'numbers',
  'modern',
  'clock',
  'mathfn',
  'breadth',
  'activator',
  'threads',
  'typenames',
  'structs',
  'clones',
  'mathreal',
];

/** The report of an unhandled exception up to its stack trace: the type, the message and the inner exceptions. */
const errorHead = (text: string): string =>
  text
    .split('\n')
    .filter((l, i, all) => !/^(\s+(at |---)|Repeated |-{5,})/.test(l) && l !== '' && all.indexOf(l) === i)
    .join('\n');

describe('programs that print', () => {
  for (const name of PROGRAMS) {
    for (const config of ['Debug', 'Release'] as const) {
      it(`${name} (${config}) matches dotnet`, () => {
        const app = new Assembly(readProgramDll(name, config));
        const ctx = new AssemblyContext(packLibrary);
        ctx.add(app);
        const host = new MemoryHost(readInput(name));
        const it = new Interpreter(new TypeSystem(ctx), host);
        it.start(app, []);
        it.run();
        const expected = readExpected(name, config);
        expect(host.text(1)).toBe(expected.stdout);
        expect(errorHead(host.text(2))).toBe(errorHead(expected.stderr ?? ''));
        expect(it.exitCode).toBe(expected.exitCode);
      }, 60_000);
    }
  }
});
