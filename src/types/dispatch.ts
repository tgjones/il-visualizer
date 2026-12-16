import { Table } from '../pe/index.ts';
import type { LoadedType, MethodInfo } from './model.ts';
import type { TypeSystem } from './system.ts';

const sameSignature = (a: MethodInfo, b: MethodInfo): boolean => {
  if (a.genericParamCount !== b.genericParamCount) return false;
  const x = a.openSignature;
  const y = b.openSignature;
  return (
    x.returnType === y.returnType &&
    x.params.length === y.params.length &&
    x.params.every((p, i) => p === y.params[i])
  );
};

/**
 * The methods that a class names with `.override` (explicit interface implementations and overrides under another
 * name), by the id of the method they replace.
 */
export function explicitImpls(ts: TypeSystem, t: LoadedType): Map<number, MethodInfo> {
  if (t.explicitImpls) return t.explicitImpls;
  const out = new Map<number, MethodInfo>();
  t.explicitImpls = out;
  if (!t.asm) return out;
  const md = t.asm.md;
  const env = { typeArgs: t.typeArgs, methodArgs: [] };
  for (const row of ts.index(t.asm).methodImplsOf(t.row)) {
    const body = ts.resolveMethod(t.asm, md.token(Table.MethodImpl, row, 'MethodBody'), env);
    const decl = ts.resolveMethod(t.asm, md.token(Table.MethodImpl, row, 'MethodDeclaration'), env);
    out.set(decl.id, body);
  }
  return out;
}

/** Fills the vtable of a class or struct: the slots of its base, with its own virtual methods added or overriding. */
export function buildMethodTable(ts: TypeSystem, t: LoadedType): void {
  if (t.methodTableBuilt) return;
  t.methodTableBuilt = true;
  if (t.base) {
    buildMethodTable(ts, t.base);
    t.vtable = t.base.vtable.slice();
  }
  if (t.isInterface || !t.asm) return;
  const inherited = t.vtable.length;
  for (const m of t.methods) {
    if (!m.isVirtual || m.isStatic) continue;
    let slot = -1;
    if (!m.isNewSlot) {
      for (let i = inherited - 1; i >= 0; i--) {
        const e = t.vtable[i];
        if (e.name === m.name && sameSignature(e, m)) {
          slot = i;
          break;
        }
      }
    }
    if (slot < 0) {
      slot = t.vtable.length;
      t.vtable.push(m);
    } else t.vtable[slot] = m;
    m.slot = slot;
  }
  // `.override` of a method of a base class.
  for (const [declId, body] of explicitImpls(ts, t)) {
    const decl = findById(t, declId);
    if (decl && !decl.owner.isInterface && decl.slot >= 0) t.vtable[decl.slot] = body;
  }
}

const findById = (t: LoadedType, id: number): MethodInfo | undefined => {
  for (let c: LoadedType | null = t; c; c = c.base) for (const m of c.methods) if (m.id === id) return m;
  return undefined;
};

/** The method that runs when `decl`, a virtual method or an interface method, is called on an object of type `t`. */
export function resolveVirtual(ts: TypeSystem, t: LoadedType, decl: MethodInfo): MethodInfo | null {
  if (decl.owner.isInterface) return resolveInterfaceMethod(ts, t, decl);
  buildMethodTable(ts, t);
  return decl.slot >= 0 ? (t.vtable[decl.slot] ?? null) : decl;
}

/**
 * The implementation of an interface method (instance or static) in a type: an `.override`, a public method of the
 * same name and signature in the type or a base class, or a default interface method. Null when there is none,
 * or when two default methods compete.
 */
export function resolveInterfaceMethod(ts: TypeSystem, t: LoadedType, decl: MethodInfo): MethodInfo | null {
  let target = decl;
  if (t !== decl.owner && !t.interfaces.includes(decl.owner)) {
    // Variance: the type implements a compatible instantiation of the interface.
    const i = t.interfaces.find((c) => c.defKey === decl.owner.defKey && isAssignable(ts, c, decl.owner));
    if (!i) return null;
    target = i.methods[decl.owner.methods.indexOf(decl)];
  }
  const hit = t.itable.get(target.id);
  if (hit !== undefined) return hit;
  const impl = findImplementation(ts, t, target);
  t.itable.set(target.id, impl);
  return impl;
}

