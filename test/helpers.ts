import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';

export const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const packDir = join(root, 'pack');
export const hasPack = existsSync(join(packDir, 'System.Private.CoreLib.dll.br'));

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
  exitCode: number;
  unhandledException: string | null;
}

export const readExpected = (name: string, config: 'Debug' | 'Release'): Expected =>
  JSON.parse(readFileSync(join(root, 'programs', name, `expected.${config}.json`), 'utf8'));
