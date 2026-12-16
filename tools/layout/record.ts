// Records the field layout that the real runtime chooses for the types of programs/types (needs the .NET SDK):
// programs/types/layouts.json, which test/types.layout.test.ts compares with. Run `npm run record` first.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
execFileSync(
  'dotnet',
  ['build', join(root, 'tools/layout/layout.csproj'), '-c', 'Release', '-v', 'q', '--nologo'],
  {
    stdio: 'inherit',
  },
);
const out = execFileSync(
  'dotnet',
  [
    join(root, 'tools/layout/bin/Release/net11.0/layout.dll'),
    join(root, 'programs/types/dll/Debug/types.dll'),
  ],
  { encoding: 'utf8', maxBuffer: 1 << 26 },
);
writeFileSync(join(root, 'programs/types/layouts.json'), out);
console.log(`recorded ${JSON.parse(out).length} layouts`);