function findImplementation(ts: TypeSystem, t: LoadedType, decl: MethodInfo): MethodInfo | null {
  buildMethodTable(ts, t);
  for (let c: LoadedType | null = t; c; c = c.base) {
    const explicit = explicitImpls(ts, c).get(decl.id);
    if (explicit) return decl.isStatic ? explicit : (c.vtable[explicit.slot] ?? explicit);
    for (const m of c.methods) {
      if (m.name !== decl.name || m.isStatic !== decl.isStatic || (m.isAbstract && c.isInterface)) continue;
      if (!decl.isStatic && !m.isVirtual) continue;
      if (!sameSignature(m, decl)) continue;
      return decl.isStatic ? m : (t.vtable[m.slot] ?? m);
    }
  }
  return defaultImplementation(ts, t, decl);
}

/** The default interface method for `decl`: its own body or the most specific `.override` in an interface of `t`. */
function defaultImplementation(ts: TypeSystem, t: LoadedType, decl: MethodInfo): MethodInfo | null {
  const found: { iface: LoadedType; body: MethodInfo | null }[] = [];
  if (!decl.isAbstract) found.push({ iface: decl.owner, body: decl });
  for (const j of t.interfaces) {
    const body = explicitImpls(ts, j).get(decl.id);
    if (body) found.push({ iface: j, body: body.isAbstract ? null : body });
  }
  const best = found.filter(
    (a) => !found.some((b) => b !== a && b.iface !== a.iface && b.iface.interfaces.includes(a.iface)),
  );
  return best.length === 1 ? best[0].body : null;
}

/** The underlying primitive of an enum, or the type itself: arrays of such types can be cast to one another. */
const integral = (t: LoadedType): string | null => {
  if (t.isEnum) return integral(t.instanceFields[0].shape);
  if (!t.isPrimitive) return null;
  switch (t.name) {
    case 'System.SByte': case 'System.Byte': return '1';
    case 'System.Int16': case 'System.UInt16': return '2';
    case 'System.Int32': case 'System.UInt32': return '4';
    case 'System.Int64': case 'System.UInt64': case 'System.IntPtr': case 'System.UIntPtr': return '8';
    default: return null;
  }
}; // prettier-ignore

const arrayElementAssignable = (ts: TypeSystem, a: LoadedType, b: LoadedType): boolean => {
  if (a === b) return true;
  if (a.isReference && b.isReference) return isAssignable(ts, a, b);
  const x = integral(a);
  return x !== null && x === integral(b);
};

/** Whether `from` and `to`, two instantiations of one generic type, are compatible by variance. */
const variantCompatible = (ts: TypeSystem, from: LoadedType, to: LoadedType): boolean => {
  if (from.defKey !== to.defKey || from.typeArgs.length !== to.typeArgs.length) return false;
  return to.typeArgs.every((arg, i) => {
    const a = from.typeArgs[i];
    if (a === arg) return true;
    if (!a.isReference || !arg.isReference) return false;
    const v = to.variances[i];
    return v === 1 ? isAssignable(ts, a, arg) : v === 2 ? isAssignable(ts, arg, a) : false;
  });
};

/** Whether a value of type `from` can be stored where `to` is expected (reference conversion or boxing). */
export function isAssignable(ts: TypeSystem, from: LoadedType, to: LoadedType): boolean {
  if (from === to) return true;
  if (from.kind === 'byref' || from.kind === 'ptr' || from.kind === 'fnptr') return false;
  if (to.kind === 'byref' || to.kind === 'ptr' || to.kind === 'fnptr') return false;
  if (to === ts.object) return true;
  if ((from.kind === 'szarray' || from.kind === 'array') && to.kind === from.kind && to.rank === from.rank) {
    if (arrayElementAssignable(ts, from.element!, to.element!)) return true;
  }
  if (to.isInterface) {
    return (
      from.interfaces.some((i) => i === to || variantCompatible(ts, i, to)) ||
      (from.isInterface && variantCompatible(ts, from, to))
    );
  }
  for (let b = from.base; b; b = b.base) if (b === to) return true;
  return to.variances.some((v) => v !== 0) && variantCompatible(ts, from, to);
}
