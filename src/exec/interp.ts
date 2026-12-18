import { ClrError, parseLocalSig, Table, tokenRow, tokenTable, type Assembly } from '../pe/index.ts';
import {
  FIRST_VALID,
  Heap,
  HEAP_START,
  Memory,
  STACK_START,
  type HeapState,
  type Root,
} from '../mem/index.ts';
import {
  TypeSystem,
  type FieldInfo,
  type GenericEnv,
  type LoadedType,
  type MethodInfo,
} from '../types/index.ts';
import { decode, type Decoded, type Region } from './decode.ts';
import { ExecError, Thrown } from './errors.ts';
import { MemoryHost, type Host } from './host.ts';
import { K, KIND_TAG, kindOf, slotsOf, Tag } from './kinds.ts';
import type { StateDef } from './state.ts';
import { NATIVES, PUSHED, type NativeEntry, type NativeFn } from './natives.ts';
import './intrinsics.ts';
import './enums.ts';
import './math.ts';
import './reflection.ts';
import './runtime.ts';
import './sys.ts';
import './typenames.ts';
import './unsupported.ts';
import { Op, OP_NAMES } from './opcodes.ts';
import type { TapSink } from './tap.ts';
import { i64ToF32, satI32, satI64, satRange, satU32, satU64, u64ToF64 } from './num.ts';

/** Function pointers and handles are small numbers above the heap and below the type pointers. */
export const FNPTR_BASE = 0x7000_0000;
export const FIELDPTR_BASE = 0x7100_0000;

/** The size of the stack region, and how much of it one frame may leave unused at the top. */
const STACK_LIMIT = HEAP_START - 0x1_0000;

/** The most frames a program can have: about what the 8 MB stack of the real runtime holds of small methods. */
const MAX_FRAMES = 250_000;

/** The state of an `Interpreter` outside the memory, from `snapshot`. */
export interface InterpreterState {
  frames: Frame[];
  frameIndex: number;
  pc: number;
  sp: number;
  steps: number;
  status: RunStatus;
  exitCode: number;
  errno: number;
  lastPInvokeError: number;
  randomState: number;
  stopDepth: number;
  mainReturnsInt: boolean;
  cctorFor: LoadedType | null;
  initFailures: Map<number, number>;
  typeObjects: Map<number, number>;
  fieldStubs: Map<number, number>;
  initStates: Map<number, number>;
  states: Map<StateDef<any>, unknown>; // eslint-disable-line @typescript-eslint/no-explicit-any
  tags: Uint8Array;
  tagType: Int32Array;
  heap: HeapState;
  host: unknown;
}

export type RunStatus = 'ready' | 'running' | 'exited';

/** What a method needs to run, computed on its first call. */
export interface MethodCode {
  method: MethodInfo;
  dec: Decoded;
  env: GenericEnv;
  argTypes: LoadedType[];
  argKinds: number[];
  argOffsets: number[];
  argSlots: number;
  /** Offsets of the `float` arguments: the caller passes them as doubles, the method reads them as floats. */
  singleArgs: number[];
  localTypes: LoadedType[];
  localKinds: number[];
  localOffsets: number[];
  localsSize: number;
  /** The tag of every slot of the locals, laid out like them. */
  localTags: Uint8Array;
  /** The offsets of the `pinned` locals (`fixed`): while one holds a reference, its object must not move. */
  pinnedLocals: number[];
  /** Struct locals that hold references: their slot (from the locals) and type. */
  localStructs: { slot: number; type: LoadedType }[];
  retKind: number;
  retType: LoadedType | null;
  retSlots: number;
}

/**
 * A `finally` or `fault` block that is running because of a `leave` (with the blocks still to run, and the target), or
 * because an exception is unwinding (`unwind`).
 */
interface Pending {
  target: number;
  handlers: Region[];
  unwind: Throw | null;
  /** The first instruction of the block that is running: it tells which `catch` abandons it. */
  block: number;
}

/**
 * An exception in flight, through its two passes. The first pass looks, from the frame that threw, for a handler:
 * `fi` is the frame it is looking at and `ri` the next region of that frame. Once it has found one (`hf`, `hr`), the
 * second pass unwinds to it, running the `finally` and `fault` blocks on the way (`next` is the next region to look
 * at in the top frame).
 */
interface Throw {
  exc: number;
  /** For each frame, the index of the instruction that was running (the call, in the frames below the top). */
  pcs: number[];
  fi: number;
  ri: number;
  hf: number;
  hr: number;
  next: number;
}

export class Frame {
  readonly method: MethodInfo;
  readonly mc: MethodCode;
  pc = 0;
  /** Where the slots of the frame start. */
  readonly base: number;
  /** The address of the first argument: `base`, except in the frame of a filter, which uses those of its method. */
  argBase: number;
  locals: number;
  /** Where the evaluation stack starts. `localloc` moves it up. */
  evalBase: number;
  readonly pending: Pending[] = [];
  /** The exception that each `catch` or filter handler of the frame is handling, by the start of the handler. */
  readonly caught = new Map<number, number>();
  /** Set on the frame of a static constructor: the type it initialises. */
  cctorOf: LoadedType | null = null;
  /** The instruction of the caller runs again when this frame ends (a static constructor that it started). */
  retried = false;
  /** Set on the frame that runs the filter of a region: the exception whose first pass it is part of. */
  filterOf: Throw | null = null;
  /** A frame without IL, run by TypeScript: what it does when it is resumed. */
  native: ((it: Interpreter, f: Frame) => void) | null = null;
  state = 0;
  constructor(mc: MethodCode, base: number) {
    this.method = mc.method;
    this.mc = mc;
    this.base = base;
    this.argBase = base;
    this.locals = base + mc.argSlots * 8;
    this.evalBase = this.locals + mc.localsSize;
  }
}

/** Copies frames, keeping the exceptions in flight that several of them share as one. */
function copyFrames(frames: Frame[]): Frame[] {
  const throws = new Map<Throw, Throw>();
  const copyThrow = (t: Throw): Throw => {
    let c = throws.get(t);
    if (!c) throws.set(t, (c = { ...t, pcs: [...t.pcs] }));
    return c;
  };
  return frames.map((f) => {
    const c = new Frame(f.mc, f.base);
    c.pc = f.pc;
    c.argBase = f.argBase;
    c.locals = f.locals;
    c.evalBase = f.evalBase;
    c.pending.push(
      ...f.pending.map((p) => ({ ...p, handlers: [...p.handlers], unwind: p.unwind && copyThrow(p.unwind) })),
    );
    for (const [k, v] of f.caught) c.caught.set(k, v);
    c.cctorOf = f.cctorOf;
    c.retried = f.retried;
    c.filterOf = f.filterOf && copyThrow(f.filterOf);
    c.native = f.native;
    c.state = f.state;
    return c;
  });
}

const isNull = (a: number): boolean => a < FIRST_VALID;

/**
 * Runs IL. Interpreted calls push a `Frame` and never recurse in JavaScript. Every opcode has one implementation, in
 * `exec`. Frames, arguments, locals and the evaluation stack live in the stack region of the memory, as 8-byte slots,
 * each with a tag (`Tag`) that tells what it holds.
 */
export class Interpreter {
  readonly ts: TypeSystem;
  readonly mem: Memory;
  readonly heap: Heap;
  readonly frames: Frame[] = [];
  /** Instructions executed since the start. */
  steps = 0;
  status: RunStatus = 'ready';
  exitCode = 0;
  /** The last error of the operating system layer (`errno`) and the last P/Invoke error of the program. */
  errno = 0;
  lastPInvokeError = 0;
  /** The state of the generator that gives random bytes to the libraries. */
  randomState = 0x9e3779b9;

  // The registers of the current frame.
  frame: Frame | null = null;
  mc!: MethodCode;
  pc = 0;
  sp = STACK_START;
  private ops: Uint16Array = new Uint16Array(0);
  private args: Int32Array = new Int32Array(0);
  /** Calls return to the host when the frame count drops to this. */
  private stopDepth = 0;
  /** A call from the host (`invoke`) is running: the end of its frame is not the end of the program. */
  private hosted = false;
  private mainReturnsInt = false;
  /** The assembly of the program, once it has started. */
  private app: Assembly | null = null;
  /** How many calls of `exec` are running: 0 when the host itself calls `invoke`. */
  private execDepth = 0;
  /** The `TypeInitializationException` of each type whose static constructor failed, by type id. */
  private readonly initFailures = new Map<number, number>();
  /** The type whose static constructor the next `begin` starts. */
  private cctorFor: LoadedType | null = null;

  readonly dv: DataView;
  readonly tags: Uint8Array;
  /** For slots tagged `Struct`: the id of the struct type plus one, when it holds references; otherwise 0. */
  readonly tagType: Int32Array;

  private readonly codes = new Map<number, MethodCode>();
  private readonly methodsById = new Map<number, MethodInfo>();
  private readonly fieldsById = new Map<number, FieldInfo>();
  /** The `RuntimeType` object of each type, by type id. */
  private readonly typeObjects = new Map<number, number>();
  /** The `RuntimeFieldInfoStub` object that a field token stands for, by field id. */
  private readonly fieldStubs = new Map<number, number>();

  readonly host: Host;

  /** Hears about throws, searches, unwinds and static constructors; set by whoever shows a single step. */
  tap: TapSink | null = null;

  /** The state that natives keep for this run, by definition (`defineState`). */
  private readonly stateValues = new Map<StateDef<any>, unknown>(); // eslint-disable-line @typescript-eslint/no-explicit-any

  /** The state of a native that belongs to this run, made on first use. */
  state<T>(def: StateDef<T>): T {
    let v = this.stateValues.get(def) as T | undefined;
    if (v === undefined) this.stateValues.set(def, (v = def.init()));
    return v;
  }

  constructor(ts: TypeSystem, host: Host = new MemoryHost()) {
    this.ts = ts;
    this.host = host;
    this.mem = new Memory();
    this.heap = new Heap(this.mem, ts);
    this.dv = this.mem.dv;
    const slots = (HEAP_START - STACK_START) >> 3;
    this.tags = new Uint8Array(slots);
    this.tagType = new Int32Array(slots);
    this.heap.rootProviders.add((visit) => this.visitStackRoots(visit));
    this.heap.rootProviders.add((visit) => this.visitExceptionRoots(visit));
    this.heap.rootProviders.add((visit) => {
      for (const [def, v] of this.stateValues) def.roots?.(v, visit, this.heap);
    });
    this.heap.rootProviders.add((visit) => {
      for (const [id, addr] of this.fieldStubs)
        visit({ get: () => addr, set: (v) => this.fieldStubs.set(id, v), interior: false });
      for (const [id, addr] of this.typeObjects) {
        visit({ get: () => addr, set: (v) => this.typeObjects.set(id, v), interior: false });
      }
    });
  }

  // ---- Starting and running -----------------------------------------------------------------------------------

  /** Prepares a call of the entry point of `asm` with command line arguments. */
  start(asm: Assembly, args: string[] = []): void {
    asm.checkRunnable();
    this.app = asm;
    const main = this.ts.resolveMethod(asm, asm.entryPoint);
    const params = main.signature.params;
    if (params.length > 1) throw new ClrError('BadImage', 'The entry point has too many parameters.');
    this.sp = STACK_START;
    this.bootstrap(args);
    if (params.length === 1) {
      const arr = this.heap.allocArray(params[0], args.length);
      args.forEach((a, i) => this.heap.writeRef(this.heap.elementAddress(arr, i), this.heap.newString(a)));
      this.pushObj(arr);
    }
    this.stopDepth = 0;
    this.mainReturnsInt = main.signature.returnType.name === 'System.Int32';
    this.status = 'running';
    this.begin(main);
  }

  /**
   * The state that CoreLib expects from the runtime before the program starts: the configuration switches and
   * properties that `AppContext` holds. Invariant globalization is on, so no culture data is needed.
   */
  private bootstrap(commandLine: string[]): void {
    // `String.Empty` is set by the runtime: its field has no initializer.
    const str = this.ts.string;
    const empty = str.staticFields.find((f) => f.name === 'Empty')!;
    this.heap.writeRef(this.heap.staticsOf(str) + empty.offset, this.heap.intern(''));
    const props: [string, string][] = [
      ['System.Globalization.Invariant', 'true'],
      ['System.Globalization.PredefinedCulturesOnly', 'true'],
      ['APP_CONTEXT_BASE_DIRECTORY', '/app/'],
    ];
    const utf16 = (str: string): number => {
      const a = this.heap.allocPermanent(2 * str.length + 2);
      for (let i = 0; i < str.length; i++) this.mem.writeU16(a + 2 * i, str.charCodeAt(i));
      return a;
    };
    const names = this.heap.allocPermanent(8 * props.length);
    const values = this.heap.allocPermanent(8 * props.length);
    props.forEach(([n, v], i) => {
      this.writeNat(names + 8 * i, utf16(n));
      this.writeNat(values + 8 * i, utf16(v));
    });
    const setup = this.ts.core('System', 'AppContext').methods.find((m) => m.name === 'Setup')!;
    this.invoke(setup, [names, values, props.length, this.heap.allocPermanent(8)]);
    // `Environment.GetCommandLineArgs` starts with the path of the program, as it does under `dotnet app.dll`.
    const env = this.ts.core('System', 'Environment');
    const argsField = env.staticFields.find((f) => f.name === 's_commandLineArgs')!;
    const all = [`/app/${this.app!.name}.dll`, ...commandLine];
    const arr = this.heap.allocArray(this.ts.arrayOf(this.ts.string, 1, true), all.length);
    all.forEach((a, i) => this.heap.writeRef(this.heap.elementAddress(arr, i), this.heap.newString(a)));
    this.heap.writeRef(this.heap.staticsOf(env) + argsField.offset, arr);
    // The runtime creates the cast cache (`CastHelpers.s_table`): a header entry with the hash shift and the mask, and
    // 8 entries of 24 bytes that are all empty. Nothing is added to it: the cast check is made again each time.
    const casts = this.ts.core('System.Runtime.CompilerServices', 'CastHelpers');
    const table = this.heap.allocArray(
      this.ts.arrayOf(this.ts.core('System', 'Int32'), 1, true),
      6 * (1 + 8),
    );
    this.dv.setInt32(this.heap.arrayData(table), 61, true);
    this.dv.setInt32(this.heap.arrayData(table) + 4, 7, true);
    const tableField = casts.staticFields.find((f) => f.name === 's_table')!;
    this.heap.writeRef(this.heap.staticsOf(casts) + tableField.offset, table);
    // The runtime gives the main thread the managed thread id 1.
    const ids = this.ts.core('System.Threading', 'ManagedThreadId');
    const idField = ids.staticFields.find((f) => f.name === 't_currentManagedThreadId')!;
    this.dv.setInt32(this.heap.staticsOf(ids) + idField.offset, 1, true);
  }

