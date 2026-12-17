import {
  ClrError,
  Table,
  makeToken,
  parseFieldSig,
  parseMethodSig,
  parseMethodSpec,
  parseTypeSpec,
  tokenRow,
  tokenTable,
  type Assembly,
  type AssemblyContext,
  type PrimitiveName,
  type TypeSig,
} from '../pe/index.ts';
import { AsmIndex } from './asmindex.ts';
import { buildMethodTable, isAssignable, resolveInterfaceMethod, resolveVirtual } from './dispatch.ts';
import { loadTypeName, parseTypeName } from './names.ts';
import { layoutFields, type LayoutKind } from './layout.ts';
import {
  FieldInfo,
  LoadedType,
  MethodInfo,
  type ResolvedSignature,
  type TypeKind,
  type TypeLoader,
} from './model.ts';

export interface GenericEnv {
  typeArgs: readonly LoadedType[];
  methodArgs: readonly LoadedType[];
}
export const NO_ENV: GenericEnv = { typeArgs: [], methodArgs: [] };

const PRIMITIVE_NAMES = new Set([
  'Boolean', 'Char', 'SByte', 'Byte', 'Int16', 'UInt16', 'Int32', 'UInt32', 'Int64', 'UInt64', 'Single', 'Double',
  'IntPtr', 'UIntPtr',
]); // prettier-ignore

const PRIMITIVE_SIZES: Partial<Record<PrimitiveName, number>> = {
  Boolean: 1, SByte: 1, Byte: 1, Char: 2, Int16: 2, UInt16: 2, Int32: 4, UInt32: 4, Single: 4,
  Int64: 8, UInt64: 8, Double: 8, IntPtr: 8, UIntPtr: 8,
}; // prettier-ignore

const CORELIB = 'System.Private.CoreLib';

/**
 * Loads types from assemblies: generic instantiations, field layout, interfaces and method tables.
 * Every instantiation is its own `LoadedType`, so there is no code sharing.
 */
export class TypeSystem implements TypeLoader {
  readonly ctx: AssemblyContext;
  readonly corelib: Assembly;
  /** Every loaded type, by id. The type pointer in an object header is derived from the id. */
  readonly types: LoadedType[] = [];
  private nextMethodId = 1;
  private nextFieldId = 1;
  private readonly byKey = new Map<string, LoadedType>();
  private readonly indexes = new Map<Assembly, AsmIndex>();
  private readonly instantiated = new Map<string, MethodInfo>();
  private readonly placeholders: LoadedType[] = [];
  private readonly defKinds = new Map<string, TypeKind>();
  private readonly well = new Map<string, LoadedType>();
  private readonly primShapes = new Map<string, LoadedType>();
  /** Stand-ins for what layout must know about a field that is a reference, a `ref` or a pointer. */
  private readonly shapes: { ref: LoadedType; byref: LoadedType; ptr: LoadedType };

  constructor(ctx: AssemblyContext) {
    this.ctx = ctx;
    this.corelib = ctx.getAssembly(CORELIB);
    const shape = (kind: TypeKind, name: string): LoadedType => {
      const t = new LoadedType(-1, kind, this);
      t.name = name;
      t.size = 8;
      t.alignment = 8;
      t.layoutDone = true;
      return t;
    };
    this.shapes = {
      ref: shape('class', '<reference>'),
      byref: shape('byref', '<ref>'),
      ptr: shape('ptr', '<pointer>'),
    };
  }

  index(asm: Assembly): AsmIndex {
    let i = this.indexes.get(asm);
    if (!i) this.indexes.set(asm, (i = new AsmIndex(asm)));
    return i;
  }

  // ---- Well-known types ---------------------------------------------------------------------------------------

  /** A non-generic type of CoreLib by its namespace and name. */
  core(namespace: string, name: string): LoadedType {
    const key = `${namespace}.${name}`;
    let t = this.well.get(key);
    if (!t) {
      const row = this.corelib.findType(namespace, name);
      if (!row) throw new ClrError('TypeLoad', `CoreLib has no type ${key}.`);
      this.well.set(key, (t = this.loadTypeDef(this.corelib, row)));
    }
    return t;
  }
  get object(): LoadedType {
    return this.core('System', 'Object');
  }
  get string(): LoadedType {
    return this.core('System', 'String');
  }
  get array(): LoadedType {
    return this.core('System', 'Array');
  }

