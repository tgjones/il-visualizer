import type { MethodInfo } from '../types/index.ts';
import { K, kindOf, slotsOf } from './kinds.ts';
import { arg, intrinsic, PUSHED, type NativeFn } from './natives.ts';

/**
 * `System.Runtime.CompilerServices.Unsafe` and friends. The C# bodies only throw `PlatformNotSupportedException`: the
 * JIT replaces every call. Pointers and `ref`s are plain addresses here, so most of these are address arithmetic.
 */
const unsafe = (name: string, fn: NativeFn): void =>
  intrinsic(`System.Runtime.CompilerServices.Unsafe::${name}`, fn);

const num = (it: Parameters<NativeFn>[0], base: number, i: number): number => it.slotNumber(base + 8 * i);

unsafe('As', (it, _m, base) => arg(it, base, 0));
unsafe('AsRef', (it, _m, base) => arg(it, base, 0));
unsafe('AsPointer', (it, _m, base) => arg(it, base, 0));
unsafe('Add', (it, m, base) => arg(it, base, 0) + num(it, base, 1) * m.typeArgs[0].size);
unsafe('Subtract', (it, m, base) => arg(it, base, 0) - num(it, base, 1) * m.typeArgs[0].size);
unsafe('AddByteOffset', (it, _m, base) => arg(it, base, 0) + num(it, base, 1));
unsafe('SubtractByteOffset', (it, _m, base) => arg(it, base, 0) - num(it, base, 1));
unsafe('ByteOffset', (it, _m, base) => arg(it, base, 1) - arg(it, base, 0));
unsafe('AreSame', (it, _m, base) => (arg(it, base, 0) === arg(it, base, 1) ? 1 : 0));
unsafe('IsAddressLessThan', (it, _m, base) => (arg(it, base, 0) < arg(it, base, 1) ? 1 : 0));
unsafe('IsAddressLessThanOrEqualTo', (it, _m, base) => (arg(it, base, 0) <= arg(it, base, 1) ? 1 : 0));
unsafe('IsAddressGreaterThan', (it, _m, base) => (arg(it, base, 0) > arg(it, base, 1) ? 1 : 0));
unsafe('IsAddressGreaterThanOrEqualTo', (it, _m, base) => (arg(it, base, 0) >= arg(it, base, 1) ? 1 : 0));
unsafe('IsNullRef', (it, _m, base) => (arg(it, base, 0) === 0 ? 1 : 0));
unsafe('NullRef', () => 0);
unsafe('SizeOf', (_it, m) => m.typeArgs[0].size);
unsafe('SkipInit', () => undefined);
unsafe('Unbox', (it, m, base) => {
  const o = arg(it, base, 0);
  if (o === 0) it.raise('System.NullReferenceException');
  if (it.heap.typeOf(o) !== m.typeArgs[0]) it.raise('System.InvalidCastException');
  return o + 8;
});

const read: NativeFn = (it, m, base) => {
  const t = m.typeArgs[0];
  it.pushFrom(arg(it, base, 0), kindOf(t), t);
  return PUSHED;
};
unsafe('Read', read);
unsafe('ReadUnaligned', read);

/** Stores the value in the argument slots after the first one. */
const write: NativeFn = (it, m, base) => {
  const t = m.typeArgs[0];
  const at = arg(it, base, 0);
  it.sp = base + 8 + slotsOf(t) * 8;
  it.popTo(at, kindOf(t), t);
  it.sp = base;
};
unsafe('Write', write);
unsafe('WriteUnaligned', write);

/** `Copy(void* destination, ref T source)` and `Copy(ref T destination, void* source)`. */
unsafe('Copy', (it, m, base) => {
  const t = m.typeArgs[0];
  it.heap.copyValue(arg(it, base, 0), arg(it, base, 1), t);
});
const copyBlock: NativeFn = (it, _m, base) => {
  it.mem.copy(arg(it, base, 0), arg(it, base, 1), it.dv.getInt32(base + 16, true) >>> 0);
};
unsafe('CopyBlock', copyBlock);
unsafe('CopyBlockUnaligned', copyBlock);
const initBlock: NativeFn = (it, _m, base) => {
  it.mem.fill(arg(it, base, 0), it.dv.getInt32(base + 16, true) >>> 0, it.dv.getInt32(base + 8, true) & 0xff);
};
unsafe('InitBlock', initBlock);
unsafe('InitBlockUnaligned', initBlock);

unsafe('BitCast', (it, m, base) => {
  const [from, to] = m.typeArgs;
  if (from.size !== to.size) it.raise('System.NotSupportedException');
  // A float argument is passed as a double.
  if (kindOf(from) === K.R4) it.dv.setFloat32(base, it.dv.getFloat64(base, true), true);
  it.pushFrom(base, kindOf(to), to);
  return PUSHED;
});

const helpers = (name: string, fn: NativeFn): void =>
  intrinsic(`System.Runtime.CompilerServices.RuntimeHelpers::${name}`, fn);

// The type pointer of an object is its "method table".
helpers('GetMethodTable', (it, _m, base) => it.mem.readU32(arg(it, base, 0)));
helpers('IsReferenceOrContainsReferences', (_it, m) => {
  const t = m.typeArgs[0];
  return t.isReference || t.hasRefs ? 1 : 0;
});
helpers('IsBitwiseEquatable', (_it, m) => {
  const t = m.typeArgs[0];
  return t.isPrimitive || (t.isEnum && true) ? 1 : 0;
});

const marshal = (name: string, fn: NativeFn, applies?: (m: MethodInfo) => boolean): void =>
  intrinsic(`System.Runtime.InteropServices.MemoryMarshal::${name}`, fn, applies);
marshal(
  'GetArrayDataReference',
  (it, _m, base) => {
    const arr = arg(it, base, 0);
    if (arr === 0) it.raise('System.NullReferenceException');
    return it.heap.arrayData(arr);
  },
  (m) => m.typeArgs.length > 0,
);

// No hardware support is reported, so the libraries take their plain code paths. `*::` matches any type of CoreLib.
// The `IsSupported` of a vector type or of `Scalar<T>` only asks whether `T` is a number type: its IL runs.
const instructionSet = (m: MethodInfo): boolean =>
  !/\.(Vector\d*|Scalar)`1$/.test(m.owner.name.replace(/<.*$/s, ''));
intrinsic('*::get_IsSupported', () => 0, instructionSet);
intrinsic('*::get_IsHardwareAccelerated', () => 0);
intrinsic('System.Threading.Thread::FastPollGC', () => undefined);
// There is one thread, so a memory barrier has nothing to order.
intrinsic('System.Threading.Interlocked::MemoryBarrier', () => undefined);
intrinsic('System.Threading.Interlocked::ReadMemoryBarrier', () => undefined);
