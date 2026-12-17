import { Table, makeToken, tokenRow, tokenTable } from '../pe/index.ts';
import { decodeAttribute } from '../pe/attributes.ts';
import type { PrimitiveName } from '../pe/signature.ts';
import type { Assembly } from '../pe/index.ts';
import { NO_ENV, type LoadedType } from '../types/index.ts';
import { arg, native, override, pinvoke, type NativeFn } from './natives.ts';
import type { Interpreter } from './interp.ts';

// Reflection over `RuntimeType` objects, only as far as the supported libraries need it. A type object stands for a
// `LoadedType` (`Interpreter.typeObject`), and every generic instantiation is a loaded type of its own.

/** A new instance of a class, with its parameterless constructor run. */
export function construct(it: Interpreter, t: LoadedType): number {
  const obj = it.heap.allocObject(t);
  const ctor = t.methods.find((m) => m.name === '.ctor' && !m.isStatic && m.signature.params.length === 0);
  if (ctor) it.invoke(ctor, [obj]);
  return obj;
}

/** A type of CoreLib by name and generic arguments. */
export function coreGeneric(it: Interpreter, ns: string, name: string, args: LoadedType[]): LoadedType {
  const row = it.ts.corelib.findType(ns, name);
  if (!row) it.raise('System.TypeLoadException', `${ns}.${name}`);
  return it.ts.loadTypeDef(it.ts.corelib, row, args);
}

// `TypeHandle.CanCastTo_NoCacheLookup(nint from, nint to)`: the cast check that the real code makes when its cache has
// no answer. The code in front of it (`CanCastTo`, `TryCanCastTo`, the cache) runs as it is.
native('System.Runtime.CompilerServices.TypeHandle::CanCastTo_NoCacheLookup', (it, _m, base) => {
  const from = it.heap.typeTable.type(it.readNat(base));
  const to = it.heap.typeTable.type(it.readNat(base + 8));
  return from === to || it.ts.isAssignable(from, to) ? 1 : 0;
});

// The QCall `CreateInstanceForAnotherGenericParameter(QCallTypeHandle baseType, IntPtr* typeHandles, int count,
// ObjectHandleOnStack result)`: an instance of the generic type of `baseType`, with other type arguments.
native('System.RuntimeTypeHandle::CreateInstanceForAnotherGenericParameter', (it, _m, base) => {
  const open = it.heap.typeTable.type(it.readNat(base + 8));
  const handles = it.readNat(base + 16);
  const count = it.dv.getInt32(base + 24, true);
  const args = Array.from({ length: count }, (_, i) => it.heap.typeTable.type(it.readNat(handles + 8 * i)));
  it.heap.writeRef(arg(it, base, 4), construct(it, it.ts.loadTypeDef(open.asm!, open.row, args)));
});

// ---- The default comparers --------------------------------------------------------------------------------------
// `EqualityComparer<T>.Default` and `Comparer<T>.Default` pick their class by reflection over `typeof(T)`
// (`typeof(IEquatable<>).MakeGenericType(...)`). The same choices are made here from the loaded type.

const isNullable = (t: LoadedType): boolean => t.kind === 'struct' && t.name.startsWith('System.Nullable`1<');

function comparer(
  it: Interpreter,
  t: LoadedType,
  interfaceName: string,
  generic: string,
  rest: string,
): LoadedType {
  const ns = 'System.Collections.Generic';
  const implemented = it.ts.isAssignable(t, coreGeneric(it, 'System', interfaceName, [t]));
  if (implemented) return coreGeneric(it, ns, generic, [t]);
  if (isNullable(t)) return coreGeneric(it, ns, `Nullable${rest}`, [t.typeArgs[0]]);
  if (t.isEnum) return coreGeneric(it, ns, `Enum${rest}`, [t]);
  return coreGeneric(it, ns, `Object${rest}`, [t]);
}

override(
  'System.Collections.Generic.ComparerHelpers::CreateDefaultEqualityComparer',
  'The real code uses reflection (`MakeGenericType`, `GetGenericTypeDefinition`) over typeof(T).',
  (it, _m, base) => {
    const t = it.typeOfObject(arg(it, base, 0));
    if (t === it.ts.string)
      return construct(it, it.ts.core('System.Collections.Generic', 'StringEqualityComparer'));
    return construct(it, comparer(it, t, 'IEquatable`1', 'GenericEqualityComparer`1', 'EqualityComparer`1'));
  },
);

