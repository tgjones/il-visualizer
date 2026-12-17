import type { Interpreter } from './interp.ts';
import { arg, native, override, pinvoke } from './natives.ts';
import { readStringResources } from './resources.ts';

// Methods of the real runtime that have IL which reads the internals of the runtime (the MethodTable, the GC).

const strings = new WeakMap<object, Map<string, string>>();

// The text of exception messages and the like. The real `SR` asks a `ResourceManager`, which reads the manifest of the
// assembly through streams and satellite assemblies; here the table is read from the manifest directly. Each library
// has its own `SR` class, and this serves them all.
override(
  'System.SR::GetResourceString',
  'The real code goes through ResourceManager, which needs assembly streams and culture lookup.',
  (it, m, base) => {
    const key = arg(it, base, 0);
    if (key === 0) return 0;
    let table = strings.get(m.asm);
    if (!table)
      strings.set(
        m.asm,
        (table = readStringResources(m.asm, [
          `${m.asm.name}.Strings.resources`,
          `FxResources.${m.asm.name}.SR.resources`,
        ])),
      );
    const text = table.get(it.heap.readString(key));
    return text === undefined ? key : it.heap.newString(text);
  },
  (m) => m.signature.params.length === 1,
);

const rvaData = new WeakMap<object, Map<number, number>>();

// The QCall under `RuntimeFieldHandle.GetRVAFieldInfo(RuntimeFieldHandleInternal, out void* address, out uint size)`: the data of a
// static field that the image initialises (`new int[] {1, 2}`, `u8` strings), copied once into permanent memory.
pinvoke('RuntimeFieldHandle_GetRVAFieldInfo', (it, _m, base) => {
  const f = it.fieldOfHandle(arg(it, base, 0));
  if (f.rva === 0) return 0;
  let cache = rvaData.get(it.heap);
  if (!cache) rvaData.set(it.heap, (cache = new Map()));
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
const hashState = new WeakMap<object, { next: number }>();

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
  let st = hashState.get(it.heap);
  if (!st) hashState.set(it.heap, (st = { next: 0x2545f491 }));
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

const blocks = new WeakMap<object, Map<number, number>>();
const blocksOf = (it: Interpreter): Map<number, number> => {
  let m = blocks.get(it.heap);
  if (!m) {
    const map = new Map<number, number>();
    blocks.set(it.heap, (m = map));
    it.heap.rootProviders.add((visit) => {
      for (const [b, n] of map)
        for (let i = 0; i < n; i++) {
          const at = b + 8 * i;
          visit({ get: () => it.mem.readRef(at), set: (v) => it.heap.writeRef(at, v), interior: false });
        }
    });
  }
  return m;
};
const allocBlock = (it: Interpreter, ...refs: number[]): number => {
  const b = it.heap.allocPermanent(8 * refs.length);
  refs.forEach((r, i) => it.heap.writeRef(b + 8 * i, r));
  blocksOf(it).set(b, refs.length);
  return b;
};
const freeBlock = (it: Interpreter, b: number): void => {
  const n = blocksOf(it).get(b) ?? 0;
  for (let i = 0; i < n; i++) it.heap.writeRef(b + 8 * i, 0);
  blocksOf(it).delete(b);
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
// Nothing is collected yet (the test collector comes with M7), so a collection does nothing, and the counts are 0.
pinvoke('GCInterface_Collect', () => undefined);
pinvoke('GCInterface_GetTotalMemory', (it) => BigInt(it.heap.bytesAllocated));
native('System.GC::_CollectionCount', () => 0);
