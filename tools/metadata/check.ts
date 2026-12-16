// Compares the metadata dump of the TypeScript reader with the dump of System.Reflection.Metadata (needs the .NET SDK
// and `npm run pack`). Default targets: CoreLib, System.Linq, System.Collections and every program of programs/.
// usage: node tools/metadata/check.ts [--record] [file.dll | file.dll.br ...]
// --record also writes metadata.txt (the SRM dump) beside each program DLL; test/pe.dump.test.ts compares with it.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { Assembly, EnumIndex } from '../../src/pe/index.ts';
import { dumpAssembly } from '../../src/pe/dump.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const packDir = join(root, 'pack');
const tmp = join(root, 'tools', 'metadata', '.build');
mkdirSync(tmp, { recursive: true });

const load = (path: string): Uint8Array => {
  const b = readFileSync(path);
  return new Uint8Array(path.endsWith('.br') ? brotliDecompressSync(b) : b);
};

const record = process.argv.includes('--record');
let targets = process.argv.slice(2).filter((a) => a !== '--record');
if (targets.length === 0) {
  targets = ['System.Private.CoreLib', 'System.Linq', 'System.Collections'].map((n) =>
    join(packDir, `${n}.dll.br`),
  );
  const programs = join(root, 'programs');
  for (const p of readdirSync(programs)) {
    for (const c of ['Debug', 'Release']) {
      const f = join(programs, p, 'dll', c, `${p}.dll`);
      if (existsSync(f)) targets.push(f);
    }
  }
}

const enums = new EnumIndex();
for (const f of readdirSync(packDir)) {
  if (f.endsWith('.dll.br')) enums.add(new Assembly(load(join(packDir, f))));
}

execFileSync(
  'dotnet',
  ['build', join(root, 'tools/metadata/dump/dump.csproj'), '-c', 'Release', '-v', 'q', '--nologo'],
  { stdio: 'inherit' },
);
const dumpDll = join(root, 'tools/metadata/dump/bin/Release/net11.0/dump.dll');

let failed = 0;
for (const t of targets) {
  const expected = execFileSync('dotnet', [dumpDll, t, packDir], {
    maxBuffer: 1 << 30,
    encoding: 'utf8',
  }).split('\n');
  expected.pop(); // trailing newline
  const actual = dumpAssembly(new Assembly(load(t)), enums);
  let diffs = 0;
  const n = Math.max(expected.length, actual.length);
  for (let i = 0; i < n; i++) {
    if (expected[i] !== actual[i]) {
      if (diffs++ < 5) console.log(`  line ${i + 1}\n    SRM: ${expected[i]}\n    TS : ${actual[i]}`);
    }
  }
  if (record && t.endsWith('.dll') && !t.startsWith(packDir))
    writeFileSync(join(dirname(t), 'metadata.txt'), expected.join('\n') + '\n');
  const name = t.split('/').slice(-4).join('/');
  if (diffs > 0) {
    failed++;
    writeFileSync(join(tmp, 'actual.txt'), actual.join('\n'));
    writeFileSync(join(tmp, 'expected.txt'), expected.join('\n'));
  }
  console.log(`${diffs === 0 ? 'ok  ' : 'FAIL'} ${name}: ${expected.length} lines, ${diffs} differ`);
}
process.exit(failed ? 1 : 0);