  primitive(name: PrimitiveName): LoadedType {
    return this.core('System', name);
  }

  // ---- Loading ------------------------------------------------------------------------------------------------

  /** Whether a TypeDef is a struct or a class, found without loading it. */
  defKind(asm: Assembly, row: number): TypeKind {
    const key = `${asm.name}#${row}`;
    let k = this.defKinds.get(key);
    if (k) return k;
    const m = asm.md;
    k = 'class';
    const ext = m.token(Table.TypeDef, row, 'Extends');
    if (
      (m.get(Table.TypeDef, row, 'Flags') & 0x20) === 0 &&
      ext !== 0 &&
      tokenTable(ext) !== Table.TypeSpec
    ) {
      const name = m.string(tokenTable(ext), tokenRow(ext), 'Name');
      const ns = m.string(tokenTable(ext), tokenRow(ext), 'Namespace');
      const own = m.string(Table.TypeDef, row, 'Name');
      const ownNs = m.string(Table.TypeDef, row, 'Namespace');
      const isRoot = ownNs === 'System' && (own === 'ValueType' || own === 'Enum');
      if (!isRoot && ns === 'System' && (name === 'ValueType' || name === 'Enum')) k = 'struct';
    }
    this.defKinds.set(key, k);
    return k;
  }

  genericParamCount(asm: Assembly, row: number): number {
    return this.index(asm).genericParams(makeToken(Table.TypeDef, row)).length;
  }

  /** Loads a TypeDef, with the type arguments when it is generic. */
  loadTypeDef(asm: Assembly, row: number, typeArgs: readonly LoadedType[] = []): LoadedType {
    const key = `${asm.name}#${row}<${typeArgs.map((a) => a.id).join(',')}>`;
    const cached = this.byKey.get(key);
    if (cached) return cached;
    const m = asm.md;
    const idx = this.index(asm);
    const gps = idx.genericParams(makeToken(Table.TypeDef, row));
    if (gps.length !== typeArgs.length) {
      throw new ClrError(
        'TypeLoad',
        `${asm.typeName(makeToken(Table.TypeDef, row))} takes ${gps.length} type argument(s), not ${typeArgs.length}.`,
      );
    }
    const t = new LoadedType(this.types.length, this.defKind(asm, row), this);
    this.types.push(t);
    this.byKey.set(key, t);
    t.asm = asm;
    t.row = row;
    if (t.kind === 'class') t.size = 8; // known before the layout is done: a field of this type may be laid out first
    t.typeArgs = [...typeArgs];
    t.typeFlags = m.get(Table.TypeDef, row, 'Flags');
    t.isInterface = (t.typeFlags & 0x20) !== 0;
    t.isAbstract = (t.typeFlags & 0x80) !== 0;
    t.variances = gps.map((g) => m.get(Table.GenericParam, g, 'Flags') & 3);
    const base = asm.typeName(makeToken(Table.TypeDef, row));
    t.name = typeArgs.length ? `${base}<${typeArgs.map((a) => a.name).join(',')}>` : base;
    const env: GenericEnv = { typeArgs: t.typeArgs, methodArgs: [] };

    const ext = m.token(Table.TypeDef, row, 'Extends');
    if (ext !== 0 && !t.isInterface) {
      t.base = this.fromToken(asm, ext, env);
      t.isEnum = t.kind === 'struct' && t.base.name === 'System.Enum';
    }
    t.isPrimitive =
      asm === this.corelib &&
      t.kind === 'struct' &&
      m.string(Table.TypeDef, row, 'Namespace') === 'System' &&
      PRIMITIVE_NAMES.has(m.string(Table.TypeDef, row, 'Name'));

    this.layout(t, env);
    return t;
  }

  /** Primitives have fixed sizes; this keeps the layout of `Int32` itself from needing `Int32`. */
  private primitiveShape(name: PrimitiveName): LoadedType | undefined {
    const size = PRIMITIVE_SIZES[name];
    if (!size) return undefined;
    let t = this.primShapes.get(name);
    if (!t) {
      t = new LoadedType(-1, 'struct', this);
      t.name = `System.${name}`;
      t.size = t.alignment = size;
      t.isPrimitive = true;
      t.layoutDone = true;
      this.primShapes.set(name, t);
    }
    return t;
  }