override(
  'System.Collections.Generic.ComparerHelpers::CreateDefaultComparer',
  'The real code uses reflection (`MakeGenericType`, `GetGenericTypeDefinition`) over typeof(T).',
  (it, _m, base) => {
    const t = it.typeOfObject(arg(it, base, 0));
    return construct(it, comparer(it, t, 'IComparable`1', 'GenericComparer`1', 'Comparer`1'));
  },
);

// ---- Type handles -----------------------------------------------------------------------------------------------

const COR_ELEMENT: Record<string, number> = {
  'System.Boolean': 0x02,
  'System.Char': 0x03,
  'System.SByte': 0x04,
  'System.Byte': 0x05,
  'System.Int16': 0x06,
  'System.UInt16': 0x07,
  'System.Int32': 0x08,
  'System.UInt32': 0x09,
  'System.Int64': 0x0a,
  'System.UInt64': 0x0b,
  'System.Single': 0x0c,
  'System.Double': 0x0d,
  'System.String': 0x0e,
  'System.IntPtr': 0x18,
  'System.UIntPtr': 0x19,
  'System.Object': 0x1c,
};

/** The `CorElementType` of a type: an enum has that of its underlying type. */
function corElementType(t: LoadedType): number {
  if (t.isEnum) return corElementType(t.instanceFields[0].shape);
  switch (t.kind) {
    case 'szarray':
      return 0x1d;
    case 'array':
      return 0x14;
    case 'byref':
      return 0x10;
    case 'ptr':
      return 0x0f;
    case 'fnptr':
      return 0x1b;
    case 'struct':
      return COR_ELEMENT[t.name] ?? 0x11;
    default:
      return COR_ELEMENT[t.name] ?? 0x12;
  }
}

native('System.Runtime.CompilerServices.TypeHandle::GetCorElementType', (it, _m, base) =>
  corElementType(it.heap.typeTable.type(it.readNat(base))),
);

native('System.Runtime.CompilerServices.MethodTable::GetPrimitiveCorElementType', (it, _m, base) =>
  corElementType(it.heap.typeTable.type(arg(it, base, 0))),
);

// ---- Activator --------------------------------------------------------------------------------------------------
// `new T()` in generic code and `Activator.CreateInstance` run their IL. It asks the runtime how to make an instance
// of a type: a function that allocates it, and its parameterless constructor (`GetActivationInfo`, a QCall).

native('System.RuntimeTypeHandle::GetActivationInfo', (it, _m, base) => {
  const t = it.typeOfObject(it.mem.readRef(arg(it, base, 0)));
  const ctor = t.methods.find((m) => m.name === '.ctor' && !m.isStatic && m.signature.params.length === 0);
  if (t.isInterface) it.raise('System.MissingMethodException', 'Cannot create an instance of an interface.');
  if (t.isAbstract) it.raise('System.MissingMethodException', 'Cannot create an abstract class.');
  if (t.kind === 'class' && !ctor)
    it.raise('System.MissingMethodException', 'No parameterless constructor defined.');
  const alloc = it.ts
    .core('System', 'RuntimeTypeHandle')
    .methods.find((m) => m.name === 'InternalAllocNoChecks_FastPath')!;
  it.writeNat(arg(it, base, 1), it.functionPointer(alloc));
  it.writeNat(arg(it, base, 2), it.heap.typeTable.pointer(t));
  it.writeNat(arg(it, base, ctor && t.kind === 'struct' ? 4 : 3), ctor ? it.functionPointer(ctor) : 0);
  // A struct without a constructor is made by zeroing, which is always public.
  it.mem.writeI32(arg(it, base, 5), !ctor || (ctor.flags & 7) === 6 ? 1 : 0);
});

// ---- Type handles, continued ------------------------------------------------------------------------------------

// Every loaded type is closed: there are no generic parameters to find in one.
native('System.RuntimeTypeHandle::ContainsGenericVariables', () => 0);
native('System.RuntimeTypeHandle::IsGenericVariable', () => 0);

// `GetDeclaringTypeHandle(IntPtr)`: the type pointer of the type that a nested type is in, or 0.
native('System.RuntimeTypeHandle::GetDeclaringTypeHandle', (it, _m, base) => {
  const t = it.heap.typeTable.type(it.readNat(base));
  const outer = t.asm ? t.asm.enclosingOf(t.row) : 0;
  if (!outer) return 0;
  const arity = it.ts.index(t.asm!).genericParams(makeToken(Table.TypeDef, outer)).length;
  return it.heap.typeTable.pointer(it.ts.loadTypeDef(t.asm!, outer, t.typeArgs.slice(0, arity)));
});