  /** Runs at most `limit` instructions; stops earlier when `until` (checked after each instruction) is true. */
  run(until?: (it: Interpreter) => boolean, limit = Infinity): void {
    if (until) {
      for (let i = 0; i < limit && this.status === 'running'; i++) {
        this.exec(1);
        if (until(this)) return;
      }
      return;
    }
    while (limit > 0 && this.status === 'running') {
      const n = Math.min(limit, 1 << 20);
      const before = this.steps;
      this.exec(n);
      limit -= this.steps - before;
    }
  }

  /** Executes one instruction. */
  step(): void {
    if (this.status === 'running') this.exec(1);
  }

  /**
   * Calls a method from the host, runs it to the end and returns its result: a number for 32-bit values, floats and
   * references, a bigint for 64-bit values. Arguments use the same representation.
   */
  invoke(method: MethodInfo, args: (number | bigint)[] = []): number | bigint | undefined {
    const savedStop = this.stopDepth;
    const savedHosted = this.hosted;
    const savedStatus = this.status;
    const savedFrame = this.frame;
    const savedPc = this.pc;
    // What the host runs on behalf of an instruction (the set-up, the constructor of an exception that the runtime
    // raises) is part of that instruction: it is not counted, so that a step is one instruction of the program.
    const savedSteps = this.steps;
    if (this.frame) this.frame.pc = this.pc;
    const top = this.frames.length ? this.sp : STACK_START;
    this.sp = top;
    const sigTypes = [...(method.hasThis ? [this.thisType(method)] : []), ...method.signature.params];
    sigTypes.forEach((t, i) => {
      const v = args[i];
      switch (kindOf(t)) {
        case K.I8:
          this.pushI8(BigInt(v));
          break;
        case K.R4:
        case K.R8:
          this.pushFloat(Number(v), kindOf(t) === K.R4);
          break;
        case K.Obj:
          this.pushObj(Number(v));
          break;
        case K.Ref:
          this.pushRef(Number(v));
          break;
        case K.Nat:
          this.pushNat(Number(v));
          break;
        case K.Struct:
          throw new ExecError('unsupported', 'The host cannot pass a struct to a method.');
        default:
          this.push4(Number(v));
      }
    });
    this.stopDepth = this.frames.length;
    this.hosted = true;
    this.status = 'running';
    try {
      this.begin(method);
      while (this.frames.length > this.stopDepth) this.exec(1 << 20);
    } catch (e) {
      this.stopDepth = savedStop;
      this.hosted = savedHosted;
      this.status = savedStatus;
      this.steps = savedSteps;
      // Called by the host itself, there is no interpreted code to take the exception: it is an error of the call.
      if (e instanceof Thrown && this.execDepth === 0) throw this.describe(e.exception);
      throw e;
    }
    let result: number | bigint | undefined;
    const rt = method.signature.returnType;
    if (rt.name !== 'System.Void') {
      const at = this.sp - 8;
      switch (kindOf(rt)) {
        case K.I8:
          result = this.dv.getBigInt64(at, true);
          break;
        case K.R4:
        case K.R8:
          result = this.dv.getFloat64(at, true);
          break;
        case K.Obj:
        case K.Ref:
        case K.Nat:
          result = this.mem.readRef(at);
          break;
        case K.Struct:
          throw new ExecError('unsupported', 'The host cannot read a struct result.');
        default:
          result = this.dv.getInt32(at, true);
      }
      this.sp -= 8;
    }
    this.stopDepth = savedStop;
    this.hosted = savedHosted;
    this.status = savedStatus;
    this.steps = savedSteps;
    this.frame = savedFrame;
    if (savedFrame) {
      this.mc = savedFrame.mc;
      this.ops = savedFrame.mc.dec.op;
      this.args = savedFrame.mc.dec.arg;
    }
    this.pc = savedPc;
    return result;
  }

  // ---- Copying the state --------------------------------------------------------------------------------------

  /**
   * The whole state of a run except the bytes of the memory (`Engine` copies the pages that changed): the frames, the
   * registers, the stack tags, what the heap and the natives keep, and the host. Call it between instructions, never
   * from inside a native call. `restore` of it, and of the memory, gives a state from which the run goes on exactly as
   * it did from this one.
   */
  snapshot(): InterpreterState {
    if (this.hosted || this.execDepth > 0)
      throw new ExecError('internal', 'The state is copied between instructions.');
    const extent = this.stackExtent();
    const slots = (extent - STACK_START) >> 3;
    const frames = copyFrames(this.frames);
    const states = new Map<StateDef<any>, unknown>(); // eslint-disable-line @typescript-eslint/no-explicit-any
    for (const [def, v] of this.stateValues) states.set(def, def.clone(v));
    const initStates = new Map<number, number>();
    for (const t of this.ts.types) if (t.initState !== 0) initStates.set(t.id, t.initState);
    return {
      frames,
      frameIndex: this.frame ? this.frames.indexOf(this.frame) : -1,
      pc: this.pc,
      sp: this.sp,
      steps: this.steps,
      status: this.status,
      exitCode: this.exitCode,
      errno: this.errno,
      lastPInvokeError: this.lastPInvokeError,
      randomState: this.randomState,
      stopDepth: this.stopDepth,
      mainReturnsInt: this.mainReturnsInt,
      cctorFor: this.cctorFor,
      initFailures: new Map(this.initFailures),
      typeObjects: new Map(this.typeObjects),
      fieldStubs: new Map(this.fieldStubs),
      initStates,
      states,
      tags: this.tags.slice(0, slots),
      tagType: this.tagType.slice(0, slots),
      heap: this.heap.snapshot(),
      host: this.host.snapshot?.(),
    };
  }

  /** Goes back to a state from `snapshot`, after the memory has been put back as it was then. */
  restore(s: InterpreterState): void {
    // The frames are copied again, so that the state can be restored more than once.
    this.frames.length = 0;
    this.frames.push(...copyFrames(s.frames));
    if (s.frameIndex >= 0) this.setRegisters(this.frames[s.frameIndex]);
    else this.frame = null;
    this.pc = s.pc;
    this.sp = s.sp;
    this.steps = s.steps;
    this.status = s.status;
    this.exitCode = s.exitCode;
    this.errno = s.errno;
    this.lastPInvokeError = s.lastPInvokeError;
    this.randomState = s.randomState;
    this.stopDepth = s.stopDepth;
    this.hosted = false;
    this.mainReturnsInt = s.mainReturnsInt;
    this.cctorFor = s.cctorFor;
    this.initFailures.clear();
    for (const [k, v] of s.initFailures) this.initFailures.set(k, v);
    this.typeObjects.clear();
    for (const [k, v] of s.typeObjects) this.typeObjects.set(k, v);
    this.fieldStubs.clear();
    for (const [k, v] of s.fieldStubs) this.fieldStubs.set(k, v);
    for (const t of this.ts.types) t.initState = s.initStates.get(t.id) ?? 0;
    this.stateValues.clear();
    for (const [def, v] of s.states) this.stateValues.set(def, def.clone(v));
    this.tags.fill(0);
    this.tagType.fill(0);
    this.tags.set(s.tags);
    this.tagType.set(s.tagType);
    this.heap.restore(s.heap);
    if (s.host !== undefined) this.host.restore?.(s.host);
  }

  /**
   * Whether a `pinned` local (the `fixed` statement) holds a reference. The real collector leaves that object where it is;
   * the test collector moves everything, so it waits until no frame pins an object.
   */
  private pinned(): boolean {
    for (const f of this.frames)
      for (const off of f.mc.pinnedLocals) if (this.mem.readRef(f.locals + off) !== 0) return true;
    return false;
  }

  /** The end of the part of the stack that has ever held a value: everything below it can differ between two runs. */
  stackExtent(): number {
    // The tags are 8 to a double: look from the end for the last that is set.
    const wide = new Float64Array(this.tags.buffer, this.tags.byteOffset, this.tags.length >> 3);
    let i = wide.length - 1;
    while (i >= 0 && wide[i] === 0) i--;
    return STACK_START + 8 * (8 * (i + 1) + 8);
  }

  /** The ranges of the memory that hold anything: where `Engine` looks for changes. */
  usedRanges(): [number, number][] {
    return [...this.heap.usedRanges(), [STACK_START, this.stackExtent()]];
  }

  // ---- Frames -------------------------------------------------------------------------------------------------

  private thisType(m: MethodInfo): LoadedType {
    return m.owner.kind === 'struct' ? this.ts.derived('byref', m.owner) : m.owner;
  }

  /** The code of a method: decoded IL and the layout of its frame. */
  codeOf(m: MethodInfo): MethodCode {
    let mc = this.codes.get(m.id);
    if (mc) return mc;
    const body = m.asm.methodBody(m.row);
    if (!body) throw new ExecError('unsupported', `${m} has no IL.`);
    const env: GenericEnv = { typeArgs: m.owner.typeArgs, methodArgs: m.typeArgs };
    const sig = m.signature;
    const argTypes = [...(m.hasThis ? [this.thisType(m)] : []), ...sig.params.slice(0, m.sig.requiredCount)];
    const argKinds = argTypes.map(kindOf);
    const argOffsets: number[] = [];
    let off = 0;
    for (const t of argTypes) {
      argOffsets.push(off);
      off += slotsOf(t) * 8;
    }
    const localSigs = body.localSigToken
      ? parseLocalSig(m.asm.md.blob(Table.StandAloneSig, tokenRow(body.localSigToken), 'Signature'))
      : [];
    const localTypes = localSigs.map((s) => this.ts.fromSig(m.asm, s, env));
    const localKinds = localTypes.map(kindOf);
    const localOffsets: number[] = [];
    let lsize = 0;
    for (const t of localTypes) {
      localOffsets.push(lsize);
      lsize += slotsOf(t) * 8;
    }
    const pinnedLocals = localOffsets.filter((_, i) => localSigs[i].k === 'pinned');
    const localTags = new Uint8Array(lsize >> 3);
    const localStructs: MethodCode['localStructs'] = [];
    localTypes.forEach((t, i) => {
      const slot = localOffsets[i] >> 3;
      localTags[slot] = KIND_TAG[localKinds[i]];
      if (localKinds[i] === K.Struct) {
        for (let s = 1; s < slotsOf(t); s++) localTags[slot + s] = Tag.Cont;
        localStructs.push({ slot, type: t });
      }
    });
    const rt = sig.returnType;
    const isVoid = rt.name === 'System.Void';
    mc = {
      method: m,
      dec: decode(body, m.toString()),
      env,
      argTypes,
      argKinds,
      argOffsets,
      argSlots: off >> 3,
      singleArgs: argKinds.flatMap((k, i) => (k === K.R4 ? [argOffsets[i]] : [])),
      localTypes,
      localKinds,
      localOffsets,
      localsSize: lsize,
      localTags,
      pinnedLocals,
      localStructs,
      retKind: isVoid ? -1 : kindOf(rt),
      retType: isVoid ? null : rt,
      retSlots: isVoid ? 0 : slotsOf(rt),
    };
    this.codes.set(m.id, mc);
    return mc;
  }

  /** Pushes a frame for `m`; its arguments are the top slots of the stack. */
  private begin(m: MethodInfo): void {
    if (this.frame) this.frame.pc = this.pc;
    const mc = this.codeOf(m);
    const base = this.sp - mc.argSlots * 8;
    const f = new Frame(mc, base);
    if (this.cctorFor) {
      f.cctorOf = this.cctorFor;
      this.cctorFor = null;
    }
    this.enter(f);
  }

  private enter(f: Frame): void {
    const mc = f.mc;
    if (f.evalBase + 0x1_0000 > STACK_LIMIT || this.frames.length >= MAX_FRAMES)
      throw new ExecError('exception', 'Stack overflow.', 'System.StackOverflowException');
    if (mc.localsSize > 0) {
      this.mem.fill(f.locals, mc.localsSize);
      const first = (f.locals - STACK_START) >> 3;
      this.tags.set(mc.localTags, first);
      for (const s of mc.localStructs) this.tagType[first + s.slot] = s.type.tracked ? s.type.id + 1 : 0;
    }
    for (const o of mc.singleArgs) this.dv.setFloat32(f.base + o, this.dv.getFloat64(f.base + o, true), true);
    this.frames.push(f);
    this.frame = f;
    this.mc = mc;
    this.ops = mc.dec.op;
    this.args = mc.dec.arg;
    this.pc = 0;
    this.sp = f.evalBase;
  }

  /** Returns from the current frame, leaving its result in the place of its arguments. */
  leaveFrame(): void {
    const f = this.frames.pop()!;
    const n = f.mc.retSlots;
    if (n > 0) this.moveSlots(f.base, this.sp - n * 8, n);
    this.sp = f.base + n * 8;
    this.resumeCaller();
  }

  private resumeCaller(): void {
    const top = this.frames[this.frames.length - 1];
    if (!top) {
      this.frame = null;
      if (!this.hosted) this.finish();
      return;
    }
    this.frame = top;
    this.mc = top.mc;
    this.ops = top.mc.dec.op;
    this.args = top.mc.dec.arg;
    this.pc = top.pc;
  }

  /** The entry point returned: its result, if it has one, is the exit code. */
  private finish(): void {
    this.status = 'exited';
    this.exitCode = this.mainReturnsInt ? this.dv.getInt32(this.sp - 8, true) & 0xff : 0;
  }

  // ---- Stack slots --------------------------------------------------------------------------------------------

  private slotIndex(addr: number): number {
    return (addr - STACK_START) >> 3;
  }