  /** What the layout of a field needs to know about its type, without loading class types. */
  private shapeOf(asm: Assembly, sig: TypeSig, env: GenericEnv): LoadedType {
    switch (sig.k) {
      case 'prim':
        return sig.name === 'String' || sig.name === 'Object'
          ? this.shapes.ref
          : (this.primitiveShape(sig.name) ?? this.primitive(sig.name));
      case 'class':
      case 'valuetype': {
        const d = this.ctx.resolveType(asm, sig.token);
        return this.defKind(d.assembly, d.row) === 'struct'
          ? this.loadTypeDef(d.assembly, d.row)
          : this.shapes.ref;
      }
      case 'generic': {
        const d = this.ctx.resolveType(asm, sig.def.token);
        return this.defKind(d.assembly, d.row) === 'struct' ? this.fromSig(asm, sig, env) : this.shapes.ref;
      }
      case 'szarray':
      case 'array':
        return this.shapes.ref;
      case 'byref':
        return this.shapes.byref;
      case 'ptr':
      case 'fnptr':
        return this.shapes.ptr;
      case 'pinned':
        return this.shapeOf(asm, sig.elem, env);
      case 'mod':
        return this.shapeOf(asm, sig.inner, env);
      case 'var':
      case 'mvar':
        return this.fromSig(asm, sig, env);
    }
  }

  private makeField(t: LoadedType, row: number, env: GenericEnv): FieldInfo {
    const asm = t.asm!;
    const m = asm.md;
    const sig = parseFieldSig(m.blob(Table.Field, row, 'Signature'));
    return new FieldInfo({
      id: this.nextFieldId++,
      owner: t,
      row,
      name: m.string(Table.Field, row, 'Name'),
      flags: m.get(Table.Field, row, 'Flags'),
      sig,
      shape: this.shapeOf(asm, sig, env),
      loader: this,
    });
  }

  private layout(t: LoadedType, env: GenericEnv): void {
    const asm = t.asm!;
    const m = asm.md;
    const idx = this.index(asm);
    const [first, end] = m.fieldsOf(t.row);
    const fields: FieldInfo[] = [];
    for (let f = first; f < end; f++) {
      const flags = m.get(Table.Field, f, 'Flags');
      if (flags & 0x40) continue; // literal: no storage
      if (flags & 0x10) t.staticRows.push(f);
      else fields.push(this.makeField(t, f, env));
    }
    for (const f of fields) {
      if (f.shape.kind === 'struct' && !f.shape.layoutDone) {
        throw new ClrError('TypeLoad', `${t.name} contains itself (field ${f.name}).`);
      }
    }
    const cl = idx.classLayout(t.row);
    const layoutKind: LayoutKind =
      (['auto', 'sequential', 'explicit'] as const)[(t.typeFlags >> 3) & 3] ?? 'auto';
    const isClass = t.kind === 'class';
    const parentEnd = isClass ? (t.base?.fieldsEnd ?? 8) : 0;
    const r = layoutFields({
      isClass,
      kind: layoutKind,
      pack: cl?.pack ?? 0,
      classSize: isClass ? 0 : (cl?.size ?? 0),
      start: parentEnd,
      fields: fields.map((f) => ({
        type: f.shape,
        explicitOffset: layoutKind === 'explicit' ? (idx.fieldOffset(f.row) ?? 0) : 0,
      })),
      inlineCount: t.kind === 'struct' ? idx.inlineLength(t.row) : 0,
      fullName: t.name,
    });
    fields.forEach((f, i) => (f.offset = r.offsets[i]));
    t.instanceFields = fields;
    t.alignment = r.alignment;
    if (isClass) {
      t.size = 8;
      t.fieldsEnd = r.end;
      t.instanceSize = Math.max(24, Math.ceil((8 + r.end) / 8) * 8);
      t.hasRefs = false;
      const baseGc = t.base?.gc ?? { refOffsets: [], interiorOffsets: [] };
      t.gc = {
        refOffsets: [...baseGc.refOffsets, ...r.gc.refOffsets],
        interiorOffsets: [...baseGc.interiorOffsets, ...r.gc.interiorOffsets],
      };
    } else {
      t.size = r.size;
      t.hasRefs = r.hasRefs;
      t.gc = r.gc;
      t.tracked = r.gc.refOffsets.length > 0 || r.gc.interiorOffsets.length > 0;
    }
    t.layoutDone = true;
  }

