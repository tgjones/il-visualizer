// Builds the library pack: every library of the pinned runtime pack, trimmed of native code only (all libraries
// rooted, so no managed code is removed), checked against the original, then gzip-compressed into pack/ (browsers decode gzip with `DecompressionStream`).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { Assembly } from '../../src/pe/index.ts';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..', '..');
const pinned = JSON.parse(readFileSync(join(root, 'tools', 'pinned.json'), 'utf8')) as {
  dotnet: string;
  rid: string;
  tfm: string;
};
const build = join(here, '.build');
const out = join(root, 'pack');

const runtimePack = join(
  process.env.NUGET_PACKAGES ?? join(homedir(), '.nuget', 'packages'),
  `microsoft.netcore.app.runtime.${pinned.rid}`,
  pinned.dotnet,
);
const libDir = join(runtimePack, 'runtimes', pinned.rid, 'lib', pinned.tfm);
if (!existsSync(libDir)) {
  // Download exactly the pinned runtime pack into the NuGet cache (a fresh machine, such as CI, does not have it).
  const fetch = join(here, '.build', 'fetch');
  mkdirSync(fetch, { recursive: true });
  writeFileSync(
    join(fetch, 'fetch.csproj'),
    `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup><TargetFramework>${pinned.tfm}</TargetFramework></PropertyGroup>
  <ItemGroup><PackageDownload Include="Microsoft.NETCore.App.Runtime.${pinned.rid}" Version="[${pinned.dotnet}]" /></ItemGroup>
</Project>
`,
  );
  execFileSync('dotnet', ['restore', join(fetch, 'fetch.csproj'), '--nologo', '-v', 'q'], { stdio: 'inherit' });
  if (!existsSync(libDir)) throw new Error(`Runtime pack not found at ${libDir} after restoring it from NuGet.`);
}

const isManaged = (file: string): boolean => {
  // A managed library has a CLI header; the verify tool skips the others, so list only what it can read.
  const b = readFileSync(file);
  return b.length > 64 && b[0] === 0x4d && b[1] === 0x5a;
};
const libs = readdirSync(libDir)
  .filter((f) => f.endsWith('.dll') && isManaged(join(libDir, f)))
  .map((f) => f.slice(0, -4))
  .sort();

rmSync(build, { recursive: true, force: true });
mkdirSync(build, { recursive: true });
// Feature switches take the values the interpreter uses. UseSystemResourceKeys stays false to keep messages.
const roots = libs.map((l) => `    <TrimmerRootAssembly Include="${l}" />`).join('\n');
writeFileSync(
  join(build, 'trim.csproj'),
  `<Project Sdk="Microsoft.NET.Sdk">
  <PropertyGroup>
    <OutputType>Exe</OutputType>
    <TargetFramework>${pinned.tfm}</TargetFramework>
    <RuntimeIdentifier>${pinned.rid}</RuntimeIdentifier>
    <SelfContained>true</SelfContained>
    <RuntimeFrameworkVersion>${pinned.dotnet}</RuntimeFrameworkVersion>
    <PublishTrimmed>true</PublishTrimmed>
    <PublishReadyToRun>false</PublishReadyToRun>
    <TrimMode>full</TrimMode>
    <InvariantGlobalization>true</InvariantGlobalization>
    <UseSystemResourceKeys>false</UseSystemResourceKeys>
    <EnableUnsafeBinaryFormatterSerialization>false</EnableUnsafeBinaryFormatterSerialization>
    <TrimmerSingleWarn>true</TrimmerSingleWarn>
    <SuppressTrimAnalysisWarnings>true</SuppressTrimAnalysisWarnings>
    <GenerateDocumentationFile>false</GenerateDocumentationFile>
  </PropertyGroup>
  <ItemGroup>
${roots}
  </ItemGroup>
</Project>
`,
);
writeFileSync(join(build, 'Program.cs'), 'System.Console.WriteLine("pack");\n');

const run = (cmd: string, args: string[]) => execFileSync(cmd, args, { stdio: 'inherit' });
run('dotnet', ['publish', join(build, 'trim.csproj'), '-c', 'Release', '-o', join(build, 'publish'), '--nologo', '-v', 'q']);

// Check nothing was lost.
const verifyProj = join(here, 'verify', 'verify.csproj');
run('dotnet', ['run', '-c', 'Release', '--project', verifyProj, '--', libDir, join(build, 'publish')]);

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const manifest: { dotnet: string; rid: string; libraries: { name: string; size: number; compressed: number; sha256: string; references: string[] }[] } = {
  dotnet: pinned.dotnet,
  rid: pinned.rid,
  libraries: [],
};
for (const name of libs) {
  const data = readFileSync(join(build, 'publish', `${name}.dll`));
  const z = gzipSync(data, { level: 9 });
  writeFileSync(join(out, `${name}.dll.gz`), z);
  const references = [...new Set(new Assembly(new Uint8Array(data)).referencedAssemblies())].sort();
  manifest.libraries.push({ name, size: data.length, compressed: z.length, sha256: createHash('sha256').update(data).digest('hex'), references });
}
writeFileSync(join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
for (const f of ['LICENSE.TXT', 'THIRD-PARTY-NOTICES.TXT']) {
  const src = join(runtimePack, f);
  if (existsSync(src)) cpSync(src, join(out, f));
}
const total = manifest.libraries.reduce((n, l) => n + l.compressed, 0);
console.log(`pack: ${libs.length} libraries, ${(total / 1e6).toFixed(1)} MB compressed (${statSync(out).isDirectory() ? out : ''})`);