  push4(v: number): void {
    const s = this.sp;
    this.dv.setInt32(s, v, true);
    this.tags[(s - STACK_START) >> 3] = Tag.I4;
    this.sp = s + 8;
  }
  pushI8(v: bigint): void {
    const s = this.sp;
    this.dv.setBigInt64(s, v, true);
    this.tags[(s - STACK_START) >> 3] = Tag.I8;
    this.sp = s + 8;
  }
  pushFloat(v: number, single: boolean): void {
    const s = this.sp;
    this.dv.setFloat64(s, v, true);
    this.tags[(s - STACK_START) >> 3] = single ? Tag.R4 : Tag.R8;
    this.sp = s + 8;
  }
  pushNat(v: number): void {
    const s = this.sp;
    this.writeNat(s, v);
    this.tags[(s - STACK_START) >> 3] = Tag.Nat;
    this.sp = s + 8;
  }
  pushObj(a: number): void {
    const s = this.sp;
    this.mem.writeRefRaw(s, a);
    this.tags[(s - STACK_START) >> 3] = Tag.Obj;
    this.sp = s + 8;
  }
  pushRef(a: number): void {
    const s = this.sp;
    this.mem.writeRefRaw(s, a);
    this.tags[(s - STACK_START) >> 3] = Tag.Ref;
    this.sp = s + 8;
  }
  /** A struct value copied from memory onto the stack. */
  pushStruct(from: number, t: LoadedType): void {
    const s = this.sp;
    const n = slotsOf(t);
    this.mem.copy(s, from, t.size);
    const i = (s - STACK_START) >> 3;
    this.tags[i] = Tag.Struct;
    this.tagType[i] = t.tracked ? t.id + 1 : 0;
    for (let k = 1; k < n; k++) this.tags[i + k] = Tag.Cont;
    this.sp = s + n * 8;
  }

  /** Native integers are 8 bytes; JavaScript numbers hold them exactly up to 2^53. */
  readNat(a: number): number {
    return this.dv.getInt32(a + 4, true) * 4294967296 + this.dv.getUint32(a, true);
  }
  writeNat(a: number, v: number): void {
    const hi = Math.floor(v / 4294967296);
    this.dv.setUint32(a, v - hi * 4294967296, true);
    this.dv.setInt32(a + 4, hi, true);
  }

  /** Moves `n` slots with their tags (the ranges may overlap). */
  private moveSlots(dst: number, src: number, n: number): void {
    this.mem.copy(dst, src, n * 8);
    const d = this.slotIndex(dst);
    const s = this.slotIndex(src);
    this.tags.copyWithin(d, s, s + n);
    this.tagType.copyWithin(d, s, s + n);
  }

  /** Loads a value from memory onto the stack. */
  pushFrom(addr: number, k: number, t: LoadedType | null): void {
    const dv = this.dv;
    switch (k) {
      case K.I1:
        return this.push4(dv.getInt8(addr));
      case K.U1:
        return this.push4(dv.getUint8(addr));
      case K.I2:
        return this.push4(dv.getInt16(addr, true));
      case K.U2:
        return this.push4(dv.getUint16(addr, true));
      case K.I4:
        return this.push4(dv.getInt32(addr, true));
      case K.I8:
        return this.pushI8(dv.getBigInt64(addr, true));
      case K.R4:
        return this.pushFloat(dv.getFloat32(addr, true), true);
      case K.R8:
        return this.pushFloat(dv.getFloat64(addr, true), false);
      case K.Nat: {
        const s = this.sp;
        dv.setInt32(s, dv.getInt32(addr, true), true);
        dv.setInt32(s + 4, dv.getInt32(addr + 4, true), true);
        this.tags[(s - STACK_START) >> 3] = Tag.Nat;
        this.sp = s + 8;
        return;
      }
      case K.Obj:
        return this.pushObj(this.mem.readRef(addr));
      case K.Ref:
        return this.pushRef(this.mem.readRef(addr));
      default:
        return this.pushStruct(addr, t!);
    }
  }

  /** Pops the top of the stack into memory. */
  popTo(addr: number, k: number, t: LoadedType | null): void {
    const dv = this.dv;
    if (k === K.Struct) {
      const n = slotsOf(t!);
      this.sp -= n * 8;
      this.heap.copyValue(addr, this.sp, t!);
      return;
    }
    const s = (this.sp -= 8);
    const tag = this.tags[(s - STACK_START) >> 3];
    switch (k) {
      case K.I1:
      case K.U1:
        return dv.setUint8(addr, dv.getInt32(s, true));
      case K.I2:
      case K.U2:
        return dv.setUint16(addr, dv.getInt32(s, true), true);
      case K.I4:
        return dv.setInt32(addr, dv.getInt32(s, true), true);
      case K.I8:
        return dv.setBigInt64(addr, dv.getBigInt64(s, true), true);
      case K.R4:
        return dv.setFloat32(addr, dv.getFloat64(s, true), true);
      case K.R8:
        return dv.setFloat64(addr, dv.getFloat64(s, true), true);
      case K.Nat:
        if (tag === Tag.I4) return this.writeNat(addr, dv.getInt32(s, true));
        dv.setInt32(addr, dv.getInt32(s, true), true);
        return dv.setInt32(addr + 4, dv.getInt32(s + 4, true), true);
      default:
        return this.heap.writeRef(addr, this.mem.readRef(s));
    }
  }

  /** Returns from a frame that TypeScript runs. */
  returnFromNative(): void {
    this.leaveFrame();
  }
  copySlots(dst: number, src: number, n: number): void {
    this.moveSlots(dst, src, n);
  }
  setTag(addr: number, tag: number): void {
    this.tags[this.slotIndex(addr)] = tag;
  }

  /** The number of slots of the value on top of the stack. */
  private topSlots(): number {
    let i = this.slotIndex(this.sp) - 1;
    let n = 1;
    while (this.tags[i] === Tag.Cont) {
      i--;
      n++;
    }
    return n;
  }

  // ---- Roots --------------------------------------------------------------------------------------------------

  private visitStackRoots(visit: (r: Root) => void): void {
    const at = (a: number, interior: boolean): Root => ({
      get: () => this.mem.readRef(a),
      set: (v) => this.heap.writeRef(a, v),
      interior,
    });
    for (let fi = 0; fi < this.frames.length; fi++) {
      const f = this.frames[fi];
      const end = fi + 1 < this.frames.length ? this.frames[fi + 1].base : this.sp;
      for (let a = f.base; a < end; a += 8) {
        const i = this.slotIndex(a);
        switch (this.tags[i]) {
          case Tag.Obj:
            visit(at(a, false));
            break;
          case Tag.Ref:
            visit(at(a, true));
            break;
          case Tag.Struct: {
            const id = this.tagType[i];
            if (id > 0) {
              const t = this.ts.types[id - 1];
              for (const o of t.gc.refOffsets) visit(at(a + o, false));
              for (const o of t.gc.interiorOffsets) visit(at(a + o, true));
            }
            break;
          }
        }
      }
    }
  }

  /** The exceptions that are caught, unwinding or failing a static constructor. */
  private visitExceptionRoots(visit: (r: Root) => void): void {
    const cell = (get: () => number, set: (v: number) => void): void => visit({ get, set, interior: false });
    const thr = (t: Throw): void =>
      cell(
        () => t.exc,
        (v) => (t.exc = v),
      );
    for (const f of this.frames) {
      for (const k of f.caught.keys())
        cell(
          () => f.caught.get(k)!,
          (v) => f.caught.set(k, v),
        );
      for (const p of f.pending) if (p.unwind) thr(p.unwind);
      if (f.filterOf) thr(f.filterOf);
    }
    for (const id of this.initFailures.keys())
      cell(
        () => this.initFailures.get(id)!,
        (v) => this.initFailures.set(id, v),
      );
  }

  // ---- Raising and unsupported features -----------------------------------------------------------------------

  /**
   * A managed exception raised by the runtime itself: the interpreter loop catches it and starts its two passes. The
   * exception is made by its own constructor, so its message is the one the real runtime gives.
   */
  raise(type: string, message = ''): never {
    throw new Thrown(this.makeException(type, message));
  }

  /** A new exception object of the type `Namespace.Name`, made by its constructor with no argument or a message. */
  makeException(type: string, message = ''): number {
    const dot = type.lastIndexOf('.');
    const t = this.ts.core(type.slice(0, dot), type.slice(dot + 1));
    const obj = this.heap.allocObject(t);
    const ctor = t.methods.find(
      (m) =>
        m.name === '.ctor' &&
        !m.isStatic &&
        (message
          ? m.signature.params.length === 1 && m.signature.params[0].name === 'System.String'
          : m.signature.params.length === 0),
    );
    if (!ctor) throw new ExecError('internal', `${type} has no constructor for the runtime to use.`);
    this.invoke(ctor, message ? [obj, this.heap.newString(message)] : [obj]);
    return obj;
  }

  /** What the host is told about an exception that nothing handled: its type and message. */
  private describe(exc: number): ExecError {
    const t = this.heap.typeOf(exc);
    const f = this.ts.core('System', 'Exception').instanceFields.find((x) => x.name === '_message')!;
    const m = this.mem.readRef(exc + f.offset);
    return new ExecError('exception', `${t.name}${m ? `: ${this.heap.readString(m)}` : ''}`, t.name);
  }

  /** Ends the run: the program uses a feature that the interpreter does not have, started by a call of `m`. */
  stop(feature: string, m: MethodInfo): never {
    // Name the call that the program made: the first library method above the last frame of the program.
    const frames = this.frames;
    let at = frames.length - 1;
    while (at >= 0 && frames[at].method.asm !== this.app) at--;
    const called = at >= 0 && at + 1 < frames.length ? frames[at + 1].method : m;
    const where = at >= 0 ? ` (in ${frames[at].method})` : '';
    throw new ExecError('unsupported', `${feature}: the program called ${called}${where}.`);
  }

  unsupported(what: string): never {
    const m = this.frame ? ` (in ${this.frame.method})` : '';
    throw new ExecError('unsupported', `${what} is not supported yet${m}.`);
  }

  // ---- Operands -----------------------------------------------------------------------------------------------

  private operand<T>(pc: number, make: () => T): T {
    const res = this.mc.dec.res;
    let r = res[pc] as T | undefined;
    if (r === undefined) r = res[pc] = make();
    return r;
  }

  private typeOperand(pc: number): LoadedType {
    return this.operand(pc, () => this.ts.fromToken(this.mc.method.asm, this.args[pc], this.mc.env));
  }
  /** A method token. Array members (`Get`, `Set`, `Address`, `.ctor` of `T[,]`) have no MethodDef. */
  private methodOperand(pc: number): MethodInfo | ArrayMember {
    return this.operand(pc, () => {
      const asm = this.mc.method.asm;
      const tok = this.args[pc] >>> 0;
      if (tokenTable(tok) === Table.MemberRef) {
        const parent = asm.md.token(Table.MemberRef, tokenRow(tok), 'Class');
        if (tokenTable(parent) === Table.TypeSpec) {
          const owner = this.ts.fromToken(asm, parent, this.mc.env);
          if (owner.kind === 'array') {
            const special = ARRAY_MEMBERS[asm.md.string(Table.MemberRef, tokenRow(tok), 'Name')];
            if (special) return { special, type: owner };
          }
        }
      }
      const m = this.ts.resolveMethod(asm, tok, this.mc.env);
      this.methodsById.set(m.id, m);
      return m;
    });
  }
  private methodOnly(pc: number): MethodInfo {
    const m = this.methodOperand(pc);
    if ('special' in m) this.unsupported('Taking the address of an array method');
    return m;
  }
  private fieldOperand(pc: number): FieldInfo {
    return this.operand(pc, () => {
      const f = this.ts.resolveField(this.mc.method.asm, this.args[pc], this.mc.env);
      this.fieldsById.set(f.id, f);
      return f;
    });
  }

  functionPointer(m: MethodInfo): number {
    this.methodsById.set(m.id, m);
    return FNPTR_BASE + m.id;
  }
  methodOfPointer(p: number): MethodInfo {
    const m = this.methodsById.get(p - FNPTR_BASE);
    if (!m) this.raise('System.AccessViolationException', `0x${p.toString(16)} is not a function pointer.`);
    return m;
  }

  /** The `RuntimeType` object of a type; its `m_handle` is the type pointer. */
  typeObject(t: LoadedType): number {
    let a = this.typeObjects.get(t.id);
    if (a === undefined) {
      const rt = this.ts.core('System', 'RuntimeType');
      a = this.heap.allocObject(rt);
      const h = rt.instanceFields.find((f) => f.name === 'm_handle')!;
      this.writeNat(a + h.offset, this.heap.typeTable.pointer(t));
      this.typeObjects.set(t.id, a);
    }
    return a;
  }
  /** The type that a `RuntimeType` object stands for. */
  typeOfObject(addr: number): LoadedType {
    const rt = this.ts.core('System', 'RuntimeType');
    const h = rt.instanceFields.find((f) => f.name === 'm_handle')!;
    return this.heap.typeTable.type(this.readNat(addr + h.offset));
  }

  // ---- Static constructors ------------------------------------------------------------------------------------

  /**
   * Runs the static constructor of `t` if it has not run: pushes its frame and returns true, and the instruction that
   * needed it then runs again. A constructor that is running counts as done, as in the CLR for the same thread.
   */
  private ensureInit(t: LoadedType): boolean {
    if (t.initState === 3) throw new Thrown(this.initFailures.get(t.id)!);
    if (t.initState !== 0) return false;
    t.initState = 1;
    if (t.kind === 'class' || t.kind === 'struct') {
      const cctor = t.methods.find((m) => m.name === '.cctor' && m.isStatic);
      if (cctor && cctor.rva !== 0) {
        this.pc -= 1;
        this.cctorFor = t;
        this.tap?.({ t: 'cctor', type: t.name });
        this.begin(cctor);
        this.frame!.retried = true;
        return true;
      }
    }
    return false;
  }

  /** Runs the static constructor of `t` now, from TypeScript, if it has not run. */
  runStaticConstructor(t: LoadedType): void {
    if (t.initState === 3) throw new Thrown(this.initFailures.get(t.id)!);
    if (t.initState !== 0) return;
    t.initState = 1;
    const cctor = t.methods.find((m) => m.name === '.cctor' && m.isStatic);
    if (cctor && cctor.rva !== 0) {
      this.cctorFor = t;
      this.invoke(cctor);
    }
  }

  /** Whether a call or `newobj` on a type must first run its static constructor (not for `beforefieldinit`). */
  private precise(t: LoadedType): boolean {
    return (t.initState === 0 || t.initState === 3) && (t.typeFlags & 0x100000) === 0;
  }

  // ---- The loop -----------------------------------------------------------------------------------------------

