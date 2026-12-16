import { ClrError } from './errors.ts';
import { PeImage } from './image.ts';
import { makeToken, Metadata, tokenRow, tokenTable } from './metadata.ts';
import { readMethodBody, type MethodBody } from './body.ts';
import { Table } from './schema.ts';
import { parseFieldSig, type PrimitiveName } from './signature.ts';

export interface AssemblyName {
  name: string;
  version: [number, number, number, number];
}

/** One loaded assembly: its PE image and metadata, plus lookups by name. */
export class Assembly {
  readonly image: PeImage;
  readonly md: Metadata;
  readonly name: string;
  readonly version: [number, number, number, number];
  private topLevel?: Map<string, number>;
  private nested?: Map<string, number>;
  private enclosing?: Map<number, number>;
  private exported?: Map<string, number>;

  constructor(bytes: Uint8Array) {
    this.image = new PeImage(bytes);
    this.md = new Metadata(this.image);
    if (this.md.rows(Table.Assembly) !== 1)
      throw new ClrError('BadImage', 'The file has no assembly manifest (it is a module).');
    const m = this.md;
    this.name = m.string(Table.Assembly, 1, 'Name');
    this.version = [
      m.get(Table.Assembly, 1, 'Major'),
      m.get(Table.Assembly, 1, 'Minor'),
      m.get(Table.Assembly, 1, 'Build'),
      m.get(Table.Assembly, 1, 'Revision'),
    ];
  }

  /** The MethodDef token of `Main`, or 0 for a library. */
  get entryPoint(): number {
    const t = this.image.entryPointToken;
    return tokenTable(t) === Table.MethodDef ? t : 0;
  }

  /** Throws a clear error when this assembly cannot be started as a program. */
  checkRunnable(): void {
    if (this.referencedAssemblies().some((r) => r === 'mscorlib')) {
      throw new ClrError(
        'NetFramework',
        'This program targets .NET Framework (it references mscorlib). Only modern .NET (System.Runtime) is supported.',
      );
    }
    if (this.entryPoint === 0) {
      throw new ClrError('NoEntryPoint', `${this.name} is a library: it has no entry point (Main).`);
    }
  }

  referencedAssemblies(): string[] {
    const out: string[] = [];
    for (let i = 1; i <= this.md.rows(Table.AssemblyRef); i++)
      out.push(this.md.string(Table.AssemblyRef, i, 'Name'));
    return out;
  }

  methodBody(methodRow: number): MethodBody | null {
    const rva = this.md.get(Table.MethodDef, methodRow, 'RVA');
    return rva === 0 ? null : readMethodBody(this.image, rva);
  }

  private index(): void {
    const m = this.md;
    this.topLevel = new Map();
    this.nested = new Map();
    this.enclosing = new Map();
    for (let i = 1; i <= m.rows(Table.NestedClass); i++) {
      this.enclosing.set(
        m.get(Table.NestedClass, i, 'NestedClass'),
        m.get(Table.NestedClass, i, 'EnclosingClass'),
      );
    }
    for (let i = 1; i <= m.rows(Table.TypeDef); i++) {
      const name = m.string(Table.TypeDef, i, 'Name');
      const outer = this.enclosing.get(i);
      if (outer === undefined) this.topLevel.set(`${m.string(Table.TypeDef, i, 'Namespace')}\0${name}`, i);
      else this.nested.set(`${outer}\0${name}`, i);
    }
    this.exported = new Map();
    for (let i = 1; i <= m.rows(Table.ExportedType); i++) {
      this.exported.set(
        `${m.string(Table.ExportedType, i, 'Namespace')}\0${m.string(Table.ExportedType, i, 'Name')}`,
        i,
      );
    }
  }

  findType(namespace: string, name: string): number {
    if (!this.topLevel) this.index();
    return this.topLevel!.get(`${namespace}\0${name}`) ?? 0;
  }
  findNestedType(enclosingRow: number, name: string): number {
    if (!this.nested) this.index();
    return this.nested!.get(`${enclosingRow}\0${name}`) ?? 0;
  }
  /** The ExportedType row (a type forwarder or a type of another module) for a top-level name, or 0. */
  findExported(namespace: string, name: string): number {
    if (!this.exported) this.index();
    return this.exported!.get(`${namespace}\0${name}`) ?? 0;
  }
  enclosingOf(typeDefRow: number): number {
    if (!this.enclosing) this.index();
    return this.enclosing!.get(typeDefRow) ?? 0;
  }

  /** The name of a TypeDef or TypeRef token: `Ns.Name`, or `Ns.Outer+Inner` for a nested type. */
  typeName(token: number): string {
    const m = this.md;
    const row = tokenRow(token);
    if (tokenTable(token) === Table.TypeDef) {
      const outer = this.enclosingOf(row);
      const name = m.string(Table.TypeDef, row, 'Name');
      const ns = m.string(Table.TypeDef, row, 'Namespace');
      return outer
        ? `${this.typeName(makeToken(Table.TypeDef, outer))}+${name}`
        : ns
          ? `${ns}.${name}`
          : name;
    }
    if (tokenTable(token) === Table.TypeRef) {
      const scope = m.token(Table.TypeRef, row, 'ResolutionScope');
      const name = m.string(Table.TypeRef, row, 'Name');
      if (tokenTable(scope) === Table.TypeRef) return `${this.typeName(scope)}+${name}`;
      const ns = m.string(Table.TypeRef, row, 'Namespace');
      return ns ? `${ns}.${name}` : name;
    }
    throw new Error(`Not a type token: 0x${token.toString(16)}`);
  }
}

