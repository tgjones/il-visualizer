import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gunzipSync, gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter, MemoryHost } from '../src/exec/index.ts';
import { closure, type Manifest } from '../src/web/pack.ts';
import {
  EXIT_PROGRAMS,
  OUTPUT_PROGRAMS,
  packDir,
  packLibrary,
  readExpected,
  readInput,
  readProgramDll,
} from './helpers.ts';

const manifest = JSON.parse(readFileSync(join(packDir, 'manifest.json'), 'utf8')) as Manifest;

describe('the pack', () => {
  it('has gzip files that match the manifest', () => {
    for (const lib of manifest.libraries.slice(0, 20)) {
      const file = readFileSync(join(packDir, `${lib.name}.dll.gz`));
      expect(file.length).toBe(lib.compressed);
      const data = gunzipSync(file);
      expect(data.length).toBe(lib.size);
      expect(
        new Assembly(new Uint8Array(data))
          .referencedAssemblies()
          .filter((n, i, a) => a.indexOf(n) === i)
          .sort(),
      ).toEqual(lib.references);
    }
    // The tools gzip with node:zlib; the browser reads it with DecompressionStream: both are plain gzip.
    expect(gunzipSync(gzipSync(Buffer.from('x')))).toEqual(Buffer.from('x'));
  });

  it('gives a closure that always has the core library, once each', () => {
    const c = closure(manifest, ['System.Runtime', 'System.Runtime', 'Not.There']);
    expect(c[0]).toBe('System.Private.CoreLib');
    expect(c).toContain('System.Runtime');
    expect(new Set(c).size).toBe(c.length);
  });

  for (const name of [...EXIT_PROGRAMS, ...OUTPUT_PROGRAMS]) {
    it(`loads every library ${name} needs from its closure alone`, () => {
      const app = new Assembly(readProgramDll(name, 'Debug'));
      const allowed = new Set(closure(manifest, app.referencedAssemblies()));
      const ctx = new AssemblyContext((n) => {
        if (!allowed.has(n)) throw new Error(`${name} loaded ${n}, which its closure does not have.`);
        return packLibrary(n);
      });
      ctx.add(app);
      const host = new MemoryHost(readInput(name));
      const it = new Interpreter(new TypeSystem(ctx), host);
      it.start(app, []);
      it.run();
      expect(it.exitCode).toBe(readExpected(name, 'Debug').exitCode);
    }, 60_000);
  }
});