  /**
   * Executes up to `max` instructions, or until the frame count drops to `stopDepth`. An exception that the loop
   * raises (or that a native raises) starts the two passes here, and the loop goes on in the handler.
   */
  exec(max: number): void {
    this.execDepth++;
    try {
      while (max > 0) {
        const before = this.steps;
        try {
          this.execLoop(max);
          return;
        } catch (e) {
          max -= this.steps - before;
          if (e instanceof Thrown) this.beginThrow(e.exception);
          else if (
            e instanceof ExecError &&
            e.exceptionType === 'System.StackOverflowException' &&
            !this.hosted
          )
            this.terminate('Stack overflow.\n');
          else throw e;
        }
      }
    } finally {
      this.execDepth--;
    }
  }

  private execLoop(max: number): void {
    const dv = this.dv;
    const tags = this.tags;
    let done = 0;
    try {
      while (done < max && this.status === 'running' && this.frames.length > this.stopDepth) {
        // A collection moves objects, so it waits for a point where only the memory holds addresses: between two
        // instructions, outside any call that the host or a native made.
        if (this.heap.gcPending && !this.hosted && !this.pinned()) this.heap.collect();
        const f = this.frame!;
        if (f.native) {
          f.native(this, f);
          done++;
          continue;
        }
        const pc = this.pc;
        const op = this.ops[pc];
        done++;
        this.pc = pc + 1;
        switch (op) {
          case Op.Nop:
          case Op.Break:
            break;
          case Op.Ldnull:
            this.pushObj(0);
            break;
          case Op.Ldc4:
            this.push4(this.args[pc]);
            break;
          case Op.Ldc8:
            this.pushI8(this.mc.dec.wide[pc] as bigint);
            break;
          case Op.Ldc_r4:
            this.pushFloat(this.mc.dec.wide[pc] as number, true);
            break;
          case Op.Ldc_r8:
            this.pushFloat(this.mc.dec.wide[pc] as number, false);
            break;
          case Op.Ldstr:
            // The string is cached, not its address: the collector may move the object.
            this.pushObj(
              this.heap.intern(
                this.operand(pc, () => this.mc.method.asm.md.userString(this.args[pc] & 0xffffff)),
              ),
            );
            break;
          case Op.Dup: {
            const n = this.topSlots();
            this.moveSlots(this.sp, this.sp - n * 8, n);
            this.sp += n * 8;
            break;
          }
          case Op.Pop:
            this.sp -= this.topSlots() * 8;
            break;

          // ---- Arguments and locals
          case Op.Ldarg: {
            const i = this.args[pc];
            this.pushFrom(f.argBase + this.mc.argOffsets[i], this.mc.argKinds[i], this.mc.argTypes[i]);
            break;
          }
          case Op.Ldarga:
            this.pushRef(f.argBase + this.mc.argOffsets[this.args[pc]]);
            break;
          case Op.Starg: {
            const i = this.args[pc];
            this.popTo(f.argBase + this.mc.argOffsets[i], this.mc.argKinds[i], this.mc.argTypes[i]);
            break;
          }
          case Op.Ldloc: {
            const i = this.args[pc];
            this.pushFrom(f.locals + this.mc.localOffsets[i], this.mc.localKinds[i], this.mc.localTypes[i]);
            break;
          }
          case Op.Ldloca:
            this.pushRef(f.locals + this.mc.localOffsets[this.args[pc]]);
            break;
          case Op.Stloc: {
            const i = this.args[pc];
            this.popTo(f.locals + this.mc.localOffsets[i], this.mc.localKinds[i], this.mc.localTypes[i]);
            break;
          }

          // ---- Branches
          case Op.Br:
            this.pc = this.args[pc];
            break;
          case Op.Brfalse:
          case Op.Brtrue: {
            const sl = (this.sp -= 8);
            const zero =
              tags[(sl - STACK_START) >> 3] === Tag.I4
                ? dv.getInt32(sl, true) === 0
                : dv.getInt32(sl, true) === 0 && dv.getInt32(sl + 4, true) === 0;
            if (zero === (op === Op.Brfalse)) this.pc = this.args[pc];
            break;
          }
          case Op.Beq:
          case Op.Bge:
          case Op.Bgt:
          case Op.Ble:
          case Op.Blt:
          case Op.BneUn:
          case Op.BgeUn:
          case Op.BgtUn:
          case Op.BleUn:
          case Op.BltUn:
            if (this.branchTaken(op)) this.pc = this.args[pc];
            break;
          case Op.Switch: {
            const v = dv.getInt32((this.sp -= 8), true) >>> 0;
            const targets = this.mc.dec.wide[pc] as Int32Array;
            if (v < targets.length) this.pc = targets[v];
            break;
          }
          case Op.Ceq:
          case Op.Cgt:
          case Op.CgtUn:
          case Op.Clt:
          case Op.CltUn:
            this.compare(op);
            break;

          // ---- Arithmetic
          case Op.Add:
          case Op.Sub:
          case Op.Mul:
          case Op.Div:
          case Op.DivUn:
          case Op.Rem:
          case Op.RemUn:
          case Op.And:
          case Op.Or:
          case Op.Xor:
            this.binary(op);
            break;
          case Op.Shl:
          case Op.Shr:
          case Op.ShrUn:
            this.shift(op);
            break;
          case Op.AddOvf:
          case Op.AddOvfUn:
          case Op.SubOvf:
          case Op.SubOvfUn:
          case Op.MulOvf:
          case Op.MulOvfUn:
            this.binaryOvf(op);
            break;
          case Op.Neg:
          case Op.Not:
            this.unary(op);
            break;
          case Op.Ckfinite: {
            const v = dv.getFloat64(this.sp - 8, true);
            if (!Number.isFinite(v)) this.raise('System.ArithmeticException');
            break;
          }
          case Op.ConvI1:
          case Op.ConvI2:
          case Op.ConvI4:
          case Op.ConvI8:
          case Op.ConvR4:
          case Op.ConvR8:
          case Op.ConvU4:
          case Op.ConvU8:
          case Op.ConvU2:
          case Op.ConvU1:
          case Op.ConvI:
          case Op.ConvU:
          case Op.ConvRUn:
            this.convert(op);
            break;
          case Op.ConvOvfI1:
          case Op.ConvOvfU1:
          case Op.ConvOvfI2:
          case Op.ConvOvfU2:
          case Op.ConvOvfI4:
          case Op.ConvOvfU4:
          case Op.ConvOvfI8:
          case Op.ConvOvfU8:
          case Op.ConvOvfI:
          case Op.ConvOvfU:
          case Op.ConvOvfI1Un:
          case Op.ConvOvfU1Un:
          case Op.ConvOvfI2Un:
          case Op.ConvOvfU2Un:
          case Op.ConvOvfI4Un:
          case Op.ConvOvfU4Un:
          case Op.ConvOvfI8Un:
          case Op.ConvOvfU8Un:
          case Op.ConvOvfIUn:
          case Op.ConvOvfUUn:
            this.convertOvf(op);
            break;

          // ---- Indirect loads and stores
          case Op.LdindI1:
          case Op.LdindU1:
          case Op.LdindI2:
          case Op.LdindU2:
          case Op.LdindI4:
          case Op.LdindU4:
          case Op.LdindI8:
          case Op.LdindI:
          case Op.LdindR4:
          case Op.LdindR8:
          case Op.LdindRef: {
            const a = this.popAddress();
            this.pushFrom(a, INDIRECT_KIND[op - Op.LdindI1], null);
            break;
          }
          case Op.StindRef:
          case Op.StindI1:
          case Op.StindI2:
          case Op.StindI4:
          case Op.StindI8:
          case Op.StindR4:
          case Op.StindR8:
          case Op.StindI: {
            const kind = op === Op.StindI ? K.Nat : STORE_KIND[op - Op.StindRef];
            const slot = this.sp - 8;
            const a = this.addressAt(slot - 8);
            this.popTo(a, kind, null);
            this.sp -= 8;
            break;
          }
          case Op.Ldobj: {
            const t = this.typeOperand(pc);
            this.pushFrom(this.popAddress(), kindOf(t), t);
            break;
          }
          case Op.Stobj: {
            const t = this.typeOperand(pc);
            const n = slotsOf(t);
            const a = this.addressAt(this.sp - n * 8 - 8);
            this.popTo(a, kindOf(t), t);
            this.sp -= 8;
            break;
          }
          case Op.Cpobj: {
            const t = this.typeOperand(pc);
            const src = this.popAddress();
            const dst = this.popAddress();
            if (t.isReference) this.heap.writeRef(dst, this.mem.readRef(src));
            else this.heap.copyValue(dst, src, t);
            break;
          }
          case Op.Initobj: {
            const t = this.typeOperand(pc);
            const a = this.popAddress();
            this.mem.fill(a, t.size);
            break;
          }
          case Op.Cpblk: {
            const n = dv.getInt32((this.sp -= 8), true) >>> 0;
            const src = this.popAddress();
            const dst = this.popAddress();
            this.mem.copy(dst, src, n);
            break;
          }
          case Op.Initblk: {
            const n = dv.getInt32((this.sp -= 8), true) >>> 0;
            const v = dv.getInt32((this.sp -= 8), true);
            const dst = this.popAddress();
            this.mem.fill(dst, n, v & 0xff);
            break;
          }
          case Op.Localloc: {
            const s = this.sp - 8;
            const size = (dv.getInt32(s, true) + 7) & ~7;
            if (size < 0) this.raise('System.OverflowException');
            const start = s;
            if (start + size + 0x1_0000 > STACK_LIMIT) this.raise('System.StackOverflowException');
            this.mem.fill(start, size);
            const first = this.slotIndex(start);
            tags.fill(Tag.None, first, first + (size >> 3));
            this.sp = start + size;
            f.evalBase = this.sp;
            this.pushNat(start);
            break;
          }
          case Op.Sizeof:
            this.push4(this.typeOperand(pc).size);
            break;

          // ---- Fields
          case Op.Ldfld:
            this.loadField(this.fieldOperand(pc));
            break;
          case Op.Ldflda: {
            const fld = this.fieldOperand(pc);
            this.pushRef(this.fieldAddress(fld, this.popAddress()));
            break;
          }
          case Op.Stfld: {
            const fld = this.fieldOperand(pc);
            const sl = slotsOf(fld.shape);
            const base = this.addressAt(this.sp - sl * 8 - 8);
            this.popTo(base + fld.offset, kindOf(fld.shape), fld.shape);
            this.sp -= 8;
            break;
          }
          case Op.Ldsfld: {
            const fld = this.fieldOperand(pc);
            if (this.ensureInit(fld.owner)) break;
            this.pushFrom(this.heap.staticsOf(fld.owner) + fld.offset, kindOf(fld.shape), fld.shape);
            break;
          }
          case Op.Ldsflda: {
            const fld = this.fieldOperand(pc);
            if (this.ensureInit(fld.owner)) break;
            this.pushRef(this.heap.staticsOf(fld.owner) + fld.offset);
            break;
          }
          case Op.Stsfld: {
            const fld = this.fieldOperand(pc);
            if (this.ensureInit(fld.owner)) break;
            this.popTo(this.heap.staticsOf(fld.owner) + fld.offset, kindOf(fld.shape), fld.shape);
            break;
          }

          // ---- Objects, arrays, boxing and casts
          case Op.Newobj:
            this.newobj(pc);
            break;
          case Op.Newarr: {
            const elem = this.typeOperand(pc);
            const n = this.popLength();
            this.pushObj(this.heap.allocArray(this.ts.arrayOf(elem, 1, true), n));
            break;
          }
          case Op.Ldlen: {
            const a = this.popAddress();
            this.pushNat(this.mem.readU32(a + 8));
            break;
          }
          case Op.Box:
            this.box(this.typeOperand(pc));
            break;
          case Op.UnboxAny:
          case Op.Unbox:
            this.unbox(this.typeOperand(pc), op === Op.UnboxAny);
            break;
          case Op.Castclass:
          case Op.Isinst:
            this.cast(this.typeOperand(pc), op === Op.Castclass);
            break;
          case Op.LdelemI1:
          case Op.LdelemU1:
          case Op.LdelemI2:
          case Op.LdelemU2:
          case Op.LdelemI4:
          case Op.LdelemU4:
          case Op.LdelemI8:
          case Op.LdelemI:
          case Op.LdelemR4:
          case Op.LdelemR8:
          case Op.LdelemRef:
          case Op.Ldelem: {
            const idx = this.popIndex();
            const arr = this.popAddress();
            const elem = this.elementOf(arr, idx);
            if (op === Op.Ldelem) {
              const t = this.typeOperand(pc);
              this.pushFrom(elem, kindOf(t), t);
            } else {
              this.pushFrom(elem, ELEM_LOAD_KIND[op - Op.LdelemI1], null);
            }
            break;
          }
          case Op.Ldelema: {
            const t = this.typeOperand(pc);
            const idx = this.popIndex();
            const arr = this.popAddress();
            if (t.isReference && !this.heap.typeOf(arr).element!.isValueType) {
              const at = this.heap.typeOf(arr).element!;
              if (at !== t) this.raise('System.ArrayTypeMismatchException');
            }
            this.pushRef(this.elementOf(arr, idx));
            break;
          }
          case Op.StelemI:
          case Op.StelemI1:
          case Op.StelemI2:
          case Op.StelemI4:
          case Op.StelemI8:
          case Op.StelemR4:
          case Op.StelemR8:
          case Op.StelemRef:
          case Op.Stelem: {
            const t = op === Op.Stelem ? this.typeOperand(pc) : null;
            const sl = t ? slotsOf(t) : 1;
            const idxSlot = this.sp - sl * 8 - 8;
            const idx = this.indexAt(idxSlot);
            const arr = this.addressAt(idxSlot - 8);
            const elem = this.elementOf(arr, idx);
            if (op === Op.StelemRef || (t !== null && kindOf(t) === K.Obj)) {
              const v = this.mem.readRef(this.sp - 8);
              if (v !== 0) {
                const et = this.heap.typeOf(arr).element!;
                const vt = this.heap.typeOf(v);
                if (vt !== et && !this.ts.isAssignable(vt, et))
                  this.raise('System.ArrayTypeMismatchException');
              }
              this.popTo(elem, K.Obj, null);
            } else if (t) this.popTo(elem, kindOf(t), t);
            else this.popTo(elem, STELEM_KIND[op - Op.StelemI], null);
            this.sp -= 16;
            break;
          }

          // ---- Calls
          case Op.Call:
            this.call(this.methodOperand(pc), false, pc);
            break;
          case Op.Callvirt:
            this.call(this.methodOperand(pc), true, pc);
            break;
          case Op.Calli:
            this.calli();
            break;
          case Op.Ret:
            this.leaveFrame();
            break;
          case Op.Ldftn:
            this.pushNat(this.functionPointer(this.methodOnly(pc)));
            break;
          case Op.Ldvirtftn: {
            const m = this.methodOnly(pc);
            const obj = this.popAddress();
            const target = this.resolveVirtual(this.heap.typeOf(obj), m);
            this.pushNat(this.functionPointer(target));
            break;
          }
          case Op.Ldtoken:
            this.ldtoken(pc);
            break;

          // ---- Exception regions
          case Op.Leave:
            this.leave(this.args[pc]);
            break;
          case Op.Endfinally:
            this.endfinally();
            break;
          case Op.Throw:
            this.beginThrow(this.popAddress());
            break;
          case Op.Rethrow:
            this.rethrow();
            break;
          case Op.Endfilter:
            this.endfilter();
            break;

          case Op.Jmp:
          case Op.Arglist:
          case Op.Mkrefany:
          case Op.Refanyval:
          case Op.Refanytype:
            this.unsupported(`The instruction ${OP_NAMES.get(op) ?? op}`);
            break;
          default:
            this.unsupported(`The opcode 0x${op.toString(16)}`);
        }
      }
    } catch (e) {
      if (e instanceof Error && !(e instanceof ExecError) && this.frame) {
        const f = this.frame;
        const il = this.mc.dec.il[this.pc - 1] ?? 0;
        e.message += ` [in ${f.method} at IL_${il.toString(16).padStart(4, '0')}, step ${this.steps + done}]`;
      }
      throw e;
    } finally {
      this.steps += done;
    }
  }

