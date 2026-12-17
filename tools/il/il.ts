// Prints the IL of methods of the library pack or of a program, for debugging the interpreter:
//   node tools/il/il.ts <Namespace.Type> [method] [--asm=System.Private.CoreLib | --dll=path]
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { Assembly, AssemblyContext } from '../../src/pe/index.ts';
import { TypeSystem } from '../../src/types/index.ts';
import { decode, disassemble } from '../../src/exec/decode.ts';
import { operandName } from '../../src/exec/listing.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dll = flags.find((f) => f.startsWith('--dll='))?.slice(6);
const ctx = new AssemblyContext((n) => {
  const f = join(root, 'pack', `${n}.dll.gz`);
  return existsSync(f) ? new Uint8Array(gunzipSync(readFileSync(f))) : undefined;
});
let app: Assembly | undefined;
if (dll) {
  app = new Assembly(new Uint8Array(readFileSync(dll)));
  ctx.add(app);
}
const ts = new TypeSystem(ctx);
const asm = app ?? ts.corelib;
const type = ts.loadByName(pos[0], [asm, ts.corelib]);
for (const m of type.methods) {
  if (pos[1] && m.name !== pos[1]) continue;
  console.log(`\n${m} ${m.rva === 0 ? '(no IL)' : ''}`);
  const body = m.asm.methodBody(m.row);
  if (!body) continue;
  const d = decode(body, m.toString());
  const name = (tok: number): string => operandName(ts, m, tok);
  const tokenOps =
    /^(Call|Callvirt|Newobj|Ldfld|Ldflda|Stfld|Ldsfld|Ldsflda|Stsfld|Castclass|Isinst|Box|UnboxAny|Unbox|Newarr|Ldtoken|Ldftn|Ldvirtftn|Ldstr|Ldobj|Stobj|Initobj|Sizeof|Ldelem|Stelem|Ldelema|Cpobj)$/;
  disassemble(d).forEach((line, i) => {
    const op = line.split(' ')[2];
    console.log(
      tokenOps.test(op)
        ? `${line}   ; ${name(d.arg[i])}${d.constrained[i] ? ` [constrained ${name(d.constrained[i])}]` : ''}`
        : line,
    );
  });
  for (const r of d.regions)
    console.log(`  region ${r.kind} try ${r.tryStart}-${r.tryEnd} handler ${r.handlerStart}-${r.handlerEnd}`);
}
