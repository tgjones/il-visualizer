// Fills `public/` for the site: the library pack, and the examples (Debug DLLs and their standard input).
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'public');
if (!existsSync(join(root, 'pack', 'manifest.json')))
  throw new Error('The pack is missing. Run: npm run pack');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'examples'), { recursive: true });
cpSync(join(root, 'pack'), join(out, 'pack'), { recursive: true });

// Every recorded program for now; step 2's S5 picks the teaching examples.
const examples = readdirSync(join(root, 'programs'), { withFileTypes: true })
  .filter(
    (d) => d.isDirectory() && existsSync(join(root, 'programs', d.name, 'dll', 'Debug', `${d.name}.dll`)),
  )
  .map((d) => d.name)
  .sort((a, b) => (a === 'hello' ? -1 : b === 'hello' ? 1 : a.localeCompare(b)));
for (const name of examples) {
  const dir = join(root, 'programs', name);
  cpSync(join(dir, 'dll', 'Debug', `${name}.dll`), join(out, 'examples', `${name}.dll`));
  // An empty input when the program has none, so the page can always fetch it.
  if (existsSync(join(dir, 'input.txt'))) cpSync(join(dir, 'input.txt'), join(out, 'examples', `${name}.in`));
  else writeFileSync(join(out, 'examples', `${name}.in`), '');
}
writeFileSync(
  join(out, 'examples', 'examples.json'),
  JSON.stringify(examples.map((id) => ({ id, title: id }))) + '\n',
);
console.log(`site: ${examples.length} examples`);