  /** Computes the layout of the static fields of a type; they live in one block of memory. */
  loadStatics(t: LoadedType): void {
    const asm = t.asm;
    if (!asm) {
      t.staticFields = [];
      return;
    }
    const env: GenericEnv = { typeArgs: t.typeArgs, methodArgs: [] };
    const idx = this.index(asm);
    const fields = t.staticRows.map((row) => this.makeField(t, row, env));
    // Statics are laid out in the order declared whether or not they hold references.
    let pos = 0;
    const gc = { refOffsets: [] as number[], interiorOffsets: [] as number[] };
    fields.forEach((f) => {
      const s = f.shape;
      const a = s.isReference || s.kind !== 'struct' ? 8 : s.alignment;
      pos = Math.ceil(pos / a) * a;
      f.offset = pos;
      f.rva = idx.fieldRva(f.row);
      if (s.isReference) gc.refOffsets.push(pos);
      else if (s.kind === 'byref') gc.interiorOffsets.push(pos);
      else if (s.kind === 'struct') {
        for (const o of s.gc.refOffsets) gc.refOffsets.push(pos + o);
        for (const o of s.gc.interiorOffsets) gc.interiorOffsets.push(pos + o);
      }
      pos += s.size;
    });
    t.staticFields = fields;
    t.staticSize = Math.ceil(pos / 8) * 8;
    t.staticGc = gc;
  }

  fieldType(f: FieldInfo): LoadedType {
    return this.fromSig(f.owner.asm!, f.sig, { typeArgs: f.owner.typeArgs, methodArgs: [] });
  }

  // ---- Signatures and tokens ----------------------------------------------------------------------------------

  fromSig(asm: Assembly, sig: TypeSig, env: GenericEnv): LoadedType {
    switch (sig.k) {
      case 'prim':
        return this.primitive(sig.name);
      case 'class':
      case 'valuetype':
        return this.fromToken(asm, sig.token, env);
      case 'generic': {
        const d = this.ctx.resolveType(asm, sig.def.token);
        return this.loadTypeDef(
          d.assembly,
          d.row,
          sig.args.map((a) => this.fromSig(asm, a, env)),
        );
      }
      case 'szarray':
        return this.arrayOf(this.fromSig(asm, sig.elem, env), 1, true);
      case 'array':
        return this.arrayOf(this.fromSig(asm, sig.elem, env), sig.rank, false);
      case 'byref':
        return this.derived('byref', this.fromSig(asm, sig.elem, env));
      case 'ptr':
        return this.derived('ptr', this.fromSig(asm, sig.elem, env));
      case 'fnptr':
        return this.derived('fnptr', null);
      case 'pinned':
        return this.fromSig(asm, sig.elem, env);
      case 'mod':
        return this.fromSig(asm, sig.inner, env);
      case 'var': {
        const a = env.typeArgs[sig.index];
        if (!a)
          throw new ClrError('TypeLoad', `Type parameter !${sig.index} used outside of a generic type.`);
        return a;
      }
      case 'mvar': {
        const a = env.methodArgs[sig.index];
        if (!a)
          throw new ClrError(
            'TypeLoad',
            `Method type parameter !!${sig.index} used outside of a generic method.`,
          );
        return a;
      }
    }
  }

  /** A TypeDef, TypeRef or TypeSpec token as a type. */
  fromToken(asm: Assembly, token: number, env: GenericEnv): LoadedType {
    if (tokenTable(token) === Table.TypeSpec) {
      return this.fromSig(asm, parseTypeSpec(asm.md.blob(Table.TypeSpec, tokenRow(token), 'Signature')), env);
    }
    const d = this.ctx.resolveType(asm, token);
    // A generic type named without arguments (`typeof(IEquatable<>)`) is its open definition.
    if (this.genericParamCount(d.assembly, d.row) > 0) return this.openDefinition(d.assembly, d.row);
    return this.loadTypeDef(d.assembly, d.row);
  }