  // ---- Operands from the stack --------------------------------------------------------------------------------

  /** The address in the slot at `slot`; a null reference raises `NullReferenceException`. */
  private addressAt(slot: number): number {
    const a = this.mem.readRef(slot);
    if (isNull(a)) this.raise('System.NullReferenceException');
    return a;
  }

  /** Pops an object reference or pointer. */
  popAddress(): number {
    return this.addressAt((this.sp -= 8));
  }

  /** The integer in a slot as a number: an int32, or a native integer. */
  slotNumber(slot: number): number {
    return this.indexAt(slot);
  }

  private indexAt(slot: number): number {
    return this.tags[this.slotIndex(slot)] === Tag.I4 ? this.dv.getInt32(slot, true) : this.readNat(slot);
  }
  private popIndex(): number {
    return this.indexAt((this.sp -= 8));
  }
  private popLength(): number {
    const n = this.indexAt((this.sp -= 8));
    if (n < 0 || n > 0x7fffffff) this.raise('System.OverflowException');
    return n;
  }

  /** The address of an element, after the check of the index. */
  private elementOf(arr: number, idx: number): number {
    if (idx < 0 || idx >= this.mem.readU32(arr + 8)) this.raise('System.IndexOutOfRangeException');
    return this.heap.elementAddress(arr, idx);
  }

  // ---- Fields -------------------------------------------------------------------------------------------------

  fieldAddress(f: FieldInfo, obj: number): number {
    return obj + f.offset;
  }

  private loadField(f: FieldInfo): void {
    const k = kindOf(f.shape);
    const tag = this.tags[this.slotIndex(this.sp - 8)];
    if (tag === Tag.Struct || tag === Tag.Cont) {
      // A struct value on the stack: take the field out of it.
      const base = this.sp - this.topSlots() * 8;
      this.sp = base;
      this.pushFrom(base + f.offset, k, f.shape);
      return;
    }
    this.pushFrom(this.popAddress() + f.offset, k, f.shape);
  }

  // ---- Arithmetic ---------------------------------------------------------------------------------------------

  /** A value of an integer slot as a number when that is exact, otherwise as a bigint. */
  private natVal(a: number, tag: number): number | bigint {
    if (tag === Tag.I4) return this.dv.getInt32(a, true);
    const hi = this.dv.getInt32(a + 4, true);
    if (hi >= -0x200000 && hi < 0x200000) return hi * 4294967296 + this.dv.getUint32(a, true);
    return this.dv.getBigInt64(a, true);
  }

  /** A value of an integer slot as a bigint; `unsigned` zero-extends 32-bit values. */
  private big(a: number, tag: number, unsigned: boolean): bigint {
    if (tag === Tag.I4) return BigInt(unsigned ? this.dv.getUint32(a, true) : this.dv.getInt32(a, true));
    return unsigned ? this.dv.getBigUint64(a, true) : this.dv.getBigInt64(a, true);
  }

  private setNat(a: number, v: number | bigint, tag: number): void {
    if (typeof v === 'number') this.writeNat(a, v);
    else this.dv.setBigInt64(a, BigInt.asIntN(64, v), true);
    this.tags[this.slotIndex(a)] = tag;
  }

  private binary(op: number): void {
    const dv = this.dv;
    const sb = this.sp - 8;
    const sa = sb - 8;
    const ta = this.tags[this.slotIndex(sa)];
    const tb = this.tags[this.slotIndex(sb)];
    this.sp = sb;
    if (ta === Tag.I4 && tb === Tag.I4) {
      const a = dv.getInt32(sa, true);
      const b = dv.getInt32(sb, true);
      let r: number;
      switch (op) {
        case Op.Add:
          r = (a + b) | 0;
          break;
        case Op.Sub:
          r = (a - b) | 0;
          break;
        case Op.Mul:
          r = Math.imul(a, b);
          break;
        case Op.Div:
          if (b === 0) this.raise('System.DivideByZeroException');
          if (b === -1 && a === -2147483648) this.raise('System.OverflowException');
          r = Math.trunc(a / b);
          break;
        case Op.Rem:
          if (b === 0) this.raise('System.DivideByZeroException');
          if (b === -1) {
            if (a === -2147483648) this.raise('System.OverflowException');
            r = 0;
          } else r = a % b;
          break;
        case Op.DivUn:
          if (b === 0) this.raise('System.DivideByZeroException');
          r = Math.floor((a >>> 0) / (b >>> 0)) | 0;
          break;
        case Op.RemUn:
          if (b === 0) this.raise('System.DivideByZeroException');
          r = ((a >>> 0) % (b >>> 0)) | 0;
          break;
        case Op.And:
          r = a & b;
          break;
        case Op.Or:
          r = a | b;
          break;
        default:
          r = a ^ b;
      }
      dv.setInt32(sa, r, true);
      return;
    }
    if (ta === Tag.R4 || ta === Tag.R8 || tb === Tag.R4 || tb === Tag.R8) {
      const a = dv.getFloat64(sa, true);
      const b = dv.getFloat64(sb, true);
      let r: number;
      switch (op) {
        case Op.Add:
          r = a + b;
          break;
        case Op.Sub:
          r = a - b;
          break;
        case Op.Mul:
          r = a * b;
          break;
        case Op.Div:
          r = a / b;
          break;
        case Op.Rem:
          r = a % b;
          break;
        default:
          this.unsupported('A bitwise operation on a floating point value');
      }
      const single = ta === Tag.R4 && tb === Tag.R4;
      dv.setFloat64(sa, single ? Math.fround(r) : r, true);
      this.tags[this.slotIndex(sa)] = single ? Tag.R4 : Tag.R8;
      return;
    }
    if (ta === Tag.I8 || tb === Tag.I8) {
      const un = op === Op.DivUn || op === Op.RemUn;
      const a = this.big(sa, ta, un);
      const b = this.big(sb, tb, un);
      let r: bigint;
      switch (op) {
        case Op.Add:
          r = a + b;
          break;
        case Op.Sub:
          r = a - b;
          break;
        case Op.Mul:
          r = a * b;
          break;
        case Op.Div:
        case Op.Rem:
        case Op.DivUn:
        case Op.RemUn:
          if (b === 0n) this.raise('System.DivideByZeroException');
          if (!un && b === -1n && a === -0x8000000000000000n) this.raise('System.OverflowException');
          r = op === Op.Div || op === Op.DivUn ? a / b : a % b;
          break;
        case Op.And:
          r = a & b;
          break;
        case Op.Or:
          r = a | b;
          break;
        default:
          r = a ^ b;
      }
      dv.setBigInt64(sa, BigInt.asIntN(64, r), true);
      this.tags[this.slotIndex(sa)] = Tag.I8;
      return;
    }
    // Native integers and pointers.
    let tag: number = Tag.Nat;
    if (op === Op.Add && (ta === Tag.Ref || tb === Tag.Ref)) tag = Tag.Ref;
    else if (op === Op.Sub) {
      if (ta === Tag.Ref && tb !== Tag.Ref) tag = Tag.Ref;
    }
    const x = this.natVal(sa, ta);
    const y = this.natVal(sb, tb);
    if (typeof x === 'number' && typeof y === 'number') {
      let r: number | undefined;
      switch (op) {
        case Op.Add:
          r = x + y;
          break;
        case Op.Sub:
          r = x - y;
          break;
        case Op.Mul:
          r = x * y;
          break;
        case Op.Div:
        case Op.Rem:
          if (y === 0) this.raise('System.DivideByZeroException');
          if (Math.abs(x) < 2147483648 && Math.abs(y) < 2147483648)
            r = op === Op.Div ? Math.trunc(x / y) : x % y;
          break;
        case Op.DivUn:
        case Op.RemUn:
          if (y === 0) this.raise('System.DivideByZeroException');
          if (x >= 0 && y > 0 && x < 2147483648 * 2 && y < 2147483648 * 2)
            r = op === Op.DivUn ? Math.floor(x / y) : x % y;
          break;
        case Op.And:
        case Op.Or:
        case Op.Xor:
          if (x >= -2147483648 && x < 2147483648 && y >= -2147483648 && y < 2147483648) {
            r = op === Op.And ? x & y : op === Op.Or ? x | y : x ^ y;
          }
          break;
      }
      if (r !== undefined && Math.abs(r) <= 9007199254740991) {
        this.setNat(sa, r === 0 ? 0 : r, tag);
        return;
      }
    }
    const un = op === Op.DivUn || op === Op.RemUn;
    const a = this.big(sa, ta, un);
    const b = this.big(sb, tb, un);
    let r: bigint;
    switch (op) {
      case Op.Add:
        r = a + b;
        break;
      case Op.Sub:
        r = a - b;
        break;
      case Op.Mul:
        r = a * b;
        break;
      case Op.Div:
      case Op.Rem:
      case Op.DivUn:
      case Op.RemUn:
        if (b === 0n) this.raise('System.DivideByZeroException');
        if (!un && b === -1n && a === -0x8000000000000000n) this.raise('System.OverflowException');
        r = op === Op.Div || op === Op.DivUn ? a / b : a % b;
        break;
      case Op.And:
        r = a & b;
        break;
      case Op.Or:
        r = a | b;
        break;
      default:
        r = a ^ b;
    }
    this.setNat(sa, r, tag);
  }

  private shift(op: number): void {
    const dv = this.dv;
    const sb = this.sp - 8;
    const sa = sb - 8;
    const ta = this.tags[this.slotIndex(sa)];
    const n = Number(this.natVal(sb, this.tags[this.slotIndex(sb)])) & 0xffff;
    this.sp = sb;
    if (ta === Tag.I4) {
      const a = dv.getInt32(sa, true);
      const c = n & 31;
      dv.setInt32(sa, op === Op.Shl ? a << c : op === Op.Shr ? a >> c : (a >>> c) | 0, true);
      return;
    }
    const c = n & 63;
    const v = this.natVal(sa, ta);
    if (typeof v === 'number') {
      let r: number | undefined;
      if (op === Op.Shr) r = Math.floor(v / 2 ** c);
      else if (op === Op.ShrUn && v >= 0) r = Math.floor(v / 2 ** c);
      else if (op === Op.Shl && Math.abs(v * 2 ** c) <= 9007199254740991) r = v * 2 ** c;
      if (r !== undefined) {
        this.setNat(sa, r === 0 ? 0 : r, ta);
        return;
      }
    }
    const a = this.big(sa, ta, op === Op.ShrUn);
    const r = op === Op.Shl ? a << BigInt(c) : a >> BigInt(c);
    if (ta === Tag.I8) {
      dv.setBigInt64(sa, BigInt.asIntN(64, r), true);
    } else this.setNat(sa, r, ta);
  }

  private unary(op: number): void {
    const dv = this.dv;
    const s = this.sp - 8;
    const t = this.tags[this.slotIndex(s)];
    switch (t) {
      case Tag.I4:
        dv.setInt32(s, op === Op.Neg ? -dv.getInt32(s, true) | 0 : ~dv.getInt32(s, true), true);
        return;
      case Tag.R4:
      case Tag.R8:
        if (op === Op.Not) this.unsupported('not on a floating point value');
        dv.setFloat64(s, -dv.getFloat64(s, true), true);
        return;
      default: {
        const a = this.big(s, t, false);
        dv.setBigInt64(s, BigInt.asIntN(64, op === Op.Neg ? -a : ~a), true);
      }
    }
  }

  private binaryOvf(op: number): void {
    const dv = this.dv;
    const sb = this.sp - 8;
    const sa = sb - 8;
    const ta = this.tags[this.slotIndex(sa)];
    const tb = this.tags[this.slotIndex(sb)];
    this.sp = sb;
    if (ta === Tag.R4 || ta === Tag.R8) this.unsupported('A checked operation on a floating point value');
    const un = op === Op.AddOvfUn || op === Op.SubOvfUn || op === Op.MulOvfUn;
    const a = this.big(sa, ta, un);
    const b = this.big(sb, tb, un);
    const r =
      op === Op.AddOvf || op === Op.AddOvfUn ? a + b : op === Op.SubOvf || op === Op.SubOvfUn ? a - b : a * b;
    const wide = ta !== Tag.I4 || tb !== Tag.I4;
    const [min, max] = wide
      ? un
        ? [0n, 0xffffffffffffffffn]
        : [-0x8000000000000000n, 0x7fffffffffffffffn]
      : un
        ? [0n, 0xffffffffn]
        : [-0x80000000n, 0x7fffffffn];
    if (r < min || r > max) this.raise('System.OverflowException');
    if (wide) {
      dv.setBigInt64(sa, BigInt.asIntN(64, r), true);
      this.tags[this.slotIndex(sa)] =
        ta === Tag.I8 || tb === Tag.I8 ? Tag.I8 : ta === Tag.Ref || tb === Tag.Ref ? Tag.Ref : Tag.Nat;
    } else dv.setInt32(sa, Number(BigInt.asIntN(32, r)), true);
  }

