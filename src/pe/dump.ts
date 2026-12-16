// A text dump of an assembly's metadata, signatures, custom attributes and method bodies. The C# tool in
// tools/metadata/dump prints the same text through System.Reflection.Metadata; the two must match line by line.
import { createHash } from 'node:crypto';
import { Assembly, type EnumIndex } from './assembly.ts';
import { decodeAttribute, type AttrValue } from './attributes.ts';
import { ClrError } from './errors.ts';
import { makeToken, tokenRow, tokenTable, type Metadata } from './metadata.ts';
import { Table } from './schema.ts';
import {
  formatMethodSig,
  formatToken as tok,
  formatType,
  parseFieldSig,
  parseLocalSig,
  parseMethodSig,
  parseMethodSpec,
  parseTypeSpec,
} from './signature.ts';

export function quote(s: string | null): string {
  if (s === null) return 'null';
  let out = '"';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c >= 0x20 && c <= 0x7e && c !== 0x22 && c !== 0x5c) out += s[i];
    else out += '\\u' + c.toString(16).padStart(4, '0');
  }
  return out + '"';
}

const hexBytes = (b: Uint8Array): string => Buffer.from(b).toString('hex');
const hex = (n: number): string => '0x' + n.toString(16);

function formatValue(v: AttrValue): string {
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number' || typeof v === 'bigint') return v.toString();
  if (typeof v === 'string') return quote(v);
  if (Array.isArray(v)) return `[${v.map(formatValue).join(',')}]`;
  if ('char' in v) return `c'${v.char.toString(16)}'`;
  if ('float' in v) return `f${v.width}:${v.bits.toString(16)}`;
  return `type(${v.type === null ? 'null' : v.type})`;
}