  /**
   * The open definition of a generic type, as `typeof(List<>)` names it. It has a name and flags and no layout or
   * methods: it is only an operand of reflection (`MakeGenericType`, `GetGenericTypeDefinition`).
   */
  openDefinition(asm: Assembly, row: number): LoadedType {
    const key = `${asm.name}#${row}<>`;
    let t = this.byKey.get(key);
    if (t) return t;
    t = new LoadedType(this.types.length, 'class', this);
    this.types.push(t);
    this.byKey.set(key, t);
    t.asm = asm;
    t.row = row;
    t.isOpenDefinition = true;
    t.typeFlags = asm.md.get(Table.TypeDef, row, 'Flags');
    t.isInterface = (t.typeFlags & 0x20) !== 0;
    t.isAbstract = (t.typeFlags & 0x80) !== 0;
    t.name = asm.typeName(makeToken(Table.TypeDef, row));
    t.size = 8;
    t.alignment = 8;
    t.layoutDone = true;
    return t;
  }

  /** `T[]` (`szarray`) or `T[,]`. */
  arrayOf(elem: LoadedType, rank: number, sz: boolean): LoadedType {
    const key = sz ? `szarray:${elem.id}` : `array${rank}:${elem.id}`;
    let t = this.byKey.get(key);
    if (t) return t;
    t = new LoadedType(this.types.length, sz ? 'szarray' : 'array', this);
    this.types.push(t);
    this.byKey.set(key, t);
    t.element = elem;
    t.rank = rank;
    t.name = `${elem.name}[${','.repeat(rank - 1)}]`;
    t.base = this.array;
    t.size = 8;
    t.alignment = 8;
    t.layoutDone = true;
    t.gc = t.base.gc;
    return t;
  }

  /** `T&`, `T*` and function pointers. */
  derived(kind: 'byref' | 'ptr' | 'fnptr', elem: LoadedType | null): LoadedType {
    const key = `${kind}:${elem?.id ?? 0}`;
    let t = this.byKey.get(key);
    if (t) return t;
    t = new LoadedType(this.types.length, kind, this);
    this.types.push(t);
    this.byKey.set(key, t);
    t.element = elem;
    t.name = kind === 'fnptr' ? 'fnptr' : `${elem!.name}${kind === 'byref' ? '&' : '*'}`;
    t.size = 8;
    t.alignment = 8;
    t.layoutDone = true;
    return t;
  }

  /** A stand-in for the `n`th type parameter of a generic method, to compare open signatures. */
  placeholder(n: number): LoadedType {
    let t = this.placeholders[n];
    if (!t) {
      t = new LoadedType(this.types.length, 'class', this);
      this.types.push(t);
      t.name = `!!${n}`;
      t.size = 8;
      t.alignment = 8;
      t.layoutDone = true;
      this.placeholders[n] = t;
    }
    return t;
  }

  // ---- Interfaces and methods ---------------------------------------------------------------------------------

  createInterfaces(t: LoadedType): { declared: LoadedType[]; all: LoadedType[] } {
    const declared: LoadedType[] = [];
    const all: LoadedType[] = [];
    const add = (i: LoadedType): void => {
      if (!all.includes(i)) all.push(i);
    };
    if (t.asm) {
      const env: GenericEnv = { typeArgs: t.typeArgs, methodArgs: [] };
      for (const tok of this.index(t.asm).interfacesOf(t.row)) declared.push(this.fromToken(t.asm, tok, env));
    }
    if (t.base) for (const i of t.base.interfaces) add(i);
    if (t.kind === 'szarray' && t.element!.kind !== 'ptr' && t.element!.kind !== 'byref') {
      for (const n of [
        'IList`1',
        'ICollection`1',
        'IEnumerable`1',
        'IReadOnlyList`1',
        'IReadOnlyCollection`1',
      ]) {
        const gi = this.corelib.findType('System.Collections.Generic', n);
        declared.push(this.loadTypeDef(this.corelib, gi, [t.element!]));
      }
    }
    for (const d of declared) {
      add(d);
      for (const i of d.interfaces) add(i);
    }
    return { declared, all };
  }