  /** The conversion operators. The top of the stack is replaced in place. */
  private convert(op: number): void {
    const dv = this.dv;
    const s = this.sp - 8;
    const idx = this.slotIndex(s);
    const t = this.tags[idx];
    const isFloat = t === Tag.R4 || t === Tag.R8;
    const f = isFloat ? dv.getFloat64(s, true) : 0;
    const lo = isFloat ? 0 : dv.getInt32(s, true);
    const set4 = (v: number): void => {
      dv.setInt32(s, v, true);
      this.tags[idx] = Tag.I4;
    };
    const setBig = (v: bigint, tag: number): void => {
      dv.setBigInt64(s, v, true);
      this.tags[idx] = tag;
    };
    /** The integer in the slot as a signed 64-bit bigint (32-bit values are sign-extended). */
    const signed = (): bigint => (t === Tag.I4 ? BigInt(lo) : dv.getBigInt64(s, true));
    const unsigned = (): bigint => (t === Tag.I4 ? BigInt(dv.getUint32(s, true)) : dv.getBigInt64(s, true));
    switch (op) {
      case Op.ConvI1:
        return set4(isFloat ? satRange(f, -128, 127) : (lo << 24) >> 24);
      case Op.ConvI2:
        return set4(isFloat ? satRange(f, -32768, 32767) : (lo << 16) >> 16);
      case Op.ConvU1:
        return set4(isFloat ? satRange(f, 0, 255) : lo & 0xff);
      case Op.ConvU2:
        return set4(isFloat ? satRange(f, 0, 65535) : lo & 0xffff);
      case Op.ConvI4:
        return set4(isFloat ? satI32(f) : lo);
      case Op.ConvU4:
        return set4(isFloat ? satU32(f) : lo);
      case Op.ConvI8:
        return setBig(isFloat ? satI64(f) : signed(), Tag.I8);
      case Op.ConvU8:
        return setBig(isFloat ? satU64(f) : unsigned(), Tag.I8);
      case Op.ConvI:
        return setBig(isFloat ? satI64(f) : signed(), Tag.Nat);
      case Op.ConvU:
        return setBig(isFloat ? satU64(f) : unsigned(), Tag.Nat);
      case Op.ConvR4:
        if (isFloat) dv.setFloat64(s, Math.fround(f), true);
        else if (t === Tag.I4) dv.setFloat64(s, Math.fround(lo), true);
        else dv.setFloat64(s, i64ToF32(dv.getBigInt64(s, true)), true);
        this.tags[idx] = Tag.R4;
        return;
      case Op.ConvR8:
        if (!isFloat) dv.setFloat64(s, t === Tag.I4 ? lo : Number(dv.getBigInt64(s, true)), true);
        this.tags[idx] = Tag.R8;
        return;
      default: // conv.r.un
        if (!isFloat) {
          dv.setFloat64(s, t === Tag.I4 ? dv.getUint32(s, true) : u64ToF64(dv.getBigInt64(s, true)), true);
        }
        this.tags[idx] = Tag.R8;
    }
  }

  private convertOvf(op: number): void {
    const dv = this.dv;
    const s = this.sp - 8;
    const idx = this.slotIndex(s);
    const t = this.tags[idx];
    const spec = OVF_TARGETS.get(op)!;
    let v: bigint;
    if (t === Tag.R4 || t === Tag.R8) {
      const f = Math.trunc(dv.getFloat64(s, true));
      if (f !== f || !Number.isFinite(f)) this.raise('System.OverflowException');
      v = BigInt(f);
    } else v = this.big(s, t, spec.unsignedSource);
    if (v < spec.min || v > spec.max) this.raise('System.OverflowException');
    if (spec.tag === Tag.I4) dv.setInt32(s, Number(BigInt.asIntN(32, v)), true);
    else dv.setBigInt64(s, BigInt.asIntN(64, v), true);
    this.tags[idx] = spec.tag;
  }

  /**
   * Compares the two values on top of the stack and pops them: -1, 0 or 1, or 2 when they are unordered (a NaN).
   * `unsigned` compares integers as unsigned.
   */
  private cmp(unsigned: boolean): number {
    const dv = this.dv;
    const sb = this.sp - 8;
    const sa = sb - 8;
    const ta = this.tags[this.slotIndex(sa)];
    const tb = this.tags[this.slotIndex(sb)];
    this.sp = sa;
    if (ta === Tag.I4 && tb === Tag.I4) {
      let a = dv.getInt32(sa, true);
      let b = dv.getInt32(sb, true);
      if (unsigned) {
        a >>>= 0;
        b >>>= 0;
      }
      return a < b ? -1 : a > b ? 1 : 0;
    }
    if (ta === Tag.R4 || ta === Tag.R8) {
      const a = dv.getFloat64(sa, true);
      const b = dv.getFloat64(sb, true);
      return a < b ? -1 : a > b ? 1 : a === b ? 0 : 2;
    }
    if (ta === Tag.I8 || tb === Tag.I8) {
      const a = this.big(sa, ta, unsigned);
      const b = this.big(sb, tb, unsigned);
      return a < b ? -1 : a > b ? 1 : 0;
    }
    const x = this.natVal(sa, ta);
    const y = this.natVal(sb, tb);
    if (typeof x === 'number' && typeof y === 'number' && (!unsigned || (x >= 0 && y >= 0))) {
      return x < y ? -1 : x > y ? 1 : 0;
    }
    const a = unsigned ? BigInt.asUintN(64, BigInt(x)) : BigInt(x);
    const b = unsigned ? BigInt.asUintN(64, BigInt(y)) : BigInt(y);
    return a < b ? -1 : a > b ? 1 : 0;
  }

  private compare(op: number): void {
    const r = this.cmp(op === Op.CgtUn || op === Op.CltUn);
    let v: boolean;
    switch (op) {
      case Op.Ceq:
        v = r === 0;
        break;
      case Op.Cgt:
        v = r === 1;
        break;
      case Op.CgtUn:
        v = r === 1 || r === 2;
        break;
      case Op.Clt:
        v = r === -1;
        break;
      default:
        v = r === -1 || r === 2;
    }
    this.push4(v ? 1 : 0);
  }

  private branchTaken(op: number): boolean {
    const r = this.cmp(op >= Op.BgeUn && op <= Op.BltUn);
    switch (op) {
      case Op.Beq:
        return r === 0;
      case Op.Bge:
        return r === 0 || r === 1;
      case Op.Bgt:
        return r === 1;
      case Op.Ble:
        return r === 0 || r === -1;
      case Op.Blt:
        return r === -1;
      case Op.BneUn:
        return r !== 0;
      case Op.BgeUn:
        return r !== -1;
      case Op.BgtUn:
        return r === 1 || r === 2;
      case Op.BleUn:
        return r !== 1;
      default:
        return r === -1 || r === 2;
    }
  }

  // ---- Objects ------------------------------------------------------------------------------------------------

  private nullableDef = 0;
  private nullableRow(): number {
    return (this.nullableDef ||= this.ts.corelib.findType('System', 'Nullable`1'));
  }

  private isNullable(t: LoadedType): boolean {
    return t.kind === 'struct' && t.asm === this.ts.corelib && t.row === this.nullableRow();
  }

  private box(t: LoadedType): void {
    if (!t.isValueType) return;
    if (this.isNullable(t)) {
      const has = t.instanceFields.find((f) => f.name === 'hasValue')!;
      const val = t.instanceFields.find((f) => f.name === 'value')!;
      const at = this.sp - slotsOf(t) * 8;
      if (this.dv.getUint8(at + has.offset) === 0) {
        this.sp = at;
        this.pushObj(0);
        return;
      }
      const inner = t.typeArgs[0];
      const obj = this.heap.allocBox(inner);
      this.heap.copyValue(obj + 8, at + val.offset, inner);
      this.sp = at;
      this.pushObj(obj);
      return;
    }
    const obj = this.heap.allocBox(t);
    this.popTo(obj + 8, kindOf(t), t);
    this.pushObj(obj);
  }

  private unbox(t: LoadedType, anyKind: boolean): void {
    if (anyKind && !t.isValueType) {
      this.cast(t, true);
      return;
    }
    const obj = this.mem.readRef(this.sp - 8);
    if (this.isNullable(t)) {
      this.sp -= 8;
      const tmp = this.sp;
      this.mem.fill(tmp, t.size);
      if (obj !== 0) {
        const inner = t.typeArgs[0];
        if (this.heap.typeOf(obj) !== inner) this.castFailed(this.heap.typeOf(obj), inner);
        this.dv.setUint8(tmp + t.instanceFields.find((f) => f.name === 'hasValue')!.offset, 1);
        this.heap.copyValue(tmp + t.instanceFields.find((f) => f.name === 'value')!.offset, obj + 8, inner);
      }
      this.pushStruct(tmp, t);
      return;
    }
    if (obj === 0) this.raise('System.NullReferenceException');
    const ot = this.heap.typeOf(obj);
    if (
      ot !== t &&
      !(ot.isValueType && kindOf(ot) === kindOf(t) && (ot.isEnum || t.isEnum) && ot.size === t.size)
    ) {
      this.castFailed(ot, t);
    }
    this.sp -= 8;
    if (anyKind) this.pushFrom(obj + 8, kindOf(t), t);
    else this.pushRef(obj + 8);
  }

  private castFailed(from: LoadedType, to: LoadedType): never {
    this.raise(
      'System.InvalidCastException',
      `Unable to cast object of type '${from.name}' to type '${to.name}'.`,
    );
  }

  private castCache = new Map<number, boolean>();

  private cast(t: LoadedType, throwing: boolean): void {
    const a = this.mem.readRef(this.sp - 8);
    if (a === 0) return;
    const ot = this.heap.typeOf(a);
    const key = t.id * 0x400000 + ot.id;
    let ok = this.castCache.get(key);
    if (ok === undefined) {
      ok = ot === t || this.ts.isAssignable(ot, t) || (this.isNullable(t) && ot === t.typeArgs[0]);
      this.castCache.set(key, ok);
    }
    if (ok) return;
    if (throwing) this.castFailed(ot, t);
    this.sp -= 8;
    this.pushObj(0);
  }

  private newobj(pc: number): void {
    const ctor = this.methodOperand(pc);
    if ('special' in ctor) return this.arrayMember(ctor);
    const t = ctor.owner;
    const n = this.paramSlots(ctor);
    const argBase = this.sp - n * 8;
    if (this.isDelegateType(t)) {
      const target = this.mem.readRef(argBase);
      const ptr = this.readNat(argBase + 8);
      const d = this.heap.allocObject(t);
      this.sp = argBase;
      this.heap.writeRef(d + this.delegateField('_target'), target);
      this.writeNat(d + this.delegateField('_methodPtr'), ptr);
      this.pushObj(d);
      return;
    }
    if (t === this.ts.string) {
      // `new string(...)` calls the static-like `String.Ctor` with the same parameters, (on a null `this` when it is not static).
      const params = ctor.signature.params.map((p) => p.name).join(',');
      const factory = t.methods.find(
        (m) => m.name === 'Ctor' && m.signature.params.map((p) => p.name).join(',') === params,
      );
      if (!factory) this.unsupported(`The string constructor ${ctor}`);
      if (!factory.isStatic) {
        this.moveSlots(argBase + 8, argBase, n);
        this.sp = argBase;
        this.pushObj(0);
        this.sp += n * 8;
      }
      this.dispatch(factory);
      return;
    }
    if (this.precise(t) && this.ensureInit(t)) return;
    if (t.kind === 'struct') {
      const ss = slotsOf(t);
      this.moveSlots(argBase + (ss + 1) * 8, argBase, n);
      this.mem.fill(argBase, ss * 8);
      const i = this.slotIndex(argBase);
      this.tags[i] = Tag.Struct;
      this.tagType[i] = t.tracked ? t.id + 1 : 0;
      for (let k = 1; k < ss; k++) this.tags[i + k] = Tag.Cont;
      this.sp = argBase + ss * 8;
      this.pushRef(argBase);
      this.sp += n * 8;
    } else {
      const obj = this.heap.allocObject(t);
      this.moveSlots(argBase + 16, argBase, n);
      this.sp = argBase;
      this.pushObj(obj);
      this.pushObj(obj);
      this.sp += n * 8;
    }
    this.dispatch(ctor);
  }

  // ---- Calls --------------------------------------------------------------------------------------------------

  private readonly slotCounts = new Map<number, number>();

  /** The slots of the parameters of a method, without `this`. */
  private paramSlots(m: MethodInfo): number {
    let n = this.slotCounts.get(m.id);
    if (n === undefined) {
      n = 0;
      for (const p of m.signature.params.slice(0, m.sig.requiredCount)) n += slotsOf(p);
      this.slotCounts.set(m.id, n);
    }
    return n;
  }
  private argSlotsOf(m: MethodInfo): number {
    return this.paramSlots(m) + (m.hasThis ? 1 : 0);
  }

  isDelegateType(t: LoadedType): boolean {
    return t.base !== null && t.base.name === 'System.MulticastDelegate';
  }

  private delegateOffsets = new Map<string, number>();
  delegateField(name: string): number {
    let o = this.delegateOffsets.get(name);
    if (o === undefined) {
      o = this.ts.core('System', 'Delegate').instanceFields.find((f) => f.name === name)!.offset;
      this.delegateOffsets.set(name, o);
    }
    return o;
  }

  /** The method that runs when `decl` is called virtually on an object of type `t`. */
  resolveVirtual(t: LoadedType, decl: MethodInfo): MethodInfo {
    if (decl.isStatic || (!decl.isVirtual && !decl.owner.isInterface)) return decl;
    let impl = this.ts.resolveVirtual(t, decl.def ?? decl) ?? this.arrayInterfaceMethod(t, decl);
    if (!impl) {
      this.raise('System.EntryPointNotFoundException', `${decl} has no implementation in ${t.name}.`);
    }
    if (decl.typeArgs.length > 0 && impl.typeArgs.length === 0)
      impl = this.ts.instantiateMethod(impl, decl.typeArgs);
    return impl;
  }

  /**
   * `T[]` implements `IList<T>` and the interfaces below it through the generic methods of `SZArrayHelper`, which the
   * runtime picks by name with `T` from the interface.
   */
  private arrayInterfaceMethod(t: LoadedType, decl: MethodInfo): MethodInfo | null {
    if (t.kind !== 'szarray' || !decl.owner.isInterface || decl.owner.typeArgs.length !== 1) return null;
    const helper = this.ts.core('System', 'SZArrayHelper');
    const m = helper.methods.find((x) => x.name === decl.name);
    return m ? this.ts.instantiateMethod(m, [decl.owner.typeArgs[0]]) : null;
  }

