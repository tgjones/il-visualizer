import type { Interpreter } from './interp.ts';
import { arg, native, pinvoke } from './natives.ts';
import { cell, defineState } from './state.ts';

// Methods of the real runtime that have IL which reads the internals of the runtime (the MethodTable, the GC).

const rvaData = defineState({
  name: 'rvaData',
  init: () => new Map<number, number>(),
  clone: (m) => new Map(m),
});

// The QCall under `RuntimeFieldHandle.GetRVAFieldInfo(RuntimeFieldHandleInternal, out void* address, out uint size)`: the data of a
// static field that the image initialises (`new int[] {1, 2}`, `u8` strings), copied once into permanent memory.
pinvoke('RuntimeFieldHandle_GetRVAFieldInfo', (it, _m, base) => {
  const f = it.fieldOfHandle(arg(it, base, 0));
  if (f.rva === 0) return 0;
  const cache = it.state(rvaData);
  let at = cache.get(f.id);
  if (at === undefined) {
    const image = f.owner.asm!.image;
    const from = image.rvaToOffset(f.rva);
    at = it.heap.allocPermanent(f.shape.size);
    it.mem.u8.set(image.bytes.subarray(from, from + f.shape.size), at);
    cache.set(f.id, at);
  }
  it.writeNat(arg(it, base, 1), at);
  it.mem.writeU32(arg(it, base, 2), f.shape.size);
  return 1;
});

native('System.String::FastAllocateString', (it, _m, base) => it.heap.allocString(it.readNat(base + 8)));

// `RuntimeHelpers.RunClassConstructor(RuntimeTypeHandle)` ends in a QCall with a `QCallTypeHandle`: its second field
// is the type pointer.
native('System.Runtime.CompilerServices.RuntimeHelpers::RunClassConstructor', (it, _m, base) => {
  it.runStaticConstructor(it.heap.typeTable.type(it.readNat(base + 8)));
});

// ---- Object identity --------------------------------------------------------------------------------------------
// The hash code of an object is kept in its header word as in the real runtime (a flag and 26 bits). The codes come
// from a generator with a fixed seed, so a run always gives the same ones.

const HASH_FLAG = 0x0400_0000;
const HASH_MASK = 0x03ff_ffff;
const hashState = defineState({
  name: 'hashState',
  init: () => ({ next: 0x2545f491 }),
  clone: (s) => ({ ...s }),
});

native('System.Runtime.CompilerServices.RuntimeHelpers::TryGetHashCode', (it, _m, base) => {
  const o = arg(it, base, 0);
  if (o === 0) return 0;
  const header = it.mem.readU32(o - 8);
  return (header & HASH_FLAG) !== 0 ? header & HASH_MASK : 0;
});
// The argument is an `ObjectHandleOnStack`: the address of a slot that holds the object.
native('System.Runtime.CompilerServices.RuntimeHelpers::GetHashCodeSlow', (it, _m, base) => {
  const o = it.mem.readRef(arg(it, base, 0));
  const header = it.mem.readU32(o - 8);
  if ((header & HASH_FLAG) !== 0) return header & HASH_MASK;
  const st = it.state(hashState);
  let h: number;
  do {
    // xorshift32
    let x = st.next;
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    st.next = x >>> 0;
    h = st.next & HASH_MASK;
  } while (h === 0);
  it.mem.writeU32(o - 8, (header | HASH_FLAG | h) >>> 0);
  return h;
});
native('System.Runtime.CompilerServices.RuntimeHelpers::TryEnsureSufficientExecutionStack', () => 1);

// `Object.GetType` reads the type pointer of the object and asks for its `RuntimeType`, which a table of the real runtime
// would hold: the slow path is a QCall, `GetRuntimeTypeFromHandleSlow(IntPtr, ObjectHandleOnStack)`.
native('System.RuntimeTypeHandle::GetRuntimeTypeFromHandleSlow', (it, _m, base) => {
  it.heap.writeRef(arg(it, base, 1), it.typeObject(it.heap.typeTable.type(it.readNat(base))));
});

// `MemberwiseClone` allocates the clone through a QCall and then copies the bytes of the original.
native('System.Runtime.CompilerServices.RuntimeHelpers::AllocateUninitializedClone', (it, _m, base) => {
  const slot = arg(it, base, 0);
  const o = it.mem.readRef(slot);
  const t = it.heap.typeOf(o);
  const copy =
    t.kind === 'szarray'
      ? it.heap.allocArray(t, it.heap.arrayLength(o))
      : t.kind === 'array'
        ? it.heap.allocMdArray(
            t,
            Array.from({ length: t.rank }, (_, i) => it.mem.readU32(o + 16 + 4 * i)),
          )
        : t.kind === 'struct'
          ? it.heap.allocBox(t)
          : it.heap.allocObject(t);
  it.heap.writeRef(slot, copy);
});

// ---- Handles ----------------------------------------------------------------------------------------------------
// A `GCHandle` or `DependentHandle` is the address of a block of references (one for a handle, two for a dependent
// one: the target and the dependent). All of them are strong here, since nothing is collected yet, and every block
// is a root.

