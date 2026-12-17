import { Table, makeToken } from '../pe/index.ts';
import type { Assembly } from '../pe/index.ts';
import type { LoadedType } from '../types/index.ts';
import { arg, native, override, pinvoke } from './natives.ts';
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

// `MetadataImport.GetNamespace(IntPtr scope, int token, out byte* name)`: the namespace of a TypeDef, as a pointer to
// null-terminated UTF-8 bytes. The result is an HRESULT.
native('System.Reflection.MetadataImport::GetNamespace', (it, _m, base) => {
  const asm = assemblyOfScope(it, it.readNat(base));
  const token = it.dv.getInt32(base + 8, true);
  const out = it.readNat(base + 16);
  const ns = asm.md.string(Table.TypeDef, token & 0xffffff, 'Namespace');
  const s = scopes(it);
  const key = `${asm.name}\0${ns}`;
  let p = s.strings.get(key);
  if (p === undefined) {
    const bytes = new TextEncoder().encode(ns);
    p = it.heap.allocPermanent(bytes.length + 1);
    new Uint8Array(it.mem.dv.buffer, p, bytes.length).set(bytes);
    it.mem.dv.setUint8(p + bytes.length, 0);
    s.strings.set(key, p);
  }
  it.writeNat(out, p);
  return 0;
});
