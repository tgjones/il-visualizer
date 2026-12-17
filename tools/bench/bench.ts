// Measures what the M4 gate asks about, on the programs of programs/ (Release builds). Run `npm run bench`.
//   - loading the library pack, and the time from the loaded pack to the first instruction of the program
//   - the extra time of the first Console.WriteLine
//   - the time of the LINQ and collection programs at full speed
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { Assembly, AssemblyContext } from '../../src/pe/index.ts';
import { TypeSystem } from '../../src/types/index.ts';
import { Interpreter, MemoryHost, NATIVES } from '../../src/exec/index.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const now = (): number => performance.now();

let loadMs = 0;
const library = (n: string): Uint8Array | undefined => {
  const f = join(root, 'pack', `${n}.dll.br`);
  if (!existsSync(f)) return undefined;
  const t = now();
  const b = new Uint8Array(brotliDecompressSync(readFileSync(f)));
  loadMs += now() - t;
  return b;
};

function run(name: string, input = new Uint8Array(0)): { setup: number; run: number; steps: number } {
  const app = new Assembly(
    new Uint8Array(readFileSync(join(root, 'programs', name, 'dll', 'Release', `${name}.dll`))),
  );
  const t0 = now();
  const ctx = new AssemblyContext(library);
  ctx.add(app);
  const it = new Interpreter(new TypeSystem(ctx), new MemoryHost(input));
  it.start(app, []);
  const t1 = now();
  const startSteps = it.steps;
  it.run();
  const t2 = now();
  return { setup: t1 - t0, run: t2 - t1, steps: it.steps - startSteps };
}

const fmt = (ms: number): string => `${ms.toFixed(0)} ms`;
run('hello'); // warm up the JIT of this process
for (const name of ['recursion', 'hello', 'lists', 'dictionary', 'linq', 'strings']) {
  loadMs = 0;
  const r = run(name);
  console.log(
    `${name.padEnd(12)} setup ${fmt(r.setup)} (of which decompressing ${fmt(loadMs)}), run ${fmt(r.run)}, ${r.steps} instructions, ${(((r.steps / r.run) * 1000) / 1e6).toFixed(1)} M/s`,
  );
}
const counts = { overrides: 0, intrinsics: 0, natives: 0 };
for (const [, e] of NATIVES) {
  if (e.override) counts.overrides++;
  else if (e.intrinsic) counts.intrinsics++;
  else counts.natives++;
}
console.log(counts, 'entries', NATIVES.size);
