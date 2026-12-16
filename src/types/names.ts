import { ClrError, type Assembly } from '../pe/index.ts';
import type { LoadedType } from './model.ts';
import type { TypeSystem } from './system.ts';

export interface TypeName {
  /** `Ns.Outer+Inner`, with the arity of generic types in it (`List`1`). */
  name: string;
  args: TypeName[];
  /** Array ranks (`[]` is 1, `[,]` is 2), `*` and `&`, in the order they are written. */
  suffixes: ('*' | '&' | number)[];
}

/** Parses the names that `LoadedType.name` prints. */
export function parseTypeName(text: string): TypeName {
  let p = 0;
  const parse = (): TypeName => {
    const start = p;
    while (p < text.length && !'<>,[]*&'.includes(text[p])) p++;
    const t: TypeName = { name: text.slice(start, p), args: [], suffixes: [] };
    if (text[p] === '<') {
      p++;
      do {
        if (text[p] === ',') p++;
        t.args.push(parse());
      } while (text[p] === ',');
      if (text[p++] !== '>') throw new ClrError('TypeLoad', `Bad type name: ${text}`);
    }
    for (;;) {
      if (text[p] === '[') {
        let rank = 1;
        p++;
        while (text[p] === ',') {
          rank++;
          p++;
        }
        if (text[p++] !== ']') throw new ClrError('TypeLoad', `Bad type name: ${text}`);
        t.suffixes.push(rank);
      } else if (text[p] === '*' || text[p] === '&') t.suffixes.push(text[p++] as '*' | '&');
      else break;
    }
    return t;
  };
  const r = parse();
  if (p !== text.length) throw new ClrError('TypeLoad', `Bad type name: ${text}`);
  return r;
}

const findDef = (asm: Assembly, full: string): number => {
  const parts = full.split('+');
  const dot = parts[0].lastIndexOf('.');
  let row = asm.findType(dot < 0 ? '' : parts[0].slice(0, dot), parts[0].slice(dot + 1));
  for (let i = 1; row && i < parts.length; i++) row = asm.findNestedType(row, parts[i]);
  return row;
};

/** Loads a parsed name, looking in `assemblies` in order. */
export function loadTypeName(ts: TypeSystem, n: TypeName, assemblies: Assembly[]): LoadedType {
  let found: { asm: Assembly; row: number } | undefined;
  for (const asm of assemblies) {
    const row = findDef(asm, n.name);
    if (row) {
      found = { asm, row };
      break;
    }
  }
  if (!found) throw new ClrError('MissingDependency', `Type ${n.name} was not found.`);
  let t = ts.loadTypeDef(
    found.asm,
    found.row,
    n.args.map((a) => loadTypeName(ts, a, assemblies)),
  );
  for (const s of n.suffixes) {
    t = s === '*' ? ts.derived('ptr', t) : s === '&' ? ts.derived('byref', t) : ts.arrayOf(t, s, s === 1);
  }
  return t;
}