const blocks = defineState({
  name: 'handleBlocks',
  init: () => new Map<number, number>(),
  clone: (m) => new Map(m),
  roots: (m, visit, heap) => {
    for (const [b, n] of m)
      for (let i = 0; i < n; i++) {
        const at = b + 8 * i;
        cell(
          () => heap.mem.readRef(at),
          (v) => heap.writeRef(at, v),
          visit,
        );
      }
  },
});
const allocBlock = (it: Interpreter, ...refs: number[]): number => {
  const b = it.heap.allocPermanent(8 * refs.length);
  refs.forEach((r, i) => it.heap.writeRef(b + 8 * i, r));
  it.state(blocks).set(b, refs.length);
  return b;
};
const freeBlock = (it: Interpreter, b: number): void => {
  const n = it.state(blocks).get(b) ?? 0;
  for (let i = 0; i < n; i++) it.heap.writeRef(b + 8 * i, 0);
  it.state(blocks).delete(b);
};

const dependent = 'System.Runtime.DependentHandle::';
native(`${dependent}InternalAlloc`, (it, _m, base) => allocBlock(it, arg(it, base, 0), arg(it, base, 1)));
// The same with the objects passed as `ObjectHandleOnStack`: the address of a slot that holds the reference.
native(`${dependent}_InternalAllocWithGCTransition`, (it, _m, base) =>
  allocBlock(it, it.mem.readRef(arg(it, base, 0)), it.mem.readRef(arg(it, base, 1))),
);
native(`${dependent}InternalGetDependent`, (it, _m, base) => it.mem.readRef(arg(it, base, 0) + 8));
native(`${dependent}InternalGetTargetAndDependent`, (it, _m, base) => {
  const h = arg(it, base, 0);
  it.heap.writeRef(arg(it, base, 1), it.mem.readRef(h + 8));
  return it.mem.readRef(h);
});
native(`${dependent}InternalSetDependent`, (it, _m, base) =>
  it.heap.writeRef(arg(it, base, 0) + 8, arg(it, base, 1)),
);
native(`${dependent}InternalSetTargetToNull`, (it, _m, base) => it.heap.writeRef(arg(it, base, 0), 0));
native(`${dependent}InternalFree`, (it, _m, base) => freeBlock(it, arg(it, base, 0)));
native(`${dependent}_InternalFreeWithGCTransition`, (it, _m, base) => freeBlock(it, arg(it, base, 0)));

const gcHandle = 'System.Runtime.InteropServices.GCHandle::';
const allocHandle = (it: Interpreter, base: number): number =>
  allocBlock(it, it.mem.readRef(arg(it, base, 0)));
native(`${gcHandle}_InternalAlloc`, (it, _m, base) => allocHandle(it, base));
native(`${gcHandle}_InternalAllocWithGCTransition`, (it, _m, base) => allocHandle(it, base));
native(`${gcHandle}_InternalFree`, (it, _m, base) => freeBlock(it, arg(it, base, 0)));
native(`${gcHandle}_InternalFreeWithGCTransition`, (it, _m, base) => freeBlock(it, arg(it, base, 0)));
native(`${gcHandle}InternalSet`, (it, _m, base) => it.heap.writeRef(arg(it, base, 0), arg(it, base, 1)));
native(`${gcHandle}InternalCompareExchange`, (it, _m, base) => {
  const h = arg(it, base, 0);
  const old = it.mem.readRef(h);
  if (old === arg(it, base, 2)) it.heap.writeRef(h, arg(it, base, 1));
  return old;
});

// The runtime keeps a handle to the cache of each `RuntimeType` (`m_cache`). The first argument is a `QCallTypeHandle`,
// which takes two slots.
native('System.RuntimeTypeHandle::GetGCHandle', (it) => allocBlock(it, 0));
native('System.RuntimeTypeHandle::FreeGCHandle', (it, _m, base) => freeBlock(it, arg(it, base, 2)));

// Allocation of an object from a type pointer (delegates and `Activator` use these).
const allocFromPointer = (it: Interpreter, base: number): number => {
  const t = it.heap.typeTable.type(it.readNat(base));
  return t.kind === 'struct' ? it.heap.allocBox(t) : it.heap.allocObject(t);
};
native('System.RuntimeTypeHandle::InternalAllocNoChecks_FastPath', (it, _m, base) =>
  allocFromPointer(it, base),
);

// A multicast delegate calls its entries from the interpreter (`invokeDelegate`), so the stub that the real runtime
// builds for it is never used.
native('System.Delegate::GetMulticastInvokeSlow', () => 0);
native('System.Delegate::GetMulticastInvoke', () => 0);
native('System.Delegate::GetInvokeMethod', (it, _m, base) => {
  const t = it.heap.typeTable.type(it.readNat(base));
  return it.functionPointer(t.methods.find((m) => m.name === 'Invoke')!);
});
// The "method desc" of a delegate is its function pointer: one per method, so two delegates of the same method agree.
native('System.Delegate::GetMethodDesc', (it, _m, base) =>
  it.readNat(it.mem.readRef(arg(it, base, 0)) + it.delegateField('_methodPtr')),
);

// ---- The garbage collector --------------------------------------------------------------------------------------
// Only the test collector collects (`Heap.collector`), on its own schedule: a request from the program does nothing.
pinvoke('GCInterface_Collect', () => undefined);
pinvoke('GCInterface_GetTotalMemory', (it) => BigInt(it.heap.bytesAllocated));
native('System.GC::_CollectionCount', () => 0);
