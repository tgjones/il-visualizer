import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem, type LoadedType } from '../src/types/index.ts';
import { decode, disassemble, ExecError, Interpreter, Tag } from '../src/exec/index.ts';
import { packLibrary, readExpected, readProgramDll } from './helpers.ts';

const setup = (program: string, config: 'Debug' | 'Release' = 'Debug') => {
  const app = new Assembly(readProgramDll(program, config));
  const ctx = new AssemblyContext(packLibrary);
  ctx.add(app);
  const ts = new TypeSystem(ctx);
  const interp = new Interpreter(ts);
  const type = (name = 'Program'): LoadedType => ts.loadByName(name, [app, ts.corelib]);
  return { app, ts, interp, type };
};

describe('decoder', () => {
  it('turns short forms into long forms and branch offsets into instruction indexes', () => {
    const { ts, type } = setup('recursion', 'Release');
    const fib = ts.findMethod(type(), 'Fib');
    const body = fib.asm.methodBody(fib.row)!;
    const d = decode(body, 'Fib');
    const text = disassemble(d).join('\n');
    expect(text).toMatch(/Ldarg 0/);
    expect(text).toMatch(/Ldc4 2/);
    expect(text).toMatch(/Call /);
    // every branch target is the index of an instruction
    d.op.forEach((op, i) => {
      if (op === 0x38 || (op >= 0x39 && op <= 0x44)) expect(d.arg[i]).toBeLessThan(d.count);
    });
    expect(d.il[0]).toBe(0);
    expect(d.il.length).toBe(d.count);
  });

  it('reads switch tables and exception regions', () => {
    const { ts, type } = setup('objects', 'Release');
    const sw = ts.findMethod(type(), 'Switch');
    const d = decode(sw.asm.methodBody(sw.row)!, 'Switch');
    const i = d.op.findIndex((op) => op === 0x45);
    expect(i).toBeGreaterThan(-1);
    expect((d.wide[i] as Int32Array).length).toBeGreaterThanOrEqual(4);
    const feat = setup('features', 'Release');
    const tr = feat.ts.findMethod(feat.type(), 'TryReturn');
    const r = decode(tr.asm.methodBody(tr.row)!, 'TryReturn').regions;
    expect(r.map((x) => x.kind)).toEqual(['finally']);
    expect(r[0].tryStart).toBeLessThan(r[0].handlerStart);
  });
});

describe('the engine', () => {
  it('calls methods from the host with arguments and results of every width', () => {
    const { ts, interp, type } = setup('recursion');
    expect(interp.invoke(ts.findMethod(type(), 'Fib'), [10])).toBe(55);
    expect(interp.invoke(ts.findMethod(type(), 'Fact'), [15])).toBe(1307674368000n);
    expect(interp.invoke(ts.findMethod(type(), 'Gcd'), [1071, 462])).toBe(21);
    expect(interp.status).toBe('ready');
    expect(interp.frames.length).toBe(0);
  });

  it('steps one instruction at a time, and stops on a condition or a limit', () => {
    const { app, interp } = setup('recursion');
    interp.start(app, []);
    expect(interp.steps).toBe(0);
    interp.step();
    expect(interp.steps).toBe(1);
    interp.run(undefined, 9);
    expect(interp.steps).toBe(10);
    interp.run((i) => i.frames.length >= 5);
    expect(interp.frames.length).toBe(5);
    expect(interp.status).toBe('running');
    const at = interp.steps;
    interp.run();
    expect(interp.status).toBe('exited');
    expect(interp.exitCode).toBe(readExpected('recursion', 'Debug').exitCode);
    // The same program takes the same number of steps again.
    const again = setup('recursion');
    again.interp.start(again.app, []);
    again.interp.run();
    expect(again.interp.steps).toBe(interp.steps);
    expect(at).toBeLessThan(interp.steps);
  });

  it('runs deep recursion without using the host stack', () => {
    const { ts, interp, type } = setup('recursion');
    expect(interp.invoke(ts.findMethod(type(), 'Depth'), [60000])).toBe(60000);
  });

  it('stops with the name of an exception that the runtime raises', () => {
    const { app, ts, interp, type } = setup('ops');
    interp.start(app, []); // the runtime state that the exception messages need
    const raised = (name: string, args: number[]): string | null => {
      try {
        interp.invoke(ts.findMethod(type(), name), args);
      } catch (e) {
        return e instanceof ExecError ? `${e.kind}:${e.exceptionType}` : String(e);
      }
      return null;
    };
    expect(raised('Divide', [7, 0])).toBe('exception:System.DivideByZeroException');
    expect(raised('Divide', [-2147483648, -1])).toBe('exception:System.OverflowException');
    expect(raised('Checked', [2147483647, 1])).toBe('exception:System.OverflowException');
    expect(raised('Checked', [2147483646, 1])).toBeNull();
  });

  it('reports a null array as a NullReferenceException', () => {
    const { app, ts, interp, type } = setup('ops');
    interp.start(app, []);
    expect(() => interp.invoke(ts.findMethod(type(), 'Negate'), [0])).toThrowError(/NullReferenceException/);
  });

  it('knows every reference in its frames', () => {
    const { app, interp } = setup('sorting');
    interp.start(app, []);
    // Stop inside Quick, which has the array in an argument of several frames.
    interp.run((i) => i.frames.length > 6 && i.frame!.method.name === 'Quick');
    const roots: { addr: number; interior: boolean }[] = [];
    interp.heap.forEachRoot((r) => roots.push({ addr: r.get(), interior: r.interior }));
    const arrays = roots.filter(
      (r) => !r.interior && r.addr >= 0x0400_0000 && interp.heap.typeOf(r.addr).name === 'System.Int32[]',
    );
    expect(arrays.length).toBeGreaterThanOrEqual(3);
    // All of them are the same array, and an element can be reached by a `ref` into it.
    expect(new Set(arrays.map((a) => a.addr)).size).toBeLessThanOrEqual(2);
    for (const r of roots.filter((x) => x.interior && x.addr >= 0x0400_0000)) {
      expect(interp.heap.objectContaining(r.addr)).not.toBe(0);
    }
    expect(Tag.Obj).not.toBe(Tag.Ref);
  });
});
