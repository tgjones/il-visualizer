import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem } from '../src/types/index.ts';
import { Interpreter, MemoryHost } from '../src/exec/index.ts';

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

/** Programs that return an exit code and print nothing, so they need no Console. */
export const EXIT_PROGRAMS = ['recursion', 'sorting', 'objects', 'delegates', 'features'];

/** Programs that print through the real `Console`: output and exit code must match `dotnet`. */
export const OUTPUT_PROGRAMS = [
  'hello',
  'lists',
  'dictionary',
  'linq',
  'strings',
  'input',
  'exceptions',
  'unhandled',
  'initfail',
  'exceptions2',
  'stackoverflow',
  'numbers',
  'modern',
  'clock',
  'mathfn',
  'breadth',
  'activator',
  'threads',
  'typenames',
  'structs',
  'clones',
  'mathreal',
];

/** A program ready to run, with its input, its output in `host` and the interpreter that holds it. */
export const loadProgram = (
  name: string,
  config: 'Debug' | 'Release',
  args: string[] = [],
): { it: Interpreter; host: MemoryHost; app: Assembly; start: () => void } => {
  const app = new Assembly(readProgramDll(name, config));
  const ctx = new AssemblyContext(packLibrary);
  ctx.add(app);
  const host = new MemoryHost(readInput(name));
  const it = new Interpreter(new TypeSystem(ctx), host);
  return { it, host, app, start: () => it.start(app, args) };
};

/** The report of an unhandled exception up to its stack trace: the type, the message and the inner exceptions. */
export const errorHead = (text: string): string =>
  text
    .split('\n')
    .filter((l, i, all) => !/^(\s+(at |---)|Repeated |-{5,})/.test(l) && l !== '' && all.indexOf(l) === i)
    .join('\n');