// `GetElementTypeHandle(IntPtr)`: the type pointer of the element of an array, pointer or `ref` type, or 0.
native('System.RuntimeTypeHandle::GetElementTypeHandle', (it, _m, base) => {
  const e = it.heap.typeTable.type(it.readNat(base)).element;
  return e ? it.heap.typeTable.pointer(e) : 0;
});

// ---- Value types ------------------------------------------------------------------------------------------------
// `ValueType.Equals` and `GetHashCode` work on the bytes of a struct when they can, and otherwise on its first field.
// The runtime tells them which case a struct is.

/** Whether the bytes of two values of the type are equal exactly when the values are: no references, no floating
 *  point numbers and no padding. */
function canCompareBits(t: LoadedType): boolean {
  if (t.instanceFields.length === 0) return true;
  let total = 0;
  for (const f of t.instanceFields) {
    const s = f.shape;
    if (s.isReference || s.hasRefs) return false;
    if (s.name === 'System.Single' || s.name === 'System.Double') return false;
    if (s.kind === 'struct' && !s.isPrimitive && !s.isEnum && !canCompareBits(s)) return false;
    total += s.size;
  }
  return total === t.size;
}

pinvoke('MethodTable_CanCompareBitsOrUseFastGetHashCode', (it, _m, base) =>
  canCompareBits(it.heap.typeTable.type(it.readNat(base))) ? 1 : 0,
);

// `ValueType.GetHashCodeStrategy(MethodTable*, ObjectHandleOnStack, out uint offset, out uint size, out MethodTable*)`
// returns how to hash a struct that cannot be hashed by its bytes: by its first field, which is a reference (1), a
// double (2), a float (3), plain bytes (4) or a struct whose own `GetHashCode` is used (5); 0 when it has no fields.
pinvoke('ValueType_GetHashCodeStrategy', (it, _m, base) => {
  const t = it.heap.typeTable.type(it.readNat(base));
  const f = t.instanceFields[0];
  if (!f) return 0;
  it.dv.setUint32(it.readNat(base + 16), f.offset, true);
  it.dv.setUint32(it.readNat(base + 24), f.shape.size, true);
  const s = f.shape;
  if (s.isReference) return 1;
  if (s.name === 'System.Double') return 2;
  if (s.name === 'System.Single') return 3;
  if (s.kind === 'struct' && !s.isPrimitive && !s.isEnum && !canCompareBits(s)) {
    it.writeNat(it.readNat(base + 32), it.heap.typeTable.pointer(s));
    return 5;
  }
  return 4;
});

native('System.Runtime.CompilerServices.MethodTable::GetNumInstanceFieldBytes', (it, _m, base) => {
  const t = it.heap.typeTable.type(arg(it, base, 0));
  return t.kind === 'struct' ? t.size : t.instanceSize - 16;
});

// ---- Fields -----------------------------------------------------------------------------------------------------
// `RuntimeTypeHandle.GetFields(MethodTable*, IntPtr* result, int* count)` lists the fields that a type declares, as
// field pointers, in metadata order. It sets `count` and returns true when `result` had room for them all.
// Literals have no storage here, so they are not listed.
pinvoke('RuntimeTypeHandle_GetFields', (it, _m, base) => {
  const t = it.heap.typeTable.type(it.readNat(base));
  const fields = [...t.instanceFields, ...t.staticFields].sort((a, b) => a.row - b.row);
  const result = it.readNat(base + 8);
  const countAt = it.readNat(base + 16);
  const room = it.dv.getInt32(countAt, true);
  it.dv.setInt32(countAt, fields.length, true);
  if (result === 0 || room < fields.length) return 0;
  fields.forEach((f, i) => it.writeNat(result + 8 * i, it.fieldPointer(f)));
  return 1;
});

// The QCall `RuntimeTypeHandle.GetInterfaces(MethodTable*, ObjectHandleOnStack result)`: a `RuntimeType[]` of the
// interfaces that the type implements.
pinvoke('RuntimeTypeHandle_GetInterfaces', (it, _m, base) => {
  const ifaces = it.heap.typeTable.type(it.readNat(base)).interfaces;
  const arr = it.heap.allocArray(it.ts.arrayOf(it.ts.core('System', 'RuntimeType'), 1, true), ifaces.length);
  it.heap.writeRef(arg(it, base, 1), arr);
  ifaces.forEach((t, i) => it.heap.writeRef(it.heap.elementAddress(arr, i), it.typeObject(t)));
  return 0;
});

