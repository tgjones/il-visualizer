// Prints the IL of methods of the library pack or of a program, for debugging the interpreter:
//   node tools/il/il.ts <Namespace.Type> [method] [--asm=System.Private.CoreLib | --dll=path]
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliDecompressSync } from 'node:zlib';
import { Assembly, AssemblyContext, Table, tokenRow, tokenTable } from '../../src/pe/index.ts';
import { TypeSystem } from '../../src/types/index.ts';
import { decode, disassemble } from '../../src/exec/decode.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const flags = process.argv.slice(2).filter((a) => a.startsWith('--'));
const pos = process.argv.slice(2).filter((a) => !a.startsWith('--'));
const dll = flags.find((f) => f.startsWith('--dll='))?.slice(6);
const ctx = new AssemblyContext((n) => {
  const f = join(root, 'pack', `${n}.dll.br`);
  return existsSync(f) ? new Uint8Array(brotliDecompressSync(readFileSync(f))) : undefined;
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
  const name = (tok: number): string => {
    try {
      switch (tokenTable(tok >>> 0)) {
        case Table.MethodDef:
        case Table.MemberRef:
        case Table.MethodSpec:
          try {
            return String(
              ts.resolveMethod(m.asm, tok >>> 0, { typeArgs: m.owner.typeArgs, methodArgs: m.typeArgs }),
            );
          } catch {
            return `member 0x${(tok >>> 0).toString(16)}`;
          }
        case Table.Field:
          return String(
            ts.resolveField(m.asm, tok >>> 0, { typeArgs: m.owner.typeArgs, methodArgs: m.typeArgs }).name,
          );
        case 0x70:
          return JSON.stringify(m.asm.md.userString(tokenRow(tok >>> 0)));
        default:
          return ts.fromToken(m.asm, tok >>> 0, { typeArgs: m.owner.typeArgs, methodArgs: m.typeArgs }).name;
      }
    } catch (e) {
      return `?${(e as Error).message}`;
    }
  };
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
