// Fills `public/` for the site: the library pack, and the examples (Debug DLLs and their standard input).
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const out = join(root, 'public');
if (!existsSync(join(root, 'pack', 'manifest.json')))
  throw new Error('The pack is missing. Run: npm run pack');
rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, 'examples'), { recursive: true });
cpSync(join(root, 'pack'), join(out, 'pack'), { recursive: true });

// The teaching examples, in the order of the picker; the first is the default.
const list = JSON.parse(readFileSync(join(root, 'programs', 'examples.json'), 'utf8')) as {
  id: string;
  title: string;
}[];
const examples = list.map((e) => e.id);
for (const name of examples)
  if (!existsSync(join(root, 'programs', name, 'dll', 'Debug', `${name}.dll`)))
    throw new Error(`Example ${name} is not recorded. Run: npm run record -- ${name}`);
for (const name of examples) {
  const dir = join(root, 'programs', name);
  cpSync(join(dir, 'dll', 'Debug', `${name}.dll`), join(out, 'examples', `${name}.dll`));
  // An empty input when the program has none, so the page can always fetch it.
  if (existsSync(join(dir, 'input.txt'))) cpSync(join(dir, 'input.txt'), join(out, 'examples', `${name}.in`));
  else writeFileSync(join(out, 'examples', `${name}.in`), '');
}
writeFileSync(
  join(out, 'examples', 'examples.json'),
  JSON.stringify(list) + '\n',
);
console.log(`site: ${examples.length} examples`);