export function dumpAssembly(asm: Assembly, enums: EnumIndex): string[] {
  const m = asm.md;
  const out: string[] = [];
  const ver = (a: number, b: number, c: number, d: number) => `${a}.${b}.${c}.${d}`;

  out.push(`module ${quote(m.string(Table.Module, 1, 'Name'))}`);
  const counts: string[] = [];
  for (let t = 0; t <= 44; t++)
    if (m.rows(t) > 0) counts.push(`${t.toString(16).padStart(2, '0')}:${m.rows(t)}`);
  out.push(`rows ${counts.join(' ')}`);
  out.push(
    `assembly ${quote(asm.name)} ${ver(...asm.version)} flags=${hex(m.get(Table.Assembly, 1, 'Flags'))} culture=${quote(m.string(Table.Assembly, 1, 'Culture'))} key=${hexBytes(m.blob(Table.Assembly, 1, 'PublicKey'))} hashalg=${hex(m.get(Table.Assembly, 1, 'HashAlgId'))}`,
  );
  for (let i = 1; i <= m.rows(Table.AssemblyRef); i++) {
    out.push(
      `asmref ${tok(makeToken(Table.AssemblyRef, i))} ${quote(m.string(Table.AssemblyRef, i, 'Name'))} ${ver(m.get(Table.AssemblyRef, i, 'Major'), m.get(Table.AssemblyRef, i, 'Minor'), m.get(Table.AssemblyRef, i, 'Build'), m.get(Table.AssemblyRef, i, 'Revision'))} flags=${hex(m.get(Table.AssemblyRef, i, 'Flags'))} culture=${quote(m.string(Table.AssemblyRef, i, 'Culture'))} key=${hexBytes(m.blob(Table.AssemblyRef, i, 'PublicKeyOrToken'))} hash=${hexBytes(m.blob(Table.AssemblyRef, i, 'HashValue'))}`,
    );
  }
  for (let i = 1; i <= m.rows(Table.ModuleRef); i++) {
    out.push(
      `moduleref ${tok(makeToken(Table.ModuleRef, i))} ${quote(m.string(Table.ModuleRef, i, 'Name'))}`,
    );
  }
  for (let i = 1; i <= m.rows(Table.TypeRef); i++) {
    out.push(
      `typeref ${tok(makeToken(Table.TypeRef, i))} scope=${tok(m.token(Table.TypeRef, i, 'ResolutionScope'))} ${quote(m.string(Table.TypeRef, i, 'Namespace'))} ${quote(m.string(Table.TypeRef, i, 'Name'))}`,
    );
  }
  for (let i = 1; i <= m.rows(Table.ExportedType); i++) {
    out.push(
      `exported ${tok(makeToken(Table.ExportedType, i))} flags=${hex(m.get(Table.ExportedType, i, 'Flags'))} ${quote(m.string(Table.ExportedType, i, 'Namespace'))} ${quote(m.string(Table.ExportedType, i, 'Name'))} impl=${tok(m.token(Table.ExportedType, i, 'Implementation'))} id=${m.get(Table.ExportedType, i, 'TypeDefId')}`,
    );
  }

  dumpTypes(asm, m, out);

  for (let i = 1; i <= m.rows(Table.TypeSpec); i++) {
    out.push(
      `typespec ${tok(makeToken(Table.TypeSpec, i))} ${formatType(parseTypeSpec(m.blob(Table.TypeSpec, i, 'Signature')))}`,
    );
  }
  for (let i = 1; i <= m.rows(Table.MemberRef); i++) {
    const sig = m.blob(Table.MemberRef, i, 'Signature');
    const text =
      sig[0] === 6
        ? `field ${formatType(parseFieldSig(sig))}`
        : `method ${formatMethodSig(parseMethodSig(sig))}`;
    out.push(
      `memberref ${tok(makeToken(Table.MemberRef, i))} parent=${tok(m.token(Table.MemberRef, i, 'Class'))} ${quote(m.string(Table.MemberRef, i, 'Name'))} ${text}`,
    );
  }
  for (let i = 1; i <= m.rows(Table.MethodSpec); i++) {
    out.push(
      `methodspec ${tok(makeToken(Table.MethodSpec, i))} method=${tok(m.token(Table.MethodSpec, i, 'Method'))} args=[${parseMethodSpec(
        m.blob(Table.MethodSpec, i, 'Instantiation'),
      )
        .map(formatType)
        .join(';')}]`,
    );
  }
  for (let i = 1; i <= m.rows(Table.StandAloneSig); i++) {
    const sig = m.blob(Table.StandAloneSig, i, 'Signature');
    const text =
      sig[0] === 7
        ? `locals [${parseLocalSig(sig).map(formatType).join(';')}]`
        : `method ${formatMethodSig(parseMethodSig(sig))}`;
    out.push(`standalone ${tok(makeToken(Table.StandAloneSig, i))} ${text}`);
  }

  const ctx = {
    typeName: (t: number) => asm.typeName(t),
    enumUnderlying: (n: string) => enums.underlying(n),
  };
  for (let i = 1; i <= m.rows(Table.CustomAttribute); i++) {
    const ctor = m.token(Table.CustomAttribute, i, 'Type');
    const head = `attr ${tok(makeToken(Table.CustomAttribute, i))} parent=${tok(m.token(Table.CustomAttribute, i, 'Parent'))} ctor=${tok(ctor)}`;
    try {
      const sigBlob =
        tokenTable(ctor) === Table.MethodDef
          ? m.blob(Table.MethodDef, tokenRow(ctor), 'Signature')
          : m.blob(Table.MemberRef, tokenRow(ctor), 'Signature');
      const a = decodeAttribute(m.blob(Table.CustomAttribute, i, 'Value'), parseMethodSig(sigBlob), ctx);
      const named = a.named.map((n) => `${n.kind === 'field' ? 'F' : 'P'}:${n.name}=${formatValue(n.value)}`);
      out.push(`${head} fixed=[${a.fixed.map(formatValue).join(',')}] named=[${named.join(',')}]`);
    } catch (e) {
      if (!(e instanceof ClrError)) throw e;
      out.push(`${head} ERROR`);
    }
  }
  return out;
}

function dumpGenericParams(m: Metadata, owner: number, indent: string, out: string[]): void {
  for (const g of genericParamsOf(m, owner)) {
    const cons = constraintsOf(m, g).map((c) => tok(m.token(Table.GenericParamConstraint, c, 'Constraint')));
    out.push(
      `${indent}gparam ${m.get(Table.GenericParam, g, 'Number')} flags=${hex(m.get(Table.GenericParam, g, 'Flags'))} ${quote(m.string(Table.GenericParam, g, 'Name'))} constraints=[${cons.join(',')}]`,
    );
  }
}

