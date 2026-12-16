import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import {
  Assembly,
  AssemblyContext,
  ClrError,
  EnumIndex,
  Table,
  makeToken,
  parseMethodSig,
  formatMethodSig,
  BlobReader,
  formatType,
} from '../src/pe/index.ts';
import { dumpAssembly as dump } from '../src/pe/dump.ts';
import { hasPack, packLibrary, programNames, readProgramDll, root } from './helpers.ts';

const hello = (config: 'Debug' | 'Release' = 'Release') => readProgramDll('hello', config);

describe('metadata dump matches System.Reflection.Metadata', () => {
  for (const name of programNames()) {
    for (const config of ['Debug', 'Release'] as const) {
      test(`${name} ${config}`, () => {
        const enums = new EnumIndex();
        enums.set('System.Diagnostics.DebuggableAttribute+DebuggingModes', 'Int32');
        enums.set('System.Diagnostics.DebuggerBrowsableState', 'Int32');
        const expected = readFileSync(join(root, 'programs', name, 'dll', config, 'metadata.txt'), 'utf8')
          .trimEnd()
          .split('\n');
        expect(dump(new Assembly(readProgramDll(name, config)), enums)).toEqual(expected);
      });
    }
  }
});

describe('assembly', () => {
  test('entry point is Main', () => {
    const a = new Assembly(hello());
    expect(a.name).toBe('hello');
    const ep = a.entryPoint;
    expect(ep >>> 24).toBe(Table.MethodDef);
    const row = ep & 0xffffff;
    expect(a.md.string(Table.MethodDef, row, 'Name')).toMatch(/Main|<Main>\$/);
    expect(a.methodBody(row)!.code.length).toBeGreaterThan(0);
  });

  test('strings of the program come from the #US heap', () => {
    // `ldstr` is 0x72 followed by a token 0x70xxxxxx.
    const a = new Assembly(hello());
    const body = a.methodBody(a.entryPoint & 0xffffff)!;
    const i = body.code.indexOf(0x72);
    const token = new DataView(body.code.buffer, body.code.byteOffset).getUint32(i + 1, true);
    expect(a.md.userString(token & 0xffffff)).toBe('Hello');
  });
});

describe('signatures', () => {
  test('format a generic method with a vararg sentinel and an array', () => {
    // [vararg] void M(int, ...int[,]) is not valid C#, but the reader must handle it.
    const blob = Uint8Array.of(0x05, 2, 0x01, 0x08, 0x41, 0x14, 0x08, 2, 0, 0);
    const s = parseMethodSig(blob);
    expect(formatMethodSig(s)).toBe('[cc=5] Void(Int32,...,Int32[2;;])');
  });

  test('signed lower bounds', () => {
    // 1 -> encoded 2; -1 -> encoded 0x7f (7-bit); 0 -> 0
    expect(new BlobReader(Uint8Array.of(0x02)).signedCompressed()).toBe(1);
    expect(new BlobReader(Uint8Array.of(0x7f)).signedCompressed()).toBe(-1);
    expect(new BlobReader(Uint8Array.of(0x00)).signedCompressed()).toBe(0);
    expect(formatType(new BlobReader(Uint8Array.of(0x1d, 0x1c)).type())).toBe('Object[]');
  });
});

describe('errors', () => {
  const patched = (edit: (b: Uint8Array, v: DataView, cli: number) => void): Uint8Array => {
    const b = hello().slice();
    const v = new DataView(b.buffer);
    const pe = v.getUint32(0x3c, true);
    const opt = pe + 24;
    const dd = opt + (v.getUint16(opt, true) === 0x20b ? 112 : 96);
    const cliRva = v.getUint32(dd + 14 * 8, true);
    const a = new Assembly(hello()); // to translate the RVA
    edit(b, v, a.image.rvaToOffset(cliRva));
    return b;
  };
  const code = (f: () => unknown): string => {
    try {
      f();
    } catch (e) {
      if (e instanceof ClrError) return e.code;
      throw e;
    }
    return 'none';
  };

  test('a native launcher has no CLI header', () => {
    const b = patched((_b, v) => {
      const pe = v.getUint32(0x3c, true);
      const dd = pe + 24 + (v.getUint16(pe + 24, true) === 0x20b ? 112 : 96);
      v.setUint32(dd + 14 * 8, 0, true);
      v.setUint32(dd + 14 * 8 + 4, 0, true);
    });
    expect(code(() => new Assembly(b))).toBe('NativeLauncher');
  });

  test('not a PE file', () => {
    expect(code(() => new Assembly(new Uint8Array(100)))).toBe('BadImage');
  });

  test('mixed mode: IL-only flag clear', () => {
    const b = patched((_b, v, cli) => v.setUint32(cli + 16, v.getUint32(cli + 16, true) & ~1, true));
    expect(code(() => new Assembly(b))).toBe('MixedMode');
  });

  test('a library has no entry point', () => {
    const b = patched((_b, v, cli) => v.setUint32(cli + 20, 0, true));
    const a = new Assembly(b);
    expect(a.entryPoint).toBe(0);
    expect(code(() => a.checkRunnable())).toBe('NoEntryPoint');
  });

  test('.NET Framework: reference to mscorlib', () => {
    const b = hello().slice();
    // Rename the reference "System.Runtime" to "mscorlib": the string heap entry is NUL-terminated.
    const text = new TextDecoder('latin1').decode(b);
    const at = text.indexOf('System.Runtime\0');
    expect(at).toBeGreaterThan(0);
    b.set(new TextEncoder().encode('mscorlib\0'), at);
    expect(code(() => new Assembly(b).checkRunnable())).toBe('NetFramework');
  });

  test('missing dependencies are listed', () => {
    const ctx = new AssemblyContext(() => undefined);
    const a = new Assembly(hello());
    expect(ctx.missingDependencies(a)).toContain('System.Runtime');
    expect(code(() => ctx.getAssembly('System.Runtime'))).toBe('MissingDependency');
  });
});

describe.skipIf(!hasPack)('resolving references with the library pack', () => {
  const ctx = () => new AssemblyContext((n) => packLibrary(n));

  test('System.Object, referenced through System.Runtime, is a type of CoreLib', () => {
    const c = ctx();
    const a = new Assembly(hello('Debug'));
    c.add(a);
    expect(c.missingDependencies(a)).toEqual([]);
    let found = false;
    for (let i = 1; i <= a.md.rows(Table.TypeRef); i++) {
      if (a.md.string(Table.TypeRef, i, 'Name') !== 'Object') continue;
      const r = c.resolveType(a, makeToken(Table.TypeRef, i));
      expect(r.assembly.name).toBe('System.Private.CoreLib');
      expect(r.assembly.typeName(makeToken(Table.TypeDef, r.row))).toBe('System.Object');
      found = true;
    }
    expect(found).toBe(true);
  });

  test('nested types resolve through their enclosing type', () => {
    const c = ctx();
    const core = c.getAssembly('System.Private.CoreLib');
    const list = core.findType('System.Collections.Generic', 'List`1');
    expect(list).toBeGreaterThan(0);
    const enumerator = core.findNestedType(list, 'Enumerator');
    expect(core.typeName(makeToken(Table.TypeDef, enumerator))).toBe(
      'System.Collections.Generic.List`1+Enumerator',
    );
  });
});