  createMethods(t: LoadedType): MethodInfo[] {
    const asm = t.asm;
    if (!asm) return [];
    const m = asm.md;
    const [first, end] = m.methodsOf(t.row);
    const out: MethodInfo[] = [];
    for (let row = first; row < end; row++) {
      const sig = parseMethodSig(m.blob(Table.MethodDef, row, 'Signature'));
      out.push(
        new MethodInfo({
          id: this.nextMethodId++,
          owner: t,
          asm,
          row,
          name: m.string(Table.MethodDef, row, 'Name'),
          flags: m.get(Table.MethodDef, row, 'Flags'),
          implFlags: m.get(Table.MethodDef, row, 'ImplFlags'),
          rva: m.get(Table.MethodDef, row, 'RVA'),
          typeArgs: [],
          genericParamCount: sig.genericParamCount,
          def: null,
          sig,
          loader: this,
        }),
      );
    }
    return out;
  }

  /** The method of `owner` for a MethodDef row of its assembly. */
  methodOf(owner: LoadedType, row: number): MethodInfo {
    const [first] = owner.asm!.md.methodsOf(owner.row);
    const m = owner.methods[row - first];
    if (!m || m.row !== row)
      throw new ClrError('TypeLoad', `Method row ${row} does not belong to ${owner.name}.`);
    return m;
  }

  /** A generic method with its type arguments filled in. */
  instantiateMethod(def: MethodInfo, args: LoadedType[]): MethodInfo {
    const key = `${def.id}<${args.map((a) => a.id).join(',')}>`;
    let m = this.instantiated.get(key);
    if (!m) {
      m = new MethodInfo({
        id: this.nextMethodId++,
        owner: def.owner,
        asm: def.asm,
        row: def.row,
        name: def.name,
        flags: def.flags,
        implFlags: def.implFlags,
        rva: def.rva,
        typeArgs: args,
        genericParamCount: def.genericParamCount,
        def,
        sig: def.sig,
        loader: this,
      });
      m.slot = def.slot;
      this.instantiated.set(key, m);
    }
    return m;
  }

  resolveSignature(m: MethodInfo, open: boolean): ResolvedSignature {
    const methodArgs =
      m.typeArgs.length > 0 && !open
        ? m.typeArgs
        : Array.from({ length: m.genericParamCount }, (_, i) => this.placeholder(i));
    const env: GenericEnv = { typeArgs: m.owner.typeArgs, methodArgs };
    return {
      returnType: this.fromSig(m.asm, m.sig.returnType, env),
      params: m.sig.params.map((p) => this.fromSig(m.asm, p, env)),
    };
  }

  /** A MethodDef, MemberRef or MethodSpec token as a method. `env` gives the type arguments of the caller. */
  resolveMethod(asm: Assembly, token: number, env: GenericEnv = NO_ENV): MethodInfo {
    const md = asm.md;
    const row = tokenRow(token);
    switch (tokenTable(token)) {
      case Table.MethodDef: {
        const owner = this.index(asm).ownerOfMethod(row);
        const args = this.genericParamCount(asm, owner) > 0 ? env.typeArgs : [];
        return this.methodOf(this.loadTypeDef(asm, owner, args), row);
      }
      case Table.MemberRef: {
        const parent = md.token(Table.MemberRef, row, 'Class');
        if (tokenTable(parent) === Table.MethodDef) return this.resolveMethod(asm, parent, env);
        const owner = this.fromToken(asm, parent, env);
        const name = md.string(Table.MemberRef, row, 'Name');
        const sig = parseMethodSig(md.blob(Table.MemberRef, row, 'Signature'));
        const sigEnv: GenericEnv = {
          typeArgs: owner.typeArgs,
          methodArgs: Array.from({ length: sig.genericParamCount }, (_, i) => this.placeholder(i)),
        };
        const ret = this.fromSig(asm, sig.returnType, sigEnv);
        const params = sig.params.slice(0, sig.requiredCount).map((p) => this.fromSig(asm, p, sigEnv));
        for (const c of this.methodsWithBases(owner, name)) {
          const s = c.openSignature;
          if (
            s.returnType === ret &&
            s.params.length === params.length &&
            s.params.every((p, i) => p === params[i]) &&
            c.genericParamCount === sig.genericParamCount
          )
            return c;
        }
        throw new ClrError('MissingDependency', `Method ${owner.name}::${name} was not found.`);
      }
      case Table.MethodSpec: {
        const def = this.resolveMethod(asm, md.token(Table.MethodSpec, row, 'Method'), env);
        const args = parseMethodSpec(md.blob(Table.MethodSpec, row, 'Instantiation')).map((s) =>
          this.fromSig(asm, s, env),
        );
        return this.instantiateMethod(def, args);
      }
      default:
        throw new ClrError('BadImage', `Token 0x${token.toString(16)} is not a method.`);
    }
  }