const gpCache = new WeakMap<Metadata, Map<number, number[]>>();
function genericParamsOf(m: Metadata, owner: number): number[] {
  let map = gpCache.get(m);
  if (!map) {
    map = new Map();
    for (let i = 1; i <= m.rows(Table.GenericParam); i++) {
      const o = m.token(Table.GenericParam, i, 'Owner');
      (map.get(o) ?? map.set(o, []).get(o)!).push(i);
    }
    gpCache.set(m, map);
  }
  return map.get(owner) ?? [];
}
const gcCache = new WeakMap<Metadata, Map<number, number[]>>();
function constraintsOf(m: Metadata, gp: number): number[] {
  let map = gcCache.get(m);
  if (!map) {
    map = new Map();
    for (let i = 1; i <= m.rows(Table.GenericParamConstraint); i++) {
      const o = m.get(Table.GenericParamConstraint, i, 'Owner');
      (map.get(o) ?? map.set(o, []).get(o)!).push(i);
    }
    gcCache.set(m, map);
  }
  return map.get(gp) ?? [];
}

function dumpTypes(asm: Assembly, m: Metadata, out: string[]): void {
  // Group rows of tables that are sorted or keyed by an owner, once.
  const byKey = (table: number, column: string): Map<number, number[]> => {
    const map = new Map<number, number[]>();
    for (let i = 1; i <= m.rows(table); i++) {
      const k = m.get(table, i, column);
      (map.get(k) ?? map.set(k, []).get(k)!).push(i);
    }
    return map;
  };
  const interfaces = byKey(Table.InterfaceImpl, 'Class');
  const classLayout = byKey(Table.ClassLayout, 'Parent');
  const methodImpls = byKey(Table.MethodImpl, 'Class');
  const fieldLayout = byKey(Table.FieldLayout, 'Field');
  const fieldRva = byKey(Table.FieldRVA, 'Field');
  const implMap = new Map<number, number>();
  for (let i = 1; i <= m.rows(Table.ImplMap); i++)
    implMap.set(m.token(Table.ImplMap, i, 'MemberForwarded'), i);
  const semantics = new Map<number, number[]>();
  for (let i = 1; i <= m.rows(Table.MethodSemantics); i++) {
    const a = m.token(Table.MethodSemantics, i, 'Association');
    (semantics.get(a) ?? semantics.set(a, []).get(a)!).push(i);
  }
  const mapOf = (table: number, column: string, childTable: number) => {
    const res = new Map<number, [number, number]>();
    for (let i = 1; i <= m.rows(table); i++) {
      res.set(m.get(table, i, 'Parent'), m.listRange(table, i, column, childTable));
    }
    return res;
  };
  const propertyMap = mapOf(Table.PropertyMap, 'PropertyList', Table.Property);
  const eventMap = mapOf(Table.EventMap, 'EventList', Table.Event);

  const accessors = (assoc: number) => {
    const r: Record<string, number[]> = { get: [], set: [], other: [], add: [], remove: [], raise: [] };
    for (const s of semantics.get(assoc) ?? []) {
      const f = m.get(Table.MethodSemantics, s, 'Semantics');
      const t = m.token(Table.MethodSemantics, s, 'Method');
      if (f & 1) r.set.push(t);
      else if (f & 2) r.get.push(t);
      else if (f & 4) r.other.push(t);
      else if (f & 8) r.add.push(t);
      else if (f & 0x10) r.remove.push(t);
      else if (f & 0x20) r.raise.push(t);
    }
    return r;
  };
  const one = (a: number[]) => tok(a[0] ?? 0);

  for (let t = 1; t <= m.rows(Table.TypeDef); t++) {
    const tt = makeToken(Table.TypeDef, t);
    const lay = classLayout.get(t)?.[0];
    const layout = lay
      ? `${m.get(Table.ClassLayout, lay, 'PackingSize')}/${m.get(Table.ClassLayout, lay, 'ClassSize')}`
      : '-';
    out.push(
      `typedef ${tok(tt)} flags=${hex(m.get(Table.TypeDef, t, 'Flags'))} ${quote(m.string(Table.TypeDef, t, 'Namespace'))} ${quote(m.string(Table.TypeDef, t, 'Name'))} extends=${tok(m.token(Table.TypeDef, t, 'Extends'))} outer=${tok(asm.enclosingOf(t) ? makeToken(Table.TypeDef, asm.enclosingOf(t)) : 0)} layout=${layout}`,
    );
    for (const i of interfaces.get(t) ?? [])
      out.push(`  iface ${tok(m.token(Table.InterfaceImpl, i, 'Interface'))}`);
    dumpGenericParams(m, tt, '  ', out);
    for (const i of methodImpls.get(t) ?? []) {
      out.push(
        `  impl body=${tok(m.token(Table.MethodImpl, i, 'MethodBody'))} decl=${tok(m.token(Table.MethodImpl, i, 'MethodDeclaration'))}`,
      );
    }
    const [f0, f1] = m.fieldsOf(t);
    for (let f = f0; f < f1; f++) {
      const off = fieldLayout.get(f)?.[0];
      const rva = fieldRva.get(f)?.[0];
      out.push(
        `  field ${tok(makeToken(Table.Field, f))} flags=${hex(m.get(Table.Field, f, 'Flags'))} ${quote(m.string(Table.Field, f, 'Name'))} sig=${formatType(parseFieldSig(m.blob(Table.Field, f, 'Signature')))} offset=${off ? m.get(Table.FieldLayout, off, 'Offset') : -1} rva=${rva ? m.get(Table.FieldRVA, rva, 'RVA') : 0}`,
      );
    }
    const [m0, m1] = m.methodsOf(t);
    for (let mr = m0; mr < m1; mr++) {
      const mt = makeToken(Table.MethodDef, mr);
      const imp = implMap.get(mt);
      const importText = imp
        ? `${quote(m.string(Table.ImplMap, imp, 'ImportName'))},${hex(m.get(Table.ImplMap, imp, 'MappingFlags'))},${tok(m.token(Table.ImplMap, imp, 'ImportScope'))}`
        : '-';
      const rva = m.get(Table.MethodDef, mr, 'RVA');
      out.push(
        `  method ${tok(mt)} flags=${hex(m.get(Table.MethodDef, mr, 'Flags'))} impl=${hex(m.get(Table.MethodDef, mr, 'ImplFlags'))} ${quote(m.string(Table.MethodDef, mr, 'Name'))} rva=${rva} sig=${formatMethodSig(parseMethodSig(m.blob(Table.MethodDef, mr, 'Signature')))} import=${importText}`,
      );
      dumpGenericParams(m, mt, '    ', out);
      const [p0, p1] = m.paramsOf(mr);
      for (let p = p0; p < p1; p++) {
        out.push(
          `    param ${tok(makeToken(Table.Param, p))} seq=${m.get(Table.Param, p, 'Sequence')} flags=${hex(m.get(Table.Param, p, 'Flags'))} ${quote(m.string(Table.Param, p, 'Name'))}`,
        );
      }
      const body = asm.methodBody(mr);
      if (body) {
        const locals = body.localSigToken
          ? parseLocalSig(m.blob(Table.StandAloneSig, tokenRow(body.localSigToken), 'Signature')).map(
              formatType,
            )
          : [];
        const eh = body.eh.map((e) => {
          const range = `try=${e.tryOffset}+${e.tryLength} handler=${e.handlerOffset}+${e.handlerLength}`;
          if (e.kind === 'catch') return `catch(${range} type=${tok(e.catchToken)})`;
          if (e.kind === 'filter') return `filter(${range} filter=${e.filterOffset})`;
          return `${e.kind}(${range})`;
        });
        const hash = createHash('sha1').update(body.code).digest('hex').slice(0, 8);
        out.push(
          `    body code=${body.code.length} stack=${body.maxStack} init=${body.initLocals} locals=[${locals.join(';')}] hash=${hash} eh=[${eh.join(' ')}]`,
        );
      }
    }
    const props = propertyMap.get(t);
    if (props) {
      for (let p = props[0]; p < props[1]; p++) {
        const pt = makeToken(Table.Property, p);
        const a = accessors(pt);
        // SRM reports the calling convention of a property signature as 0; its header kind bits are not part of it.
        out.push(
          `  property ${tok(pt)} flags=${hex(m.get(Table.Property, p, 'Flags'))} ${quote(m.string(Table.Property, p, 'Name'))} sig=${formatMethodSig({ ...parseMethodSig(m.blob(Table.Property, p, 'Type')), callingConvention: 0 })} get=${one(a.get)} set=${one(a.set)} others=[${a.other.map(tok).join(',')}]`,
        );
      }
    }
    const evs = eventMap.get(t);
    if (evs) {
      for (let e = evs[0]; e < evs[1]; e++) {
        const et = makeToken(Table.Event, e);
        const a = accessors(et);
        out.push(
          `  event ${tok(et)} flags=${hex(m.get(Table.Event, e, 'Flags'))} ${quote(m.string(Table.Event, e, 'Name'))} type=${tok(m.token(Table.Event, e, 'EventType'))} add=${one(a.add)} remove=${one(a.remove)} raise=${one(a.raise)} others=[${a.other.map(tok).join(',')}]`,
        );
      }
    }
  }
}
