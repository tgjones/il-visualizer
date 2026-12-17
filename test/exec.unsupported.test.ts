import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { ExecError, Interpreter, MemoryHost } from '../src/exec/index.ts';
import { packLibrary, readProgramDll } from './helpers.ts';

/** What the program does with each argument that the interpreter does not support, and what the run says. */
const CASES: [string, RegExp][] = [
  [
    'thread',
    /^Threads are not supported: the program called System\.Threading\.Thread::\.ctor \(in P::Main\)\.$/,
  ],
  [
    'task',
    /^Tasks and async methods are not supported: the program called System\.Threading\.Tasks\.Task::Run \(in P::Main\)\.$/,
  ],
  [
    'async',
    /^Tasks and async methods are not supported: .*AsyncTaskMethodBuilder`1.*::Start \(in P::Work\)\.$/,
  ],
  ['pinvoke', /^P\/Invoke is not supported: the program called P::GetPid \(in P::Main\)\.$/],
  [
    'reflection',
    /^Reflection over members is not supported: the program called System\.Type::GetMethods \(in P::Main\)\.$/,
  ],
  [
    'invoke',
    /^Reflection over members is not supported: the program called System\.Type::GetMethod \(in P::Main\)\.$/,
  ],
];

describe('features that are not supported', () => {
  for (const [arg, message] of CASES) {
    it(`${arg} stops the run with a clear message`, () => {
      const app = new Assembly(readProgramDll('unsupported', 'Release'));
      const ctx = new AssemblyContext(packLibrary);
      ctx.add(app);
      const host = new MemoryHost();
      const it = new Interpreter(new TypeSystem(ctx), host);
      it.start(app, [arg]);
      let error: unknown;
      try {
        it.run();
      } catch (e) {
        error = e;
      }
      expect(error).toBeInstanceOf(ExecError);
      expect((error as ExecError).kind).toBe('unsupported');
      expect((error as ExecError).message).toMatch(message);
      expect(host.text(1)).toBe('');
    });
  }

  it('lets the program run when it asks for none of them', () => {
    const app = new Assembly(readProgramDll('unsupported', 'Release'));
    const ctx = new AssemblyContext(packLibrary);
    ctx.add(app);
    const it = new Interpreter(new TypeSystem(ctx), new MemoryHost());
    it.start(app, []);
    it.run();
    expect(it.exitCode).toBe(0);
  });
});