  /** A Field or MemberRef token of a field as a field of a loaded type. `env` gives the type arguments of the caller. */
  resolveField(asm: Assembly, token: number, env: GenericEnv = NO_ENV): FieldInfo {
    const md = asm.md;
    const row = tokenRow(token);
    const find = (owner: LoadedType, fieldRow: number): FieldInfo => {
      const f =
        owner.instanceFields.find((x) => x.row === fieldRow) ??
        owner.staticFields.find((x) => x.row === fieldRow);
      if (!f) throw new ClrError('TypeLoad', `Field row ${fieldRow} does not belong to ${owner.name}.`);
      return f;
    };
    switch (tokenTable(token)) {
      case Table.Field: {
        const ownerRow = this.index(asm).ownerOfField(row);
        const args = this.genericParamCount(asm, ownerRow) > 0 ? env.typeArgs : [];
        return find(this.loadTypeDef(asm, ownerRow, args), row);
      }
      case Table.MemberRef: {
        const owner = this.fromToken(asm, md.token(Table.MemberRef, row, 'Class'), env);
        const name = md.string(Table.MemberRef, row, 'Name');
        for (let c: LoadedType | null = owner; c; c = c.base) {
          const f =
            c.instanceFields.find((x) => x.name === name) ?? c.staticFields.find((x) => x.name === name);
          if (f) return f;
        }
        throw new ClrError('MissingDependency', `Field ${owner.name}::${name} was not found.`);
      }
      default:
        throw new ClrError('BadImage', `Token 0x${token.toString(16)} is not a field.`);
    }
  }

  /** Methods called `name` on a type and then on its bases (for a MemberRef the declaring type may be derived). */
  private *methodsWithBases(t: LoadedType, name: string): Generator<MethodInfo> {
    for (let c: LoadedType | null = t; c; c = c.base) {
      for (const m of c.methods) if (m.name === name) yield m;
    }
    if (t.isInterface) for (const i of t.interfaces) for (const m of i.methods) if (m.name === name) yield m;
  }

  /** A method of `t` by name; a convenience for tests and host code. */
  findMethod(t: LoadedType, name: string, paramCount?: number): MethodInfo {
    for (const m of this.methodsWithBases(t, name)) {
      if (paramCount === undefined || m.sig.params.length === paramCount) return m;
    }
    throw new ClrError('MissingDependency', `Method ${t.name}::${name} was not found.`);
  }

  // ---- Method tables ------------------------------------------------------------------------------------------

  buildMethodTable(t: LoadedType): void {
    buildMethodTable(this, t);
  }

  isAssignable(from: LoadedType, to: LoadedType): boolean {
    return isAssignable(this, from, to);
  }

  /** The method that runs for `decl` (virtual or interface) on an object of type `t`; null when there is none. */
  resolveVirtual(t: LoadedType, decl: MethodInfo): MethodInfo | null {
    return resolveVirtual(this, t, decl);
  }

  /** The implementation of an interface method, including a static virtual one, in `t`. */
  resolveInterfaceMethod(t: LoadedType, decl: MethodInfo): MethodInfo | null {
    return resolveInterfaceMethod(this, t, decl);
  }

  /** Loads a type by the name this system prints, such as `System.Collections.Generic.List`1<System.Int32>[]`. */
  loadByName(name: string, assemblies: Assembly[] = [this.corelib]): LoadedType {
    return loadTypeName(this, parseTypeName(name), assemblies);
  }
}

/** Type pointers are numbers above the memory of a program, so no reference can be mistaken for one. */
