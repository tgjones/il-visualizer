import type { LoadedType } from '../types/index.ts';
import { arg, native, override, type NativeFn } from './natives.ts';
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

override(
  'System.RuntimeTypeHandle::CanCastTo',
  'The real code compares the MethodTables of the two types.',
  (it, _m, base) => {
    const from = it.typeOfObject(arg(it, base, 0));
    const to = it.typeOfObject(arg(it, base, 1));
    return from === to || it.ts.isAssignable(from, to) ? 1 : 0;
  },
);

/** `Activator`-style creation of a closed generic type that has the same definition as the given one. */
const createForOtherParameters: NativeFn = (it, m, base) => {
  const open = it.typeOfObject(arg(it, base, 0));
  const args = m.signature.params.slice(1).map((_p, i) => it.typeOfObject(arg(it, base, i + 1)));
  const t = it.ts.loadTypeDef(open.asm!, open.row, args);
  return construct(it, t);
};
override(
  'System.RuntimeTypeHandle::CreateInstanceForAnotherGenericParameter',
  'The real code asks the runtime to build and instantiate a type through a QCall.',
  createForOtherParameters,
);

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
