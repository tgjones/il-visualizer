import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const packDir = join(root, 'pack');
// The suite needs the library pack and fails without it, rather than skipping the tests that use it.
if (!existsSync(join(packDir, 'System.Private.CoreLib.dll.br'))) {
  throw new Error(`The library pack is missing at ${packDir}. Run: npm run pack (needs the .NET SDK)`);
}

export const readProgramDll = (name: string, config: 'Debug' | 'Release'): Uint8Array =>
  new Uint8Array(readFileSync(join(root, 'programs', name, 'dll', config, `${name}.dll`)));

/** Names of the programs that have been recorded. */
export const programNames = (): string[] =>
  readdirSync(join(root, 'programs'), { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, 'programs', d.name, 'dll')))
    .map((d) => d.name);

/** The bytes of a library of the pack (`npm run pack`), by simple name. */
export const packLibrary = (name: string): Uint8Array | undefined => {
  const f = join(packDir, `${name}.dll.br`);
  return existsSync(f) ? new Uint8Array(brotliDecompressSync(readFileSync(f))) : undefined;
};

export interface Expected {
  stdout: string;
  stderr?: string;
  exitCode: number;
  unhandledException: string | null;
}

export const readExpected = (name: string, config: 'Debug' | 'Release'): Expected =>
  JSON.parse(readFileSync(join(root, 'programs', name, `expected.${config}.json`), 'utf8'));

/** The standard input of a program: its `input.txt`, or nothing. */
export const readInput = (name: string): Uint8Array => {
  const f = join(root, 'programs', name, 'input.txt');
  return existsSync(f) ? new Uint8Array(readFileSync(f)) : new Uint8Array(0);
};