  private call(m: MethodInfo | ArrayMember, virt: boolean, pc: number): void {
    if ('special' in m) return this.arrayMember(m);
    const n = this.argSlotsOf(m);
    const base = this.sp - n * 8;
    let target = m;
    const ctok = this.mc.dec.constrained[pc];
    if (m.isStatic) {
      if (ctok !== 0 && m.owner.isInterface) {
        const ct = this.operand2(pc, () => this.ts.fromToken(this.mc.method.asm, ctok, this.mc.env));
        const impl = this.ts.resolveInterfaceMethod(ct, m.def ?? m);
        if (!impl)
          this.raise('System.EntryPointNotFoundException', `${m} has no implementation in ${ct.name}.`);
        target =
          m.typeArgs.length > 0 && impl.typeArgs.length === 0
            ? this.ts.instantiateMethod(impl, m.typeArgs)
            : impl;
      }
      if (this.precise(target.owner) && this.ensureInit(target.owner)) return;
    } else if (ctok !== 0) {
      const ct = this.operand2(pc, () => this.ts.fromToken(this.mc.method.asm, ctok, this.mc.env));
      if (ct.isReference) {
        // The receiver is a reference to a reference: load it, then call as usual.
        const r = this.mem.readRef(this.mem.readRef(base));
        this.mem.writeRefRaw(base, r);
        this.tags[this.slotIndex(base)] = Tag.Obj;
        if (r === 0) this.raise('System.NullReferenceException');
        target = this.resolveVirtual(this.heap.typeOf(r), m);
      } else {
        const impl = m.isVirtual || m.owner.isInterface ? this.ts.resolveVirtual(ct, m) : m;
        if (impl && impl.owner === ct) target = impl;
        else {
          // The value type does not implement the method itself: box it and call on the object.
          const refAddr = this.mem.readRef(base);
          const obj = this.heap.allocBox(ct);
          this.heap.copyValue(obj + 8, refAddr, ct);
          this.mem.writeRefRaw(base, obj);
          this.tags[this.slotIndex(base)] = Tag.Obj;
          target = this.resolveVirtual(ct, m);
        }
      }
    } else if (virt) {
      const obj = this.mem.readRef(base);
      if (isNull(obj)) this.raise('System.NullReferenceException');
      if (m.isVirtual || m.owner.isInterface) target = this.resolveVirtual(this.heap.typeOf(obj), m);
    }
    if (!target.isStatic && target.owner.kind === 'struct' && this.tags[this.slotIndex(base)] === Tag.Obj) {
      // A boxed value calls a method of its value type: the method wants a reference to the value.
      const obj = this.mem.readRef(base);
      if (isNull(obj)) this.raise('System.NullReferenceException');
      this.mem.writeRefRaw(base, obj + 8);
      this.tags[this.slotIndex(base)] = Tag.Ref;
    }
    this.dispatch(target);
  }

  private operand2<T>(pc: number, make: () => T): T {
    const res = this.mc.dec.res2;
    let r = res[pc] as T | undefined;
    if (r === undefined) r = res[pc] = make();
    return r;
  }

  private calli(): void {
    const ptr = this.readNat((this.sp -= 8));
    this.dispatch(this.methodOfPointer(ptr));
  }

  /** Calls a method whose arguments are the top slots of the stack. */
  dispatch(m: MethodInfo): void {
    if (m.isAbstract) this.raise('System.EntryPointNotFoundException', `${m} is abstract.`);
    if (this.isDelegateType(m.owner) && m.name === 'Invoke') return this.invokeDelegate(m);
    const nat = this.nativeOf(m);
    if (nat) return this.callNative(m, nat);
    if (m.rva === 0 && m.asm === this.app && this.importName(m) !== undefined)
      this.stop('P/Invoke is not supported', m);
    if (m.rva === 0)
      this.unsupported(
        `The native method ${m.owner.name}::${m.name} (${this.importName(m) ?? 'internal call'}; ${m.signature.params.map((p) => p.name).join(', ')})`,
      );
    // A JIT intrinsic whose body calls itself: running it would never end. The program's own recursion is not one.
    if (this.frame?.method === m && m.asm !== this.app && this.codeOf(m).dec.count <= 8)
      this.unsupported(`The JIT intrinsic ${m.owner.name}::${m.name}`);
    this.begin(m);
  }

  private readonly nativeCache = new Map<number, NativeFn | null>();
  /** The TypeScript implementation of a method: for one without IL, or an override of one with IL. */
  private nativeOf(m: MethodInfo): NativeFn | null {
    let fn = this.nativeCache.get(m.id);
    if (fn === undefined) {
      const e =
        NATIVES.get(nativeKey(m)) ??
        (m.asm === this.ts.corelib ? NATIVES.get(`*::${m.name}`) : undefined) ??
        (m.rva === 0 ? this.importKey(m) : undefined);
      fn =
        e && (m.rva === 0 || e.override || e.intrinsic || e.stop) && (e.applies?.(m) ?? true) ? e.fn : null;
      this.nativeCache.set(m.id, fn);
    }
    return fn;
  }

  private readonly imports = new Map<Assembly, Map<number, string>>();
  private importKey(m: MethodInfo): NativeEntry | undefined {
    const name = this.importName(m);
    return name === undefined ? undefined : NATIVES.get(`import:${name}`);
  }
  /** The name of the entry point of a P/Invoke in its native library: `SystemNative_Write`. */
  private importName(m: MethodInfo): string | undefined {
    if ((m.flags & 0x2000) === 0) return undefined;
    let map = this.imports.get(m.asm);
    if (!map) {
      map = new Map();
      const md = m.asm.md;
      for (let i = 1; i <= md.rows(Table.ImplMap); i++)
        map.set(
          tokenRow(md.token(Table.ImplMap, i, 'MemberForwarded')),
          md.string(Table.ImplMap, i, 'ImportName'),
        );
      this.imports.set(m.asm, map);
    }
    return map.get(m.row);
  }

  private callNative(m: MethodInfo, fn: NativeFn): void {
    const base = this.sp - this.argSlotsOf(m) * 8;
    this.sp = base;
    const r = fn(this, m, base);
    if (r === PUSHED) return;
    const rt = m.signature.returnType;
    if (rt.name === 'System.Void') return;
    switch (kindOf(rt)) {
      case K.I8:
        return this.pushI8(BigInt(r as bigint | number));
      case K.R4:
        return this.pushFloat(r as number, true);
      case K.R8:
        return this.pushFloat(r as number, false);
      case K.Nat:
        return this.pushNat(Number(r));
      case K.Obj:
        return this.pushObj(Number(r));
      case K.Ref:
        return this.pushRef(Number(r));
      case K.Struct: {
        // A struct of one 8-byte field without references (`RuntimeMethodHandleInternal`) comes back as its value.
        if (rt.size !== 8 || rt.hasRefs)
          this.unsupported(`A native method that returns a struct of ${rt.size} bytes (${m})`);
        const s = this.sp;
        this.mem.writeRefRaw(s, Number(r));
        const i = this.slotIndex(s);
        this.tags[i] = Tag.Struct;
        this.tagType[i] = 0;
        this.sp = s + 8;
        return;
      }
      default:
        return this.push4(Number(r));
    }
  }

  // ---- Delegates ----------------------------------------------------------------------------------------------

  /** The delegates that make up a delegate: itself, or the entries of its invocation list. */
  delegateEntries(d: number): number[] {
    const list = this.mem.readRef(d + this.delegateField('_helperObject'));
    if (list === 0 || this.heap.typeOf(list).name !== 'System.Delegate+Wrapper[]') return [d];
    const count = this.readNat(d + this.delegateField('_extraData'));
    const out: number[] = [];
    for (let i = 0; i < count; i++) out.push(this.mem.readRef(this.heap.elementAddress(list, i)));
    return out;
  }

  /** Calls the delegate that is the first argument, with the arguments after it. */
  private invokeDelegate(invoke: MethodInfo): void {
    const n = this.argSlotsOf(invoke);
    const base = this.sp - n * 8;
    const d = this.mem.readRef(base);
    if (isNull(d)) this.raise('System.NullReferenceException');
    const list = this.mem.readRef(d + this.delegateField('_helperObject'));
    if (list !== 0 && this.heap.typeOf(list).name === 'System.Delegate+Wrapper[]') {
      const mc = this.syntheticCode(invoke, n);
      const f = new Frame(mc, base);
      f.native = multicastStep;
      this.frame!.pc = this.pc;
      this.enter(f);
      return;
    }
    this.callDelegateEntry(d, n);
  }

  /** Runs one delegate (not a multicast) whose slot is at `sp - n * 8`, in place of the delegate itself. */
  callDelegateEntry(d: number, n: number): void {
    const base = this.sp - n * 8;
    const target = this.mem.readRef(d + this.delegateField('_target'));
    const m = this.methodOfPointer(this.readNat(d + this.delegateField('_methodPtr')));
    if (m.isStatic && target === 0) {
      this.moveSlots(base, base + 8, n - 1);
      this.sp -= 8;
    } else {
      this.mem.writeRefRaw(base, target);
      this.tags[this.slotIndex(base)] = Tag.Obj;
      if (!m.isStatic && m.owner.kind === 'struct') {
        this.mem.writeRefRaw(base, target + 8);
        this.tags[this.slotIndex(base)] = Tag.Ref;
      }
    }
    this.dispatch(m);
  }

  private readonly synthetic = new Map<number, MethodCode>();
  /** A method code with no IL, for a frame that TypeScript runs. */
  syntheticCode(m: MethodInfo, argSlots: number): MethodCode {
    let mc = this.synthetic.get(m.id);
    if (!mc) {
      const rt = m.signature.returnType;
      const isVoid = rt.name === 'System.Void';
      mc = {
        method: m,
        dec: EMPTY_DECODED,
        env: { typeArgs: [], methodArgs: [] },
        argTypes: [],
        argKinds: [],
        argOffsets: [],
        argSlots,
        singleArgs: [],
        localTypes: [],
        localKinds: [],
        localOffsets: [],
        localsSize: 0,
        localTags: new Uint8Array(0),
        pinnedLocals: [],
        localStructs: [],
        retKind: isVoid ? -1 : kindOf(rt),
        retType: isVoid ? null : rt,
        retSlots: isVoid ? 0 : slotsOf(rt),
      };
      this.synthetic.set(m.id, mc);
    }
    return mc;
  }

  // ---- Multidimensional arrays --------------------------------------------------------------------------------

  private arrayMember(a: ArrayMember): void {
    const t = a.type;
    const rank = t.rank;
    const elem = t.element!;
    const k = kindOf(elem);
    const dim = (arr: number, i: number): number => this.mem.readU32(arr + 16 + 4 * i);
    if (a.special === 'ctor') {
      const lengths: number[] = [];
      for (let i = 0; i < rank; i++) lengths.unshift(this.indexAt(this.sp - 8 * (i + 1)));
      this.sp -= rank * 8;
      this.pushObj(this.heap.allocMdArray(t, lengths));
      return;
    }
    const valueSlots = a.special === 'set' ? slotsOf(elem) : 0;
    const idxBase = this.sp - valueSlots * 8 - rank * 8;
    const arr = this.addressAt(idxBase - 8);
    let linear = 0;
    for (let i = 0; i < rank; i++) {
      const ix = this.indexAt(idxBase + 8 * i);
      if (ix < 0 || ix >= dim(arr, i)) this.raise('System.IndexOutOfRangeException');
      linear = linear * dim(arr, i) + ix;
    }
    const addr = this.heap.arrayData(arr) + linear * elem.size;
    if (a.special === 'set') {
      this.popTo(addr, k, elem);
      this.sp -= (rank + 1) * 8;
    } else {
      this.sp = idxBase - 8;
      if (a.special === 'get') this.pushFrom(addr, k, elem);
      else this.pushRef(addr);
    }
  }

  // ---- Tokens -------------------------------------------------------------------------------------------------

  private ldtoken(pc: number): void {
    const tok = this.args[pc] >>> 0;
    const asm = this.mc.method.asm;
    const handle = (typeName: string, value: number): void => {
      const t = this.ts.core('System', typeName);
      const s = this.sp;
      this.mem.writeRefRaw(s, value);
      const i = this.slotIndex(s);
      this.tags[i] = Tag.Struct;
      this.tagType[i] = t.tracked ? t.id + 1 : 0;
      this.sp = s + 8;
    };
    switch (tokenTable(tok)) {
      case Table.Field:
      case Table.MemberRef:
        if (tokenTable(tok) === Table.Field || this.isFieldRef(asm, tok)) {
          const f = this.operand(pc, () => this.ts.resolveField(asm, tok, this.mc.env));
          this.fieldsById.set(f.id, f);
          return handle('RuntimeFieldHandle', this.fieldStub(f));
        }
        break;
      case Table.MethodDef:
      case Table.MethodSpec:
        return handle('RuntimeMethodHandle', this.functionPointer(this.methodOnly(pc)));
      default:
        return handle('RuntimeTypeHandle', this.typeObject(this.typeOperand(pc)));
    }
    handle('RuntimeMethodHandle', this.functionPointer(this.methodOnly(pc)));
  }

  private isFieldRef(asm: Assembly, tok: number): boolean {
    return asm.md.blob(Table.MemberRef, tokenRow(tok), 'Signature')[0] === 0x06;
  }

  /**
   * The `m_ptr` of a `RuntimeFieldHandle`: a `RuntimeFieldInfoStub` object, as in the real runtime, which holds the
   * field pointer (`FIELDPTR_BASE` and the id of the field) that the internal calls of the libraries take.
   */
  private fieldStub(f: FieldInfo): number {
    let a = this.fieldStubs.get(f.id);
    if (a === undefined) {
      const t = this.ts.core('System', 'RuntimeFieldInfoStub');
      a = this.heap.allocObject(t);
      this.writeNat(
        a + t.instanceFields.find((x) => x.name === 'm_fieldHandle')!.offset,
        FIELDPTR_BASE + f.id,
      );
      this.fieldStubs.set(f.id, a);
    }
    return a;
  }

  /** The field pointer (the `Value` of a `RuntimeFieldHandleInternal`) of a field. */
  fieldPointer(f: FieldInfo): number {
    this.fieldsById.set(f.id, f);
    return FIELDPTR_BASE + f.id;
  }

