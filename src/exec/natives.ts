import type { LoadedType, MethodInfo } from '../types/index.ts';
import { K, kindOf } from './kinds.ts';
import type { Interpreter } from './interp.ts';

/**
 * A method written in TypeScript. `base` is the address of the first argument (`this` first), each argument taking one
 * 8-byte slot. The result is returned as a number (32-bit values, floats, references) or a bigint (64-bit values).
 */
export type NativeFn = (
  it: Interpreter,
  m: MethodInfo,
  base: number,
) => number | bigint | typeof PUSHED | void;

/** Returned by a native that has pushed its result itself (a struct, or a value of a generic type). */
export const PUSHED = Symbol('pushed');

export interface NativeEntry {
  fn: NativeFn;
  /**
   * Set for a method that has IL which cannot work here because it depends on the internals of the real runtime: the
   * reason. Every override is listed in `overrides.md`.
   */
  override?: string;
  /** A method that the JIT replaces, such as `Unsafe.Add`: its IL only throws, or is meant to be folded away. */
  intrinsic?: boolean;
}

/** Native methods by `Namespace.Type::Method`, without the type arguments of a generic type. */
export const NATIVES = new Map<string, NativeEntry>();
export const override = (key: string, reason: string, fn: NativeFn): void =>
  void NATIVES.set(key, { fn, override: reason });
export const intrinsic = (key: string, fn: NativeFn): void => void NATIVES.set(key, { fn, intrinsic: true });

export const arg = (it: Interpreter, base: number, i: number): number => it.mem.readRef(base + 8 * i);

override('System.Object::GetType', 'The real code reads the MethodTable of the object.', (it, _m, base) => {
  const o = arg(it, base, 0);
  if (o === 0) it.raise('System.NullReferenceException');
  return it.typeObject(it.heap.typeOf(o));
});

override(
  'System.Runtime.CompilerServices.RuntimeHelpers::InitializeArray',
  'The real code reads the field info and the MethodTable of the runtime.',
  (it, _m, base) => {
    const arr = arg(it, base, 0);
    if (arr === 0) it.raise('System.ArgumentNullException');
    const f = it.fieldOfHandle(arg(it, base, 1));
    const image = f.owner.asm!.image;
    const from = image.rvaToOffset(f.rva);
    const bytes = Math.min(f.shape.size, it.heap.arrayLength(arr) * it.heap.typeOf(arr).element!.size);
    it.mem.u8.set(image.bytes.subarray(from, from + bytes), it.heap.arrayData(arr));
  },
);

/** `Interlocked.CompareExchange` and `Exchange` on a location of any of the supported kinds. */
const interlocked =
  (exchange: boolean): NativeFn =>
  (it, m, base) => {
    const loc = arg(it, base, 0);
    if (loc < 0x10000) it.raise('System.NullReferenceException');
    const t = m.signature.params[0].element!;
    const k = kindOf(t);
    const dv = it.dv;
    switch (k) {
      case K.I8: {
        const old = dv.getBigInt64(loc, true);
        const value = dv.getBigInt64(base + 8, true);
        if (exchange || old === dv.getBigInt64(base + 16, true)) dv.setBigInt64(loc, value, true);
        return old;
      }
      case K.Obj: {
        const old = it.mem.readRef(loc);
        if (exchange || old === arg(it, base, 2)) it.heap.writeRef(loc, arg(it, base, 1));
        return old;
      }
      case K.Nat: {
        const old = it.readNat(loc);
        if (exchange || old === it.readNat(base + 16)) it.writeNat(loc, it.readNat(base + 8));
        return old;
      }
      default: {
        const old = dv.getInt32(loc, true);
        if (exchange || old === dv.getInt32(base + 16, true))
          dv.setInt32(loc, dv.getInt32(base + 8, true), true);
        return old;
      }
    }
  };
// The generic overloads test typeof(T).IsValueType, which the JIT folds. There is one thread.
intrinsic('System.Threading.Interlocked::CompareExchange', interlocked(false));
intrinsic('System.Threading.Interlocked::Exchange', interlocked(true));

// ---- Delegates ------------------------------------------------------------------------------------------------
// The real `Delegate.CombineImpl` and `RemoveImpl` build the invocation list with spans, `Unsafe` and the method
// table of the delegate (`RuntimeHelpers.GetMethodTable`, `RuntimeTypeHandle.InternalAlloc`). They are replaced until
// milestone 4 has those. The result has the layout the real code uses: `_helperObject` is a `Wrapper[]`, `_extraData`
// the count and `_target` the delegate itself.

const wrapperType = (it: Interpreter): LoadedType => it.ts.loadByName('System.Delegate+Wrapper');

function newMulticast(it: Interpreter, like: number, entries: number[]): number {
  if (entries.length === 1) return entries[0];
  const wt = wrapperType(it);
  const arr = it.heap.allocArray(it.ts.arrayOf(wt, 1, true), entries.length);
  const d = it.heap.allocObject(it.heap.typeOf(like));
  entries.forEach((e, i) => it.heap.writeRef(it.heap.elementAddress(arr, i), e));
  it.heap.writeRef(d + it.delegateField('_helperObject'), arr);
  it.heap.writeRef(d + it.delegateField('_target'), d);
  it.writeNat(d + it.delegateField('_extraData'), entries.length);
  return d;
}

override(
  'System.Delegate::CombineImpl',
  'The real code needs spans and the method table of the delegate.',
  (it, _m, base) => {
    const a = arg(it, base, 0);
    const b = arg(it, base, 1);
    if (b === 0) return a;
    if (it.heap.typeOf(a) !== it.heap.typeOf(b))
      it.raise('System.ArgumentException', 'Delegates must be of the same type.');
    return newMulticast(it, a, [...it.delegateEntries(a), ...it.delegateEntries(b)]);
  },
);

override(
  'System.Delegate::RemoveImpl',
  'The real code needs spans and the method table of the delegate.',
  (it, _m, base) => {
    const source = arg(it, base, 0);
    const value = arg(it, base, 1);
    const same = (x: number, y: number): boolean =>
      x === y ||
      (it.mem.readRef(x + it.delegateField('_target')) === it.mem.readRef(y + it.delegateField('_target')) &&
        it.readNat(x + it.delegateField('_methodPtr')) === it.readNat(y + it.delegateField('_methodPtr')));
    const list = it.delegateEntries(source);
    const sub = it.delegateEntries(value);
    for (let i = list.length - sub.length; i >= 0; i--) {
      if (sub.every((s, k) => same(list[i + k], s))) {
        const rest = [...list.slice(0, i), ...list.slice(i + sub.length)];
        return rest.length === 0 ? 0 : newMulticast(it, source, rest);
      }
    }
    return source;
  },
);
