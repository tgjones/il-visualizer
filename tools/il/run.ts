// `npm run il -- app.dll [args]`: runs a console program in the interpreter. It prints what `dotnet app.dll` prints and
// ends with the same exit code. When the interpreter has to stop (a feature it does not have), it says why, with the
// frames of the stack, on standard error, and the exit code is 1.
//   --stats    also print the number of instructions and the time
//   --gc=<n>   run the test collector after every n allocations (it moves every object)
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { Assembly, AssemblyContext } from '../../src/pe/index.ts';
import { TypeSystem } from '../../src/types/index.ts';
import { Interpreter, systemClock, type Host } from '../../src/exec/index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const argv = process.argv.slice(2);
const statsAt = argv.indexOf('--stats');
const stats = statsAt >= 0 && argv.splice(statsAt, 1).length > 0;
const gcAt = argv.findIndex((a) => a.startsWith('--gc='));
const gcEvery = gcAt >= 0 ? Number(argv.splice(gcAt, 1)[0].slice(5)) : 0;
const [dll, ...args] = argv;
const app = new Assembly(new Uint8Array(readFileSync(dll)));
const ctx = new AssemblyContext((n) => {
  const f = join(root, 'pack', `${n}.dll.br`);
  return existsSync(f) ? new Uint8Array(brotliDecompressSync(readFileSync(f))) : undefined;
});
ctx.add(app);
const stdin = (): Uint8Array => {
  try {
    return new Uint8Array(readFileSync(0));
  } catch {
    return new Uint8Array(0);
  }
};
let input: Uint8Array | undefined;
const host: Host = {
  clock: systemClock,
  write: (fd, bytes) => void (fd === 2 ? process.stderr : process.stdout).write(bytes),
  read: (max) => {
    input ??= stdin();
    const r = input.subarray(0, max);
    input = input.subarray(max);
    return r;
  },
};
const it = new Interpreter(new TypeSystem(ctx), host);
const t0 = performance.now();
try {
  it.heap.gcEvery = gcEvery;
  it.start(app, args);
  it.run();
  if (stats)
    console.error(
      `exit ${it.exitCode} after ${it.steps} instructions, ${(performance.now() - t0).toFixed(0)} ms${gcEvery ? `, ${it.heap.collections} collections` : ''}`,
    );
  process.exitCode = it.exitCode;
} catch (e) {
  console.error(`stopped after ${it.steps} instructions: ${(e as Error).message}`);
  const frames = it.frames;
  const show = frames.length > 24 ? [...frames.slice(0, 6), null, ...frames.slice(-12)] : frames;
  for (const f of show) console.error(f ? `  ${f.method}` : '  ...');
  console.error(`  (${frames.length} frames)`);
  process.exitCode = 1;
}
