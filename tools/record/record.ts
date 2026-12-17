// Builds each program of programs/ in Debug and Release, runs it with real `dotnet` (invariant globalization) and
// records stdout, exit code and unhandled exception type in programs/<name>/expected.<config>.json.
// The built DLLs go to programs/<name>/dll/<config>/ and are committed with the results.
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { constants } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const programs = join(root, 'programs');
const only = process.argv.slice(2);
const names = readdirSync(programs, { withFileTypes: true })
  .filter((d) => d.isDirectory() && existsSync(join(programs, d.name, `${d.name}.csproj`)))
  .map((d) => d.name)
  .filter((n) => only.length === 0 || only.includes(n));

for (const name of names) {
  for (const config of ['Debug', 'Release']) {
    const dir = join(programs, name);
    const tmp = join(root, 'tools', 'record', '.build', name, config);
    rmSync(tmp, { recursive: true, force: true });
    // Folders left in the program by an earlier build make the next one compile its generated files twice.
    for (const d of ['bin', 'obj']) rmSync(join(dir, d), { recursive: true, force: true });
    const b = spawnSync(
      'dotnet',
      [
        'build',
        join(dir, `${name}.csproj`),
        '-c',
        config,
        '-o',
        tmp,
        '--nologo',
        '-v',
        'q',
        `-p:BaseIntermediateOutputPath=${join(root, 'tools', 'record', '.build', 'obj', name)}/`,
      ],
      { encoding: 'utf8' },
    );
    if (b.status !== 0) throw new Error(`build of ${name} (${config}) failed:\n${b.stdout}${b.stderr}`);
    const dllDir = join(dir, 'dll', config);
    rmSync(dllDir, { recursive: true, force: true });
    mkdirSync(dllDir, { recursive: true });
    for (const f of [`${name}.dll`, `${name}.runtimeconfig.json`, `${name}.deps.json`])
      cpSync(join(tmp, f), join(dllDir, f));
    // `input.txt` beside the program is its standard input.
    const inputFile = join(dir, 'input.txt');
    const r = spawnSync('dotnet', [join(dllDir, `${name}.dll`)], {
      input: existsSync(inputFile) ? readFileSync(inputFile) : '',
      encoding: 'utf8',
      env: {
        PATH: process.env.PATH ?? '',
        DOTNET_SYSTEM_GLOBALIZATION_INVARIANT: '1',
        DOTNET_CLI_TELEMETRY_OPTOUT: '1',
      },
    });
    const m = /^Unhandled exception\. ([\w.+`]+)/m.exec(r.stderr);
    const result = {
      stdout: r.stdout,
      stderr: r.stderr,
      // A program that aborts (an unhandled exception) is killed by a signal: its code is 128 plus the signal.
      exitCode: r.status ?? 128 + (constants.signals[r.signal as keyof typeof constants.signals] ?? 0),
      unhandledException: m ? m[1] : null,
    };
    writeFileSync(join(dir, `expected.${config}.json`), JSON.stringify(result, null, 2) + '\n');
    console.log(`${name} ${config}: exit ${result.exitCode}`);
  }
}