  /** The field that a field pointer (the `Value` of a `RuntimeFieldHandleInternal`) stands for. */
  fieldOfHandle(h: number): FieldInfo {
    const f = this.fieldsById.get(h - FIELDPTR_BASE);
    if (!f) this.raise('System.AccessViolationException', `0x${h.toString(16)} is not a field handle.`);
    return f;
  }

  // ---- Exception regions --------------------------------------------------------------------------------------

  private leave(target: number): void {
    const f = this.frame!;
    const at = this.pc - 1;
    const regions = this.mc.dec.regions;
    const leaving = (r: Region): boolean =>
      r.tryStart <= at && at < r.tryEnd && !(r.tryStart <= target && target < r.tryEnd);
    // The catch handlers that this leaves are done with their exceptions.
    for (const r of regions)
      if ((r.kind === 'catch' || r.kind === 'filter') && r.handlerStart <= at && at < r.handlerEnd)
        if (!(r.handlerStart <= target && target < r.handlerEnd)) f.caught.delete(r.handlerStart);
    const handlers = regions.filter((r) => r.kind === 'finally' && leaving(r));
    this.sp = f.evalBase;
    if (handlers.length === 0) {
      this.pc = target;
      return;
    }
    const first = handlers.shift()!;
    f.pending.push({ target, handlers, unwind: null, block: first.handlerStart });
    this.pc = first.handlerStart;
  }

  private endfinally(): void {
    const f = this.frame!;
    const p = f.pending[f.pending.length - 1];
    if (!p) throw new ExecError('internal', 'endfinally outside of a finally block.');
    this.sp = f.evalBase;
    if (p.unwind) {
      f.pending.pop();
      this.unwind(p.unwind);
      return;
    }
    const next = p.handlers.shift();
    if (next) {
      p.block = next.handlerStart;
      this.pc = next.handlerStart;
    } else {
      f.pending.pop();
      this.pc = p.target;
    }
  }

  private setRegisters(f: Frame): void {
    this.frame = f;
    this.mc = f.mc;
    this.ops = f.mc.dec.op;
    this.args = f.mc.dec.arg;
  }

  /** `rethrow`: raises again the exception that the innermost handler around this instruction is handling. */
  private rethrow(): void {
    const f = this.frame!;
    const at = this.pc - 1;
    let inner: Region | null = null;
    for (const r of this.mc.dec.regions)
      if ((r.kind === 'catch' || r.kind === 'filter') && r.handlerStart <= at && at < r.handlerEnd)
        if (!inner || r.handlerStart > inner.handlerStart) inner = r;
    const exc = inner ? f.caught.get(inner.handlerStart) : undefined;
    if (exc === undefined) this.raise('System.InvalidOperationException');
    this.beginThrow(exc, true);
  }

  /**
   * Starts an exception, from the instruction that is running. The first pass looks for a handler, from the top frame
   * down, without changing anything; the second (`unwind`) runs the `finally` blocks up to the handler.
   */
  beginThrow(exc: number, rethrow = false): void {
    this.tap?.({ t: 'throw', exc, type: this.heap.typeOf(exc).name, rethrow });
    const pcs = this.frames.map((f, i) => f.pc - (this.frames[i + 1]?.retried ? 0 : 1));
    pcs[pcs.length - 1] = this.pc - 1;
    this.search({ exc, pcs, fi: this.frames.length - 1, ri: 0, hf: -1, hr: -1, next: 0 });
  }

  /** The first pass, from region `t.ri` of frame `t.fi`. A filter suspends it until its `endfilter`. */
  private search(t: Throw): void {
    while (t.fi >= this.stopDepth) {
      const f = this.frames[t.fi];
      // An exception that leaves a filter is dropped: the filter counts as false, and the first pass goes on.
      if (f.filterOf) {
        this.frames.length = t.fi + 1;
        return this.finishFilter(f.filterOf, false);
      }
      const regions = f.mc.dec.regions;
      const at = t.pcs[t.fi];
      for (; t.ri < regions.length; t.ri++) {
        const r = regions[t.ri];
        if (at < r.tryStart || at >= r.tryEnd) continue;
        if (r.kind === 'catch') {
          const ct = this.ts.fromToken(f.method.asm, r.catchToken, f.mc.env);
          const ot = this.heap.typeOf(t.exc);
          const match = ot === ct || this.ts.isAssignable(ot, ct);
          this.tap?.({
            t: 'search',
            method: f.method.toString(),
            region: 'catch',
            catchType: ct.name,
            result: match ? 'match' : 'no match',
          });
          if (match) {
            t.hf = t.fi;
            t.hr = t.ri;
            return this.unwind(t);
          }
        } else if (r.kind === 'filter') {
          this.tap?.({
            t: 'search',
            method: f.method.toString(),
            region: 'filter',
            catchType: '',
            result: 'filter',
          });
          return this.runFilter(f, r, t);
        } else {
          this.tap?.({
            t: 'search',
            method: f.method.toString(),
            region: r.kind,
            catchType: '',
            result: 'no match',
          });
        }
      }
      // An exception that leaves a static constructor is wrapped, and the type is unusable from then on.
      if (f.cctorOf) t.exc = this.failInit(f.cctorOf, t.exc);
      t.fi--;
      t.ri = 0;
    }
    // Nothing in this part of the stack handles it. As in the real runtime, the second pass still runs the `finally`
    // blocks, all the way out, and then the part above takes the exception (or the program ends).
    t.hf = -1;
    this.unwind(t);
  }

  /** Runs the filter code of region `r` in a new frame on top of the stack, with the exception on its stack. */
  private runFilter(f: Frame, r: Region, t: Throw): void {
    const top = this.frames[this.frames.length - 1];
    const base = Math.max(this.sp, top.evalBase);
    const ff = new Frame(f.mc, base);
    ff.argBase = f.argBase;
    ff.locals = f.locals;
    ff.evalBase = base;
    ff.filterOf = t;
    top.pc = this.pc;
    this.frames.push(ff);
    this.setRegisters(ff);
    this.sp = base;
    this.pushObj(t.exc);
    this.pc = r.filterStart;
  }

  private endfilter(): void {
    const ff = this.frame!;
    if (!ff.filterOf) throw new ExecError('internal', 'endfilter outside of a filter.');
    const result = this.dv.getInt32(this.sp - 8, true);
    this.finishFilter(ff.filterOf, result !== 0);
  }

  private finishFilter(t: Throw, accepted: boolean): void {
    const ff = this.frames.pop()!;
    this.sp = ff.base;
    this.resumeCaller();
    this.tap?.({ t: 'filter', method: ff.method.toString(), accepted });
    if (accepted) {
      t.hf = t.fi;
      t.hr = t.ri;
      this.unwind(t);
    } else {
      t.ri++;
      this.search(t);
    }
  }

  /**
   * The second pass: discards frames down to the one with the handler. The `finally` and `fault` blocks that cover
   * the throw point run first, one at a time: each one's `endfinally` comes back here.
   */
  private unwind(t: Throw): void {
    for (;;) {
      const top = this.frames.length - 1;
      const f = this.frames[top];
      const regions = f.mc.dec.regions;
      const at = t.pcs[top];
      const end = top === t.hf ? t.hr : regions.length;
      for (; t.next < end; t.next++) {
        const r = regions[t.next];
        if ((r.kind !== 'finally' && r.kind !== 'fault') || at < r.tryStart || at >= r.tryEnd) continue;
        t.next++;
        this.tap?.({ t: 'unwind', method: f.method.toString(), region: r.kind });
        f.pending.push({ target: -1, handlers: [], unwind: t, block: r.handlerStart });
        this.setRegisters(f);
        this.sp = f.evalBase;
        this.pc = r.handlerStart;
        return;
      }
      if (top === t.hf) break;
      this.tap?.({ t: 'discard', method: f.method.toString() });
      this.frames.pop();
      t.next = 0;
      if (this.frames.length === this.stopDepth) {
        if (this.hosted) throw new Thrown(t.exc);
        this.tap?.({ t: 'unhandled', type: this.heap.typeOf(t.exc).name });
        return this.terminate(`Unhandled exception. ${this.exceptionText(t.exc)}\n`);
      }
    }
    const f = this.frames[t.hf];
    const r = f.mc.dec.regions[t.hr];
    // The blocks of this frame that the exception leaves are abandoned.
    for (let i = f.pending.length - 1; i >= 0; i--) {
      const b = f.pending[i].block;
      if (r.tryStart <= b && b < r.tryEnd) f.pending.splice(i, 1);
    }
    f.caught.set(r.handlerStart, t.exc);
    this.tap?.({
      t: 'handler',
      method: f.method.toString(),
      region: r.kind === 'filter' ? 'filter' : 'catch',
    });
    this.setRegisters(f);
    this.sp = f.evalBase;
    this.pushObj(t.exc);
    this.pc = r.handlerStart;
  }

  /** The static constructor of `t` threw `exc`: the type is failed, and what leaves the constructor is this. */
  private failInit(t: LoadedType, exc: number): number {
    const ex = this.ts.core('System', 'TypeInitializationException');
    const ctor = ex.methods.find(
      (m) =>
        m.name === '.ctor' &&
        !m.isStatic &&
        m.signature.params.length === 2 &&
        m.signature.params[0].name === 'System.String',
    )!;
    const obj = this.heap.allocObject(ex);
    this.invoke(ctor, [obj, this.heap.newString(t.name), exc]);
    t.initState = 3;
    this.initFailures.set(t.id, obj);
    return obj;
  }

  /** What `Exception.ToString` says of an exception, without the stack trace the interpreter does not keep. */
  private exceptionText(exc: number): string {
    try {
      const toString = this.ts.core('System', 'Exception').methods.find((m) => m.name === 'ToString')!;
      const impl = this.resolveVirtual(this.heap.typeOf(exc), toString);
      return this.heap.readString(this.invoke(impl, [exc]) as number);
    } catch {
      return this.describe(exc).message;
    }
  }

  /** The program ends with this exit code (`Environment.Exit`): nothing more runs, not even `finally` blocks. */
  exit(code: number): void {
    this.frames.length = 0;
    this.status = 'exited';
    this.exitCode = code & 0xff;
  }

  /** The program ends abnormally, as when the real runtime aborts: the text goes to standard error, the code is 134. */
  private terminate(text: string): void {
    this.host.write(2, new TextEncoder().encode(text));
    this.exit(134);
    this.frame = null;
    this.sp = STACK_START;
  }
}

/** An array method that the runtime provides, which has no MethodDef. */
export interface ArrayMember {
  special: 'ctor' | 'get' | 'set' | 'address';
  type: LoadedType;
}

const EMPTY_DECODED: Decoded = {
  count: 0,
  op: new Uint16Array(0),
  arg: new Int32Array(0),
  constrained: new Int32Array(0),
  wide: [],
  res: [],
  res2: [],
  il: new Int32Array(0),
  regions: [],
};

/** Runs the entries of a multicast delegate one after the other; the frame holds the delegate and its arguments. */
function multicastStep(it: Interpreter, f: Frame): void {
  const n = f.mc.argSlots;
  const d = it.mem.readRef(f.base);
  const entries = it.delegateEntries(d);
  const i = f.state++;
  if (i >= entries.length) {
    // The result of the last entry is on top of the stack: return it.
    f.native = null;
    it.returnFromNative();
    return;
  }
  // Pass the arguments again: the delegate slot is replaced by the entry.
  const evalBase = f.evalBase;
  it.sp = evalBase;
  it.copySlots(evalBase, f.base, n);
  it.sp = evalBase + n * 8;
  it.mem.writeRefRaw(evalBase, entries[i]);
  it.setTag(evalBase, Tag.Obj);
  it.callDelegateEntry(entries[i], n);
}

const ARRAY_MEMBERS: Record<string, ArrayMember['special']> = {
  '.ctor': 'ctor',
  Get: 'get',
  Set: 'set',
  Address: 'address',
};

const nativeKey = (m: MethodInfo): string => `${m.owner.name.replace(/<.*$/s, '')}::${m.name}`;

const INDIRECT_KIND = [K.I1, K.U1, K.I2, K.U2, K.I4, K.I4, K.I8, K.Nat, K.R4, K.R8, K.Obj];
const STORE_KIND = [K.Obj, K.I1, K.I2, K.I4, K.I8, K.R4, K.R8];
const ELEM_LOAD_KIND = [K.I1, K.U1, K.I2, K.U2, K.I4, K.I4, K.I8, K.Nat, K.R4, K.R8, K.Obj];
const STELEM_KIND = [K.Nat, K.I1, K.I2, K.I4, K.I8, K.R4, K.R8];

interface OvfTarget {
  min: bigint;
  max: bigint;
  tag: number;
  unsignedSource: boolean;
}
const OVF_TARGETS = new Map<number, OvfTarget>();
{
  const i = (bits: number): [bigint, bigint] => [-(1n << BigInt(bits - 1)), (1n << BigInt(bits - 1)) - 1n];
  const u = (bits: number): [bigint, bigint] => [0n, (1n << BigInt(bits)) - 1n];
  const add = (op: number, [min, max]: [bigint, bigint], tag: number, un = false): void => {
    OVF_TARGETS.set(op, { min, max, tag, unsignedSource: un });
  };
  add(Op.ConvOvfI1, i(8), Tag.I4); add(Op.ConvOvfU1, u(8), Tag.I4); add(Op.ConvOvfI2, i(16), Tag.I4);
  add(Op.ConvOvfU2, u(16), Tag.I4); add(Op.ConvOvfI4, i(32), Tag.I4); add(Op.ConvOvfU4, u(32), Tag.I4);
  add(Op.ConvOvfI8, i(64), Tag.I8); add(Op.ConvOvfU8, u(64), Tag.I8); add(Op.ConvOvfI, i(64), Tag.Nat);
  add(Op.ConvOvfU, u(64), Tag.Nat);
  add(Op.ConvOvfI1Un, i(8), Tag.I4, true); add(Op.ConvOvfU1Un, u(8), Tag.I4, true);
  add(Op.ConvOvfI2Un, i(16), Tag.I4, true); add(Op.ConvOvfU2Un, u(16), Tag.I4, true);
  add(Op.ConvOvfI4Un, i(32), Tag.I4, true); add(Op.ConvOvfU4Un, u(32), Tag.I4, true);
  add(Op.ConvOvfI8Un, i(64), Tag.I8, true); add(Op.ConvOvfU8Un, u(64), Tag.I8, true);
  add(Op.ConvOvfIUn, i(64), Tag.Nat, true); add(Op.ConvOvfUUn, u(64), Tag.Nat, true);
} // prettier-ignore
