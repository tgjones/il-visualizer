import type { Assembly, MethodSig, TypeSig } from '../pe/index.ts';

export type TypeKind = 'class' | 'struct' | 'szarray' | 'array' | 'byref' | 'ptr' | 'fnptr';

/** Used by `LoadedType` to fill in what is computed on first use. Implemented by `TypeSystem`. */
export interface TypeLoader {
  createMethods(t: LoadedType): MethodInfo[];
  createInterfaces(t: LoadedType): { declared: LoadedType[]; all: LoadedType[] };
  buildMethodTable(t: LoadedType): void;
  resolveSignature(m: MethodInfo, open: boolean): ResolvedSignature;
  fieldType(f: FieldInfo): LoadedType;
  loadStatics(t: LoadedType): void;
}

export interface ResolvedSignature {
  returnType: LoadedType;
  params: LoadedType[];
}

/** A pointer-sized, non-object slot that the collector must treat as an interior pointer. */
export interface GcLayout {
  /** Offsets of object references, from the object address (classes) or the start of the value (structs). */
  refOffsets: number[];
  /** Offsets of `ref` fields (interior pointers). */
  interiorOffsets: number[];
}

/** A loaded type: one class, struct, enum, interface, array, pointer or `ref` type, with generic arguments filled in. */
export class LoadedType {
  readonly id: number;
  readonly kind: TypeKind;
  name = '';
  /** The assembly and TypeDef row of the definition; 0 for arrays, pointers and `ref` types. */
  asm: Assembly | null = null;
  row = 0;
  typeFlags = 0;
  typeArgs: LoadedType[] = [];
  /** `typeof(List<>)`: a generic type without its arguments. It has no layout and no methods. */
  isOpenDefinition = false;
  /** Element type of an array, pointer or `ref` type. */
  element: LoadedType | null = null;
  rank = 0;
  isEnum = false;
  isInterface = false;
  isAbstract = false;
  isPrimitive = false;
  /** 0 invariant, 1 covariant, 2 contravariant, for each type parameter. */
  variances: number[] = [];
  base: LoadedType | null = null;

  // ---- Layout -------------------------------------------------------------------------------------------------
  /** The size of a value of this type when it lives in a field, local or array element: 8 for references. */
  size = 0;
  alignment = 1;
  /** Classes: the size of an instance without elements, header included (the BaseSize of CoreCLR). */
  instanceSize = 0;
  /** Classes: the offset after the last instance field, from the object address. */
  fieldsEnd = 0;
  /** A struct contains object references. */
  hasRefs = false;
  /** A struct holds a reference or a `ref` that the collector must find: `hasRefs`, or a `ref` field (`Span<T>`). */
  tracked = false;
  instanceFields: FieldInfo[] = [];
  private statics: FieldInfo[] | null = null;
  gc: GcLayout = { refOffsets: [], interiorOffsets: [] };
  staticSize = 0;
  staticGc: GcLayout = { refOffsets: [], interiorOffsets: [] };
  layoutDone = false;
  /** How a value of this type is stored and loaded (`K` in exec/kinds.ts); -1 until the interpreter needs it. */
  valueKind = -1;
  /** Static constructor state: 0 not run, 1 started (or nothing to run), 3 failed. */
  initState = 0;

  // ---- Method table -------------------------------------------------------------------------------------------
  /** Virtual methods by slot. */
  vtable: MethodInfo[] = [];
  /** Interface method id to its implementation, or null when there is none; filled on demand. */
  readonly itable = new Map<number, MethodInfo | null>();
  /** Methods named by `.override` entries, by the id of the method they replace; filled on demand. */
  explicitImpls: Map<number, MethodInfo> | null = null;
  methodTableBuilt = false;

  private readonly loader: TypeLoader;
  private methodList: MethodInfo[] | null = null;
  private declaredList: LoadedType[] | null = null;
  private allList: LoadedType[] | null = null;

  constructor(id: number, kind: TypeKind, loader: TypeLoader) {
    this.id = id;
    this.kind = kind;
    this.loader = loader;
  }

  get isReference(): boolean {
    return this.kind === 'class' || this.kind === 'szarray' || this.kind === 'array';
  }
  get isValueType(): boolean {
    return this.kind === 'struct';
  }
  /** Identity of the generic definition: instantiations of the same type share it. */
  get defKey(): string {
    return this.asm ? `${this.asm.name}#${this.row}` : this.kind;
  }

  /** Static fields; their layout is computed on first use. */
  get staticFields(): FieldInfo[] {
    if (!this.statics) this.loader.loadStatics(this);
    return this.statics!;
  }
  set staticFields(v: FieldInfo[]) {
    this.statics = v;
  }
  /** Rows of the static fields (literals excluded); `staticFields` is built from them. */
  staticRows: number[] = [];