// The QCall `Signature.Init(ObjectHandleOnStack this, void* pCorSig, int cCorSig, RuntimeFieldHandleInternal field,
// RuntimeMethodHandleInternal method)`: for a field, the `RuntimeType` of the field; signatures of methods are not
// supported.
pinvoke('Signature_Init', (it, _m, base) => {
  const field = arg(it, base, 3);
  if (field === 0) it.raise('System.NotSupportedException', 'Reflection over method signatures is not supported.');
  const sig = it.mem.readRef(arg(it, base, 0));
  const t = it.ts.core('System', 'Signature');
  const at = sig + t.instanceFields.find((x) => x.name === '_returnTypeORfieldType')!.offset;
  it.heap.writeRef(at, it.typeObject(it.ts.fieldType(it.fieldOfHandle(field))));
  return 0;
});

// The QCall `RuntimeFieldHandle.GetValue(IntPtr field, ObjectHandleOnStack instance, QCallTypeHandle fieldType,
// QCallTypeHandle declaringType, int* isClassInitialized, ObjectHandleOnStack result)`: the value of a field, boxed
// when it is a value type (a `Nullable<T>` without a value is null).
pinvoke('RuntimeFieldHandle_GetValue', (it, _m, base) => {
  const f = it.fieldOfHandle(arg(it, base, 0));
  const ft = it.heap.typeTable.type(it.readNat(base + 24));
  let at: number;
  if (f.flags & 0x10) {
    it.runStaticConstructor(f.owner);
    at = it.heap.staticsOf(f.owner) + f.offset;
  } else {
    const obj = it.mem.readRef(arg(it, base, 1));
    at = obj + f.offset + (f.owner.isValueType ? 8 : 0);
  }
  const result = arg(it, base, 7);
  if (ft.isReference) it.heap.writeRef(result, it.mem.readRef(at));
  else if (ft.kind === 'struct' && ft.asm === it.ts.corelib && ft.name.startsWith('System.Nullable`1')) {
    const has = ft.instanceFields.find((x) => x.name === 'hasValue')!;
    const val = ft.instanceFields.find((x) => x.name === 'value')!;
    if (it.dv.getUint8(at + has.offset) === 0) it.heap.writeRef(result, 0);
    else {
      const box = it.heap.allocBox(ft.typeArgs[0]);
      it.heap.copyValue(box + 8, at + val.offset, ft.typeArgs[0]);
      it.heap.writeRef(result, box);
    }
  } else {
    const box = it.heap.allocBox(ft);
    it.heap.copyValue(box + 8, at, ft);
    it.heap.writeRef(result, box);
  }
  it.dv.setInt32(arg(it, base, 6), 1, true);
  return 0;
});

// `RuntimeFieldHandle.IsFastPathSupported(RtFieldInfo)`: no field is read by its offset, so every access goes through
// the `RuntimeFieldHandle_GetValue` and `SetValue` QCalls.
native('System.RuntimeFieldHandle::IsFastPathSupported', () => 0);

native('System.RuntimeFieldHandle::GetAttributes', (it, _m, base) => it.fieldOfHandle(arg(it, base, 0)).flags & 0xffff);

// ---- Modules and metadata -------------------------------------------------------------------------------------
// Each assembly has one `RuntimeAssembly` and one `RuntimeModule` object. The native handle of a module (`m_pData`)
// and the metadata import of its scope are both `SCOPE_BASE` and the index of the assembly, and the metadata import
// QCalls read the metadata of that assembly.

const SCOPE_BASE = 0x7200_0000;

interface Scopes {
  assemblies: Assembly[];
  modules: Map<Assembly, number>;
  assemblyObjects: Map<Assembly, number>;
  strings: Map<string, number>;
}
const scopesOf = new WeakMap<Interpreter, Scopes>();

function scopes(it: Interpreter): Scopes {
  let s = scopesOf.get(it);
  if (!s) {
    const st: Scopes = { assemblies: [], modules: new Map(), assemblyObjects: new Map(), strings: new Map() };
    s = st;
    scopesOf.set(it, st);
    it.heap.rootProviders.add((visit) => {
      for (const m of [st.modules, st.assemblyObjects])
        for (const [k, addr] of m) visit({ get: () => addr, set: (v) => m.set(k, v), interior: false });
    });
  }
  return s;
}

function scopeOf(it: Interpreter, asm: Assembly): number {
  const s = scopes(it);
  let i = s.assemblies.indexOf(asm);
  if (i < 0) i = s.assemblies.push(asm) - 1;
  return SCOPE_BASE + i;
}

function assemblyOfScope(it: Interpreter, scope: number): Assembly {
  const asm = scopes(it).assemblies[scope - SCOPE_BASE];
  if (!asm) it.raise('System.AccessViolationException', `0x${scope.toString(16)} is not a metadata scope.`);
  return asm;
}