export interface ResolvedType {
  assembly: Assembly;
  /** TypeDef row. */
  row: number;
}

/** Loads assemblies on demand through `source` and resolves references between them, following type forwards. */
export class AssemblyContext {
  private readonly loaded = new Map<string, Assembly>();

  /** `source` returns the bytes of an assembly by simple name (without `.dll`), or undefined when it is not available. */
  private readonly source: (name: string) => Uint8Array | undefined;
  constructor(source: (name: string) => Uint8Array | undefined) {
    this.source = source;
  }

  /** Adds an already loaded assembly, such as the application itself. */
  add(asm: Assembly): void {
    this.loaded.set(asm.name, asm);
  }

  getAssembly(name: string): Assembly {
    let a = this.loaded.get(name);
    if (a) return a;
    const bytes = this.source(name);
    if (!bytes)
      throw new ClrError('MissingDependency', `Missing dependency: assembly '${name}' was not found.`);
    a = new Assembly(bytes);
    this.loaded.set(name, a);
    return a;
  }

  /** Names of every assembly that `asm` needs, directly or not, and that the source cannot provide. */
  missingDependencies(asm: Assembly): string[] {
    const seen = new Set<string>([asm.name]);
    const missing: string[] = [];
    const walk = (a: Assembly) => {
      for (const n of a.referencedAssemblies()) {
        if (seen.has(n)) continue;
        seen.add(n);
        try {
          walk(this.getAssembly(n));
        } catch (e) {
          if (e instanceof ClrError && e.code === 'MissingDependency') missing.push(n);
          else throw e;
        }
      }
    };
    walk(asm);
    return missing;
  }

  /** Resolves a TypeDef or TypeRef token of `from` to the TypeDef that defines it. */
  resolveType(from: Assembly, token: number): ResolvedType {
    const m = from.md;
    const row = tokenRow(token);
    const table = tokenTable(token);
    if (table === Table.TypeDef) return { assembly: from, row };
    if (table !== Table.TypeRef) throw new Error(`Not a type token: 0x${token.toString(16)}`);
    const scope = m.token(Table.TypeRef, row, 'ResolutionScope');
    const name = m.string(Table.TypeRef, row, 'Name');
    switch (tokenTable(scope)) {
      case Table.TypeRef: {
        const outer = this.resolveType(from, scope);
        const found = outer.assembly.findNestedType(outer.row, name);
        if (!found) throw new ClrError('MissingDependency', `Type ${from.typeName(token)} was not found.`);
        return { assembly: outer.assembly, row: found };
      }
      case Table.AssemblyRef:
        return this.findInAssembly(
          this.getAssembly(m.string(Table.AssemblyRef, tokenRow(scope), 'Name')),
          m.string(Table.TypeRef, row, 'Namespace'),
          name,
        );
      case 0: // null scope: look in ExportedType of this assembly; rare
      case Table.Module:
        return this.findInAssembly(from, m.string(Table.TypeRef, row, 'Namespace'), name);
      default:
        throw new ClrError(
          'MissingDependency',
          'Types of other modules of a multi-module assembly are not supported.',
        );
    }
  }

  private findInAssembly(asm: Assembly, namespace: string, name: string, depth = 0): ResolvedType {
    const row = asm.findType(namespace, name);
    if (row) return { assembly: asm, row };
    const ex = asm.findExported(namespace, name);
    if (ex && depth < 16) {
      const impl = asm.md.token(Table.ExportedType, ex, 'Implementation');
      if (tokenTable(impl) === Table.AssemblyRef) {
        const target = this.getAssembly(asm.md.string(Table.AssemblyRef, tokenRow(impl), 'Name'));
        return this.findInAssembly(target, namespace, name, depth + 1);
      }
    }
    throw new ClrError('MissingDependency', `Type ${namespace}.${name} was not found in ${asm.name}.`);
  }
}

/** Underlying primitive types of enums by full name, across a set of assemblies; custom attributes need it. */
export class EnumIndex {
  private readonly map = new Map<string, PrimitiveName>();

  add(asm: Assembly): void {
    const m = asm.md;
    for (let t = 1; t <= m.rows(Table.TypeDef); t++) {
      const ext = m.token(Table.TypeDef, t, 'Extends');
      const extTable = tokenTable(ext);
      if (extTable !== Table.TypeRef && extTable !== Table.TypeDef) continue;
      // Inside CoreLib the base type is a TypeDef; elsewhere it is a TypeRef.
      if (
        m.string(extTable, tokenRow(ext), 'Name') !== 'Enum' ||
        m.string(extTable, tokenRow(ext), 'Namespace') !== 'System'
      )
        continue;
      const [first, end] = m.fieldsOf(t);
      for (let f = first; f < end; f++) {
        if (m.string(Table.Field, f, 'Name') !== 'value__') continue;
        const sig = parseFieldSig(m.blob(Table.Field, f, 'Signature'));
        if (sig.k === 'prim') this.map.set(asm.typeName(makeToken(Table.TypeDef, t)), sig.name);
      }
    }
  }

  /** Registers an enum by hand; tests use it to decode attributes without the library pack. */
  set(fullName: string, underlying: PrimitiveName): void {
    this.map.set(fullName, underlying);
  }

  underlying(fullName: string): PrimitiveName {
    const p = this.map.get(fullName);
    if (!p)
      throw new ClrError('MissingDependency', `Enum ${fullName} used in a custom attribute was not found.`);
    return p;
  }
}