  /** Methods declared by this type (not inherited). */
  get methods(): MethodInfo[] {
    return (this.methodList ??= this.loader.createMethods(this));
  }
  /** The interfaces named in the declaration of this type. */
  get declaredInterfaces(): LoadedType[] {
    this.fillInterfaces();
    return this.declaredList!;
  }
  /** Every interface this type implements, including those of its base types and of other interfaces. */
  get interfaces(): LoadedType[] {
    this.fillInterfaces();
    return this.allList!;
  }
  private fillInterfaces(): void {
    if (this.allList) return;
    const r = this.loader.createInterfaces(this);
    this.declaredList = r.declared;
    this.allList = r.all;
  }

  toString(): string {
    return this.name;
  }
}

export class FieldInfo {
  readonly id: number;
  readonly owner: LoadedType;
  readonly row: number;
  readonly name: string;
  readonly flags: number;
  readonly sig: TypeSig;
  /** Instance fields: from the object address (classes) or the start of the value. Static fields: in the statics block. */
  offset = 0;
  /** RVA of the initial data of a static field, or 0. */
  rva = 0;
  /** What layout needs to know about the type: a loaded type, or a stand-in for references and pointers. */
  shape: LoadedType;
  private readonly loader: TypeLoader;
  private resolved: LoadedType | null = null;

  constructor(init: {
    id: number;
    owner: LoadedType;
    row: number;
    name: string;
    flags: number;
    sig: TypeSig;
    shape: LoadedType;
    loader: TypeLoader;
  }) {
    this.id = init.id;
    this.owner = init.owner;
    this.row = init.row;
    this.name = init.name;
    this.flags = init.flags;
    this.sig = init.sig;
    this.shape = init.shape;
    this.loader = init.loader;
  }

  get isStatic(): boolean {
    return (this.flags & 0x10) !== 0;
  }
  /** The declared type of the field, loaded on first use. */
  get type(): LoadedType {
    return (this.resolved ??= this.loader.fieldType(this));
  }
}

export class MethodInfo {
  readonly id: number;
  readonly owner: LoadedType;
  readonly asm: Assembly;
  readonly row: number;
  readonly name: string;
  readonly flags: number;
  readonly implFlags: number;
  readonly rva: number;
  /** Arguments of a generic method instantiation; empty otherwise. */
  readonly typeArgs: LoadedType[];
  readonly genericParamCount: number;
  /** For an instantiation of a generic method, the open method. */
  readonly def: MethodInfo | null;
  readonly sig: MethodSig;
  /** Slot in the vtable of the owner, or -1. */
  slot = -1;
  private readonly loader: TypeLoader;
  private resolved: ResolvedSignature | null = null;
  private resolvedOpen: ResolvedSignature | null = null;

  constructor(init: {
    id: number;
    owner: LoadedType;
    asm: Assembly;
    row: number;
    name: string;
    flags: number;
    implFlags: number;
    rva: number;
    typeArgs: LoadedType[];
    genericParamCount: number;
    def: MethodInfo | null;
    sig: MethodSig;
    loader: TypeLoader;
  }) {
    this.id = init.id;
    this.owner = init.owner;
    this.asm = init.asm;
    this.row = init.row;
    this.name = init.name;
    this.flags = init.flags;
    this.implFlags = init.implFlags;
    this.rva = init.rva;
    this.typeArgs = init.typeArgs;
    this.genericParamCount = init.genericParamCount;
    this.def = init.def;
    this.sig = init.sig;
    this.loader = init.loader;
  }

  get isStatic(): boolean {
    return (this.flags & 0x10) !== 0;
  }
  get isVirtual(): boolean {
    return (this.flags & 0x40) !== 0;
  }
  get isFinal(): boolean {
    return (this.flags & 0x20) !== 0;
  }
  get isNewSlot(): boolean {
    return (this.flags & 0x100) !== 0;
  }
  get isAbstract(): boolean {
    return (this.flags & 0x400) !== 0;
  }
  get isConstructor(): boolean {
    return (this.flags & 0x1800) === 0x1800 && (this.name === '.ctor' || this.name === '.cctor');
  }
  get hasThis(): boolean {
    return this.sig.hasThis;
  }
  /** Internal call, P/Invoke or runtime-implemented: no IL to run. */
  get isNative(): boolean {
    return this.rva === 0 && !this.isAbstract;
  }

  /** Return and parameter types with the generic arguments of the owner and of this instantiation filled in. */
  get signature(): ResolvedSignature {
    return (this.resolved ??= this.loader.resolveSignature(this, false));
  }
  /** The same, but the type parameters of a generic method are placeholders: this compares open methods. */
  get openSignature(): ResolvedSignature {
    if (this.typeArgs.length === 0) return this.signature;
    return (this.resolvedOpen ??= this.loader.resolveSignature(this, true));
  }

  toString(): string {
    return `${this.owner.name}::${this.name}`;
  }
}