function setField(it: Interpreter, obj: number, t: LoadedType, name: string, v: number): void {
  const f = t.instanceFields.find((x) => x.name === name)!;
  if (f.shape.size === 8) it.writeNat(obj + f.offset, v);
  else it.heap.writeRef(obj + f.offset, v);
}

function runtimeAssembly(it: Interpreter, asm: Assembly): number {
  const s = scopes(it);
  let a = s.assemblyObjects.get(asm);
  if (a === undefined) {
    const t = it.ts.core('System.Reflection', 'RuntimeAssembly');
    a = it.heap.allocObject(t);
    s.assemblyObjects.set(asm, a);
    setField(it, a, t, 'm_assembly', scopeOf(it, asm));
  }
  return a;
}

function runtimeModule(it: Interpreter, asm: Assembly): number {
  const s = scopes(it);
  let m = s.modules.get(asm);
  if (m === undefined) {
    const t = it.ts.core('System.Reflection', 'RuntimeModule');
    m = it.heap.allocObject(t);
    s.modules.set(asm, m);
    setField(it, m, t, 'm_pData', scopeOf(it, asm));
    setField(it, m, t, 'm_runtimeAssembly', runtimeAssembly(it, asm));
  }
  return m;
}

/** The assembly that defines a type (that of the element, for an array). */
function assemblyOfType(it: Interpreter, t: LoadedType): Assembly {
  while (t.element) t = t.element;
  return t.asm ?? it.ts.corelib;
}

// `RuntimeTypeHandle.GetModuleIfExists(RuntimeType)`: the module object of the assembly that defines the type.
native('System.RuntimeTypeHandle::GetModuleIfExists', (it, _m, base) =>
  runtimeModule(it, assemblyOfType(it, it.typeOfObject(arg(it, base, 0)))),
);

// `RuntimeTypeHandle.GetAssemblyIfExists(RuntimeType)`: the assembly object of the assembly that defines the type.
native('System.RuntimeTypeHandle::GetAssemblyIfExists', (it, _m, base) =>
  runtimeAssembly(it, assemblyOfType(it, it.typeOfObject(arg(it, base, 0)))),
);

// `RuntimeTypeHandle.GetToken(RuntimeType)`: the TypeDef token of the type.
native('System.RuntimeTypeHandle::GetToken', (it, _m, base) => {
  let t = it.typeOfObject(arg(it, base, 0));
  while (t.element) t = t.element;
  return t.asm ? makeToken(Table.TypeDef, t.row) : 0;
});

// The QCall `ModuleHandle.GetModuleType(QCallModule, ObjectHandleOnStack)`: the `<Module>` type is not supported, so
// the module has no type object, and a type is never global.
native('System.ModuleHandle::GetModuleType', () => 0);

// `MetadataImport.GetMetadataImport(RuntimeModule)`: the scope of the module.
native('System.Reflection.MetadataImport::GetMetadataImport', (it, _m, base) => {
  const module = arg(it, base, 0);
  const t = it.ts.core('System.Reflection', 'RuntimeModule');
  return it.readNat(module + t.instanceFields.find((x) => x.name === 'm_pData')!.offset);
});

/** Bytes copied once into permanent memory (with a null terminator when asked), by key. */
function permanentBytes(it: Interpreter, key: string, bytes: Uint8Array, terminate = false): number {
  const s = scopes(it);
  let p = s.strings.get(key);
  if (p === undefined) {
    p = it.heap.allocPermanent(bytes.length + 1);
    it.mem.u8.set(bytes, p);
    if (terminate) it.mem.dv.setUint8(p + bytes.length, 0);
    s.strings.set(key, p);
  }
  return p;
}

// `MetadataImport.GetNamespace(IntPtr scope, int token, out byte* name)`: the namespace of a TypeDef, as a pointer to
// null-terminated UTF-8 bytes. The result is an HRESULT.
native('System.Reflection.MetadataImport::GetNamespace', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base));
  const token = it.dv.getInt32(base + 8, true);
  const out = it.readNat(base + 16);
  const ns = asm.md.string(Table.TypeDef, token & 0xffffff, 'Namespace');
  const p = permanentBytes(it, `${asm.name}\0ns\0${ns}`, new TextEncoder().encode(ns), true);
  it.writeNat(out, p);
  return 0;
});

// `RuntimeAssembly.GetTokenInternal(RuntimeAssembly)`: the token of the assembly row, which holds its attributes.
native('System.Reflection.RuntimeAssembly::GetTokenInternal', () => makeToken(Table.Assembly, 1));

// `RuntimeAssembly.GetManifestModule(RuntimeAssembly)`: the one module of the assembly.
native('System.Reflection.RuntimeAssembly::GetManifestModule', (it, _m, base) => {
  const t = it.ts.core('System.Reflection', 'RuntimeAssembly');
  const scope = it.readNat(arg(it, base, 0) + t.instanceFields.find((x) => x.name === 'm_assembly')!.offset);
  return runtimeModule(it, assemblyOfScope(it, scope));
});

// The QCall `MetadataImport.Enum(IntPtr scope, MetadataTokenType type, int parent, int* length, int* shortResult,
// ObjectHandleOnStack longResult)`: the tokens of the rows of a table that belong to `parent`. Only custom attributes
// and the fields of a type are supported. `length` holds the room of `shortResult` and gets the count; a longer list goes into an `int[]`.
const TOKEN_FIELD = 0x04000000;
const TOKEN_CUSTOM_ATTRIBUTE = 0x0c000000;
pinvoke('MetadataImport_Enum', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base));
  const type = it.dv.getInt32(base + 8, true);
  const parent = it.dv.getInt32(base + 16, true);
  const length = it.readNat(base + 24);
  const short = it.readNat(base + 32);
  const long = it.readNat(base + 40);
  if (type !== TOKEN_CUSTOM_ATTRIBUTE && type !== TOKEN_FIELD)
    it.raise('System.NotSupportedException', `Metadata enumeration of ${type}`);
  const m = asm.md;
  const found: number[] = [];
  if (type === TOKEN_FIELD) {
    const [first, end] = m.fieldsOf(tokenRow(parent));
    for (let f = first; f < end; f++) found.push(makeToken(Table.Field, f));
  } else {
    for (let c = 1; c <= m.rows(Table.CustomAttribute); c++)
      if (m.token(Table.CustomAttribute, c, 'Parent') === parent)
        found.push(makeToken(Table.CustomAttribute, c));
  }
  const room = it.dv.getInt32(length, true);
  it.dv.setInt32(length, found.length, true);
  if (found.length <= room) found.forEach((tok, i) => it.dv.setInt32(short + 4 * i, tok, true));
  else {
    const arr = it.heap.allocArray(it.ts.arrayOf(it.ts.core('System', 'Int32'), 1, true), found.length);
    found.forEach((tok, i) => it.dv.setInt32(it.heap.elementAddress(arr, i), tok, true));
    it.heap.writeRef(long, arr);
  }
  return 0;
});

// `MetadataImport.GetCustomAttributeProps(IntPtr scope, int token, out int ctorToken, out ConstArray blob)`: the
// constructor and the encoded arguments of a custom attribute.
native('System.Reflection.MetadataImport::GetCustomAttributeProps', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base));
  const row = it.dv.getInt32(base + 8, true) & 0xffffff;
  const ctor = it.readNat(base + 16);
  const blobAt = it.readNat(base + 24);
  const blob = asm.md.blob(Table.CustomAttribute, row, 'Value');
  it.dv.setInt32(ctor, asm.md.token(Table.CustomAttribute, row, 'Type'), true);
  it.dv.setInt32(blobAt, blob.length, true);
  it.writeNat(blobAt + 8, permanentBytes(it, `${asm.name}\0ca\0${row}`, blob));
  return 0;
});

// `MetadataImport.GetParentToken(IntPtr scope, int token, out int parent)`: the type that declares a method or a
// member reference.
native('System.Reflection.MetadataImport::GetParentToken', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base));
  const token = it.dv.getInt32(base + 8, true);
  const row = tokenRow(token);
  let parent = 0;
  switch (tokenTable(token)) {
    case Table.MethodDef:
      parent = makeToken(Table.TypeDef, it.ts.index(asm).ownerOfMethod(row));
      break;
    case Table.MemberRef:
      parent = asm.md.token(Table.MemberRef, row, 'Class');
      break;
    default:
      it.raise('System.NotSupportedException', `The parent of token 0x${token.toString(16)}`);
  }
  it.dv.setInt32(it.readNat(base + 16), parent, true);
  return 0;
});

// `MetadataImport.GetFieldDefProps(IntPtr scope, int token, out int attributes)`.
native('System.Reflection.MetadataImport::GetFieldDefProps', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base));
  const row = tokenRow(it.dv.getInt32(base + 8, true));
  it.dv.setInt32(it.readNat(base + 16), asm.md.get(Table.Field, row, 'Flags'), true);
  return 0;
});

// The QCall `ModuleHandle.ResolveType(QCallModule, int token, IntPtr* typeArgs, int typeArgCount, IntPtr* methodArgs,
// int methodArgCount, ObjectHandleOnStack result)`: the type of a TypeDef, TypeRef or TypeSpec token.
pinvoke('ModuleHandle_ResolveType', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base + 8));
  const token = it.dv.getInt32(base + 16, true);
  if (it.dv.getInt32(base + 32, true) !== 0 || it.dv.getInt32(base + 48, true) !== 0)
    it.raise('System.NotSupportedException', 'Resolving a type in a generic context');
  it.heap.writeRef(arg(it, base, 7), it.typeObject(it.ts.fromToken(asm, token, NO_ENV)));
  return 0;
});

// `MetadataImport.GetSigOfMethodDef(IntPtr scope, int token, out ConstArray signature)` and `GetMemberRefProps`: the
// signature blob of a method definition or a member reference.
function methodSignature(table: number): NativeFn {
  return (it, _m, base) => {
    const asm = assemblyOfScope(it, it.readNat(base));
    const token = it.dv.getInt32(base + 8, true);
    const out = it.readNat(base + 16);
    if (tokenTable(token) !== table)
      it.raise('System.BadImageFormatException', `Token 0x${token.toString(16)}`);
    const blob = asm.md.blob(table, tokenRow(token), 'Signature');
    it.dv.setInt32(out, blob.length, true);
    it.writeNat(out + 8, permanentBytes(it, `${asm.name}\0sig\0${token}`, blob));
    return 0;
  };
}
native('System.Reflection.MetadataImport::GetSigOfMethodDef', methodSignature(Table.MethodDef));
native('System.Reflection.MetadataImport::GetMemberRefProps', methodSignature(Table.MemberRef));

// The QCall `ModuleHandle.ResolveMethod(QCallModule, int token, IntPtr* typeArgs, int typeArgCount, IntPtr* methodArgs,
// int methodArgCount)`: the method pointer of a MethodDef or MemberRef token.
pinvoke('ModuleHandle_ResolveMethod', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base + 8));
  const token = it.dv.getInt32(base + 16, true);
  if (it.dv.getInt32(base + 32, true) !== 0 || it.dv.getInt32(base + 48, true) !== 0)
    it.raise('System.NotSupportedException', 'Resolving a method in a generic context');
  return it.functionPointer(it.ts.resolveMethod(asm, token));
});

// `RuntimeMethodHandle.GetLoaderAllocatorInternal(RuntimeMethodHandleInternal)`: no type is collectible, so there are no
// loader allocators.
native('System.RuntimeMethodHandle::GetLoaderAllocatorInternal', () => 0);

// The QCall `RuntimeMethodHandle.IsCAVisibleFromDecoratedType(QCallTypeHandle attributeType, RuntimeMethodHandleInternal
// ctor, QCallTypeHandle decoratedType, QCallModule decoratedModule)`: whether code of the decorated type could call
// the constructor (or only see the type, when the handle is empty). A public constructor of a public type is visible
// everywhere; inside the same assembly, anything but a private constructor is.
pinvoke('RuntimeMethodHandle_IsCAVisibleFromDecoratedType', (it, _m, base) => {
  const attr = it.heap.typeTable.type(it.readNat(base + 8));
  const handle = it.readNat(base + 16);
  const sameAssembly = attr.asm === assemblyOfScope(it, it.readNat(base + 48));
  // Without a constructor (the empty handle), only the type counts.
  const access = handle === 0 ? 6 : it.methodOfPointer(handle).flags & 7;
  const typeVisible = (attr.typeFlags & 7) === 1 || (attr.typeFlags & 7) === 2;
  if (access === 6 && (typeVisible || sameAssembly)) return 1;
  return sameAssembly && (access === 3 || access === 5 || access === 4 || access === 2) ? 1 : 0;
});

// `RuntimeTypeHandle.GetAttributes(RuntimeType)`: the TypeAttributes. An array is public and sealed.
native('System.RuntimeTypeHandle::GetAttributes', (it, _m, base) => {
  const t = it.typeOfObject(arg(it, base, 0));
  return t.asm && !t.element ? t.typeFlags : 0x101;
});

// The QCall `CustomAttribute.CreateCustomAttributeInstance(QCallModule, ObjectHandleOnStack attributeType,
// ObjectHandleOnStack ctor, IntPtr* blob, IntPtr blobEnd, int* namedArgs, ObjectHandleOnStack result)`: decodes the
// fixed arguments of an attribute blob and runs the constructor. The named arguments are left to the managed code,
// which reads them from the rest of the blob, after `blob` and `namedArgs` have moved past the fixed ones; only
// attributes without any are supported.
pinvoke('CustomAttribute_CreateCustomAttributeInstance', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base + 8));
  const attrType = it.typeOfObject(it.mem.readRef(arg(it, base, 2)));
  const ctorObj = it.mem.readRef(arg(it, base, 3));
  const ctorType = it.ts.core('System.Reflection', 'RuntimeConstructorInfo');
  const ctor = it.methodOfPointer(
    it.readNat(ctorObj + ctorType.instanceFields.find((f) => f.name === 'm_handle')!.offset),
  );
  // The arguments are read first: running the constructor reuses their stack slots.
  const blobSlot = arg(it, base, 4);
  const namedCount = arg(it, base, 6);
  const result = arg(it, base, 7);
  const start = it.readNat(blobSlot);
  const end = arg(it, base, 5);
  const decoded = decodeAttribute(it.mem.u8.slice(start, end), ctor.sig, {
    typeName: (token) => asm.typeName(token),
    enumUnderlying: (name) => {
      const e = it.ts.loadByName(name, [asm, it.ts.corelib]);
      return e.instanceFields[0].shape.name.replace(/^System\./, '') as PrimitiveName;
    },
  });
  if (decoded.named.length > 0)
    it.raise('System.NotSupportedException', 'A custom attribute with named arguments');
  const args = decoded.fixed.map((v) => {
    if (typeof v === 'string') return it.heap.newString(v);
    if (typeof v === 'boolean') return v ? 1 : 0;
    if (typeof v === 'number' || typeof v === 'bigint') return v;
    return it.raise('System.NotSupportedException', 'A custom attribute argument of this kind');
  });
  const obj = it.heap.allocObject(attrType);
  it.invoke(ctor, [obj, ...args]);
  it.writeNat(blobSlot, end); // what is left is the count of named arguments, which is 0
  it.dv.setInt32(namedCount, 0, true);
  it.heap.writeRef(result, obj);
  return 0;
});

// The QCall `Array.InternalCreate(QCallTypeHandle elementType, int rank, int* lengths, int* lowerBounds, bool
// fromArrayType, ObjectHandleOnStack result)`: a new array. Lower bounds other than 0 are not supported.
pinvoke('Array_CreateInstance', (it, _m, base) => {
  const elem = it.heap.typeTable.type(it.readNat(base + 8));
  const rank = it.dv.getInt32(base + 16, true);
  const lengths = it.readNat(base + 24);
  const bounds = it.readNat(base + 32);
  const result = arg(it, base, 6);
  const lens = Array.from({ length: rank }, (_, i) => it.dv.getInt32(lengths + 4 * i, true));
  if (
    bounds !== 0 &&
    Array.from({ length: rank }, (_, i) => it.dv.getInt32(bounds + 4 * i, true)).some((b) => b !== 0)
  )
    it.raise('System.NotSupportedException', 'An array with a lower bound other than 0');
  it.heap.writeRef(
    result,
    rank === 1 && bounds === 0
      ? it.heap.allocArray(it.ts.arrayOf(elem, 1, true), lens[0])
      : it.heap.allocMdArray(it.ts.arrayOf(elem, rank, false), lens),
  );
  return 0;
});

// The QCall `RuntimeAssembly.GetResource(QCallAssembly, char* name, uint* length)`: the bytes of an embedded manifest
// resource, or null.
pinvoke('AssemblyNative_GetResource', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base + 8));
  const namePtr = it.readNat(base + 16);
  const length = it.readNat(base + 24);
  let name = '';
  for (let at = namePtr; it.dv.getUint16(at, true) !== 0; at += 2)
    name += String.fromCharCode(it.dv.getUint16(at, true));
  const md = asm.md;
  for (let r = 1; r <= md.rows(Table.ManifestResource); r++) {
    if (
      md.string(Table.ManifestResource, r, 'Name') !== name ||
      md.get(Table.ManifestResource, r, 'Implementation') !== 0
    )
      continue;
    const image = asm.image;
    const start = image.rvaToOffset(image.resourcesRva) + md.get(Table.ManifestResource, r, 'Offset');
    const size = new DataView(image.bytes.buffer, image.bytes.byteOffset + start, 4).getUint32(0, true);
    it.mem.writeU32(length, size);
    return permanentBytes(it, `${asm.name}\0res\0${name}`, image.bytes.subarray(start + 4, start + 4 + size));
  }
  return 0;
});
