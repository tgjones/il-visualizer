import { K, kindOf, Op, OP_NAMES, type Interpreter, type MethodCode, type TapEvent } from '../exec/index.ts';
import type { FieldInfo, LoadedType, MethodInfo } from '../types/index.ts';
import { HEAP_START, STACK_START } from '../mem/index.ts';
import { Viewer, type FrameView, type StackView, type ValueView } from '../engine/view.ts';
import { textOf } from './texts.ts';
import { sameValue } from './values.ts';
import type { Effect, Place, ThrowEvent, Trace } from './types.ts';

/** The state of the run as the describer compares it before and after a step. */
interface Snap {
  frame: FrameView | null;
  depth: number;
  objects: number;
}

/** The instruction that is about to run. */
interface Ins {
  op: number;
  pc: number;
  il: number;
  arg: number;
  mc: MethodCode;
  /** Wide constants and switch targets. */
  wide: unknown;
}

type CheckKind = Extract<Effect, { t: 'check' }>['what'];

/** A struct on the stack is only bytes, unless it holds references; its declared type, where known, shows its fields. */
const declared = (onStack: ValueView, named: ValueView | undefined): ValueView =>
  onStack.type === 'struct' && onStack.fields === undefined && named ? named : onStack;

/** How many events of the taps one watch keeps: a call stepped over may throw and catch a great many. */
const MAX_TAPS = 500;

/** The name of the whole value inside a box. */
const BOXED = '$value';

const stk = (i: number): Place => ({ k: 'stack', i });
const imm: Place = { k: 'imm' };
const opSlot = (slot: string): Place => ({ k: 'op', slot });
const move = (from: Place, to: Place, val: ValueView, copy = true): Effect => ({
  t: 'move',
  from,
  to,
  val,
  copy,
});

const BINARY = new Map<number, string>([
  [Op.Add, '{a} + {b}'],
  [Op.Sub, '{a} - {b}'],
  [Op.Mul, '{a} * {b}'],
  [Op.Div, '{a} / {b}'],
  [Op.DivUn, '{a} / {b} (unsigned)'],
  [Op.Rem, '{a} % {b}'],
  [Op.RemUn, '{a} % {b} (unsigned)'],
  [Op.And, '{a} & {b}'],
  [Op.Or, '{a} | {b}'],
  [Op.Xor, '{a} ^ {b}'],
  [Op.Shl, '{a} << {b}'],
  [Op.Shr, '{a} >> {b}'],
  [Op.ShrUn, '{a} >>> {b}'],
  [Op.AddOvf, 'checked({a} + {b})'],
  [Op.AddOvfUn, 'checked({a} + {b}) (unsigned)'],
  [Op.SubOvf, 'checked({a} - {b})'],
  [Op.SubOvfUn, 'checked({a} - {b}) (unsigned)'],
  [Op.MulOvf, 'checked({a} * {b})'],
  [Op.MulOvfUn, 'checked({a} * {b}) (unsigned)'],
  [Op.Ceq, '{a} == {b}'],
  [Op.Cgt, '{a} > {b}'],
  [Op.CgtUn, '{a} > {b} (unsigned)'],
  [Op.Clt, '{a} < {b}'],
  [Op.CltUn, '{a} < {b} (unsigned)'],
]);

const BRANCH_COMPARE = new Map<number, string>([
  [Op.Beq, '{a} == {b}'],
  [Op.Bge, '{a} >= {b}'],
  [Op.Bgt, '{a} > {b}'],
  [Op.Ble, '{a} <= {b}'],
  [Op.Blt, '{a} < {b}'],
  [Op.BneUn, '{a} != {b}'],
  [Op.BgeUn, '{a} >= {b} (unsigned)'],
  [Op.BgtUn, '{a} > {b} (unsigned)'],
  [Op.BleUn, '{a} <= {b} (unsigned)'],
  [Op.BltUn, '{a} < {b} (unsigned)'],
]);

const UNARY = new Map<number, string>([
  [Op.Neg, '-{a}'],
  [Op.Not, '~{a}'],
  [Op.Ckfinite, 'ckfinite({a})'],
]);

const CONV_NAMES = new Map<number, string>(
  [...OP_NAMES].filter(([, n]) => n.startsWith('Conv')).map(([op, n]) => [op, n.slice(4)]),
);
const convTemplate = (op: number): string => {
  const n = (CONV_NAMES.get(op) ?? '').replace('Ovf', ' ovf ').replace('Un', ' un').trim();
  return `conv ${n.toLowerCase()}({a})`;
};

const LOAD_ELEM = new Set<number>([
  Op.LdelemI1, Op.LdelemU1, Op.LdelemI2, Op.LdelemU2, Op.LdelemI4, Op.LdelemU4, Op.LdelemI8, Op.LdelemI,
  Op.LdelemR4, Op.LdelemR8, Op.LdelemRef, Op.Ldelem,
]); // prettier-ignore
const STORE_ELEM = new Set<number>([
  Op.StelemI, Op.StelemI1, Op.StelemI2, Op.StelemI4, Op.StelemI8, Op.StelemR4, Op.StelemR8, Op.StelemRef,
  Op.Stelem,
]); // prettier-ignore
const LOAD_IND = new Set<number>([
  Op.LdindI1, Op.LdindU1, Op.LdindI2, Op.LdindU2, Op.LdindI4, Op.LdindU4, Op.LdindI8, Op.LdindI, Op.LdindR4,
  Op.LdindR8, Op.LdindRef, Op.Ldobj,
]); // prettier-ignore
const STORE_IND = new Set<number>([
  Op.StindRef, Op.StindI1, Op.StindI2, Op.StindI4, Op.StindI8, Op.StindR4, Op.StindR8, Op.StindI, Op.Stobj,
]); // prettier-ignore
const CONSTANTS = new Set<number>([Op.Ldnull, Op.Ldc4, Op.Ldc8, Op.Ldc_r4, Op.Ldc_r8, Op.Ldstr]);
const OPAQUE_PUSH = new Set<number>([Op.Ldtoken, Op.Ldftn, Op.Sizeof]);

/**
 * Says what a step did, in effects the stage can animate. It compares the view of the state before and after the
 * instruction and reads the rest (addresses, objects) from the interpreter. A few taps on the cold paths of the
 * interpreter report what a comparison cannot see: the passes of a throw, and a static constructor starting.
 */
export class Describer {
  readonly it: Interpreter;
  readonly viewer: Viewer;
  /** The static fields that places named, so that `readPlace` can find them again. */
  private readonly statics = new Map<string, FieldInfo>();

  constructor(it: Interpreter, viewer = new Viewer(it)) {
    this.it = it;
    this.viewer = viewer;
  }

  private snap(): Snap {
    return { frame: this.viewer.frame(), depth: this.it.frames.length, objects: this.it.heap.objectCount };
  }

  /**
   * Starts to watch a step (one step, or an instruction stepped over): takes the view before and sets the taps. `end`
   * says what the step did; `cancel` drops the watch (the step failed).
   */
  begin(): { end(): Trace; cancel(): void } {
    const it = this.it;
    const before = this.snap();
    const f = it.frame;
    const running = it.status === 'running' && f !== null && !f.native && it.pc < f.mc.dec.count;
    const ins: Ins | null = running
      ? {
          op: f.mc.dec.op[it.pc],
          pc: it.pc,
          il: f.mc.dec.il[it.pc],
          arg: f.mc.dec.arg[it.pc],
          mc: f.mc,
          wide: f.mc.dec.wide[it.pc],
        }
      : null;
    const taps: TapEvent[] = [];
    const steps = it.steps;
    it.tap = (e) => {
      if (taps.length < MAX_TAPS) taps.push(e);
    };
    return {
      end: () => {
        it.tap = null;
        return this.build(before, this.snap(), ins, taps, it.steps - steps);
      },
      cancel: () => {
        it.tap = null;
      },
    };
  }

  /** Runs `step` and describes what it did. The taps are set only for the time it runs. */
  trace(step: () => void): Trace {
    const watch = this.begin();
    try {
      step();
    } catch (e) {
      watch.cancel();
      throw e;
    }
    return watch.end();
  }

  // ---- Places -----------------------------------------------------------------------------------------------------

  /**
   * The names of the fields to go down through from a value of type `t`, to the one that `rel` bytes into it belongs to.
   * Without `access` it goes down only as far as an address inside a field needs. With one it goes on to the field
   * that has that type (or, for `'scalar'`, to a field that is no struct), since a struct and its first field share an
   * address.
   */
  private descend(t: LoadedType | null, rel: number, access?: LoadedType | 'scalar'): string[] | null {
    const path: string[] = [];
    for (let depth = 0; t && depth < 8 && kindOf(t) === K.Struct; depth++) {
      const done = access === undefined ? rel === 0 : access !== 'scalar' && rel === 0 && t === access;
      if (done) break;
      const f = t.instanceFields.find((x) => x.offset <= rel && rel < x.offset + Math.max(1, x.shape.size));
      if (!f) break;
      path.push(f.name);
      rel -= f.offset;
      t = f.shape;
    }
    // An address inside a value that no field names (an element of an inline array, a byte of an integer).
    return rel === 0 ? path : null;
  }

  /**
   * The place that an address stands for: a slot of a frame, a field or an element of an object, or raw memory.
   * `access` says what is read or written there, which settles where in a struct and its first field it is.
   */
  resolve(addr: number, access?: LoadedType | 'scalar'): Place {
    const it = this.it;
    if (addr >= STACK_START && addr < HEAP_START) return this.stackPlace(addr, access);
    const heap = it.heap;
    const obj = heap.objectContaining(addr);
    if (obj === 0) return { k: 'raw', addr };
    const tag = this.viewer.tagOf(obj);
    const t = heap.typeOf(obj);
    const withPath = (p: string[]): { path?: string[] } => (p.length ? { path: p } : {});
    if (t.kind === 'szarray' || t.kind === 'array') {
      const data = heap.arrayData(obj);
      if (addr < data) return { k: 'field', obj: tag, field: 'Length' };
      const size = Math.max(1, t.element!.size);
      const path = this.descend(t.element!, (addr - data) % size, access);
      if (!path) return { k: 'raw', addr };
      return { k: 'elem', obj: tag, index: Math.floor((addr - data) / size), ...withPath(path) };
    }
    if (t === heap.types.string) return { k: 'raw', addr };
    if (t.isValueType) {
      const path = this.descend(t, addr - (obj + 8), access);
      return path ? { k: 'field', obj: tag, field: BOXED, ...withPath(path) } : { k: 'raw', addr };
    }
    const rel = addr - obj;
    const f = t.instanceFields.find((x) => x.offset <= rel && rel < x.offset + Math.max(1, x.shape.size));
    if (!f) return { k: 'raw', addr };
    const path = this.descend(f.shape, rel - f.offset, access);
    return path ? { k: 'field', obj: tag, field: f.name, ...withPath(path) } : { k: 'raw', addr };
  }

  private stackPlace(addr: number, access?: LoadedType | 'scalar'): Place {
    const it = this.it;
    const frames = it.frames;
    const top = frames.length - 1;
    for (let d = top; d >= 0; d--) {
      const f = frames[d];
      const mc = f.mc;
      const at = d === top ? {} : { frame: d };
      const slot = (
        offsets: number[],
        types: LoadedType[],
        rel: number,
      ): { n: number; path: string[] | null } => {
        let n = 0;
        for (let i = 0; i < offsets.length; i++) if (offsets[i] <= rel) n = i;
        return { n, path: this.descend(types[n], rel - offsets[n], access) };
      };
      if (addr >= f.argBase && addr < f.argBase + mc.argSlots * 8) {
        const { n, path } = slot(mc.argOffsets, mc.argTypes, addr - f.argBase);
        return path ? { k: 'arg', n, ...(path.length ? { path } : {}), ...at } : { k: 'raw', addr };
      }
      if (addr >= f.locals && addr < f.locals + mc.localsSize) {
        const { n, path } = slot(mc.localOffsets, mc.localTypes, addr - f.locals);
        return path ? { k: 'local', n, ...(path.length ? { path } : {}), ...at } : { k: 'raw', addr };
      }
      const end = d === top ? it.sp : frames[d + 1].base;
      if (addr >= f.evalBase && addr < end) {
        const entries = this.viewer.stack(f.evalBase, addr + 1);
        return { k: 'stack', i: Math.max(0, entries.length - 1), ...at };
      }
    }
    return { k: 'raw', addr };
  }

  /** The value at a place of the running program now, or null when it cannot be read (an operand, a call box...). */
  readPlace(p: Place): ValueView | null {
    const it = this.it;
    const heap = it.heap;
    const walk = (v: ValueView | null | undefined, path?: string[]): ValueView | null => {
      for (const name of path ?? []) v = v?.fields?.find((f) => f.name === name)?.value;
      return v ?? null;
    };
    switch (p.k) {
      case 'stack':
      case 'arg':
      case 'local': {
        if (p.frame !== undefined) return null;
        const fv = this.viewer.frame();
        if (!fv) return null;
        const v = p.k === 'stack' ? fv.stack[p.i] : (p.k === 'arg' ? fv.args : fv.locals)[p.n]?.value;
        return walk(v, p.path);
      }
      case 'field': {
        if (p.obj < 1 || p.obj > heap.objectCount) return null;
        const obj = heap.objectAt(p.obj - 1);
        const t = heap.typeOf(obj);
        if (p.field === 'Length' && (t.kind === 'szarray' || t.kind === 'array'))
          return { type: 'int32', text: String(heap.arrayLength(obj)) };
        if (p.field === BOXED && t.isValueType) return walk(this.viewer.read(obj + 8, t), p.path);
        const f = t.instanceFields.find((x) => x.name === p.field);
        if (!f) return null;
        return walk(this.viewer.read(obj + f.offset, f.shape), p.path);
      }
      case 'elem': {
        if (p.obj < 1 || p.obj > heap.objectCount) return null;
        const obj = heap.objectAt(p.obj - 1);
        const t = heap.typeOf(obj);
        if (!t.element || p.index < 0 || p.index >= heap.arrayLength(obj)) return null;
        return walk(this.viewer.read(heap.elementAddress(obj, p.index), t.element), p.path);
      }
      case 'static': {
        const f = this.statics.get(`${p.type}::${p.field}`);
        return f ? this.viewer.read(heap.staticsOf(f.owner) + f.offset, f.shape) : null;
      }
      default:
        return null;
    }
  }

  private staticPlace(f: FieldInfo): Place {
    this.statics.set(`${f.owner.name}::${f.name}`, f);
    return { k: 'static', type: f.owner.name, field: f.name };
  }

  // ---- Building the trace -----------------------------------------------------------------------------------------

  private build(before: Snap, after: Snap, ins: Ins | null, taps: TapEvent[], steps: number): Trace {
    const b = before.frame;
    const allocated: number[] = [];
    for (let n = before.objects + 1; n <= after.objects; n++) allocated.push(n);
    const trace: Trace = {
      op: ins?.op ?? -1,
      name: ins ? (OP_NAMES.get(ins.op) ?? String(ins.op)) : 'native',
      method: b?.method ?? -1,
      pc: ins?.pc ?? b?.pc ?? 0,
      il: ins?.il ?? b?.il ?? 0,
      kind: 'native',
      phases: [],
      steps,
      text: ins
        ? textOf(ins.op)
        : {
            title: 'Run native code',
            explanation: 'The runtime does this step itself, in code that is not IL.',
            pseudo: '',
          },
      stack: null,
      allocated: steps === 1 ? allocated : [],
    };
    if (!ins || !b) return trace;
    const x = new Step(this, before, after, ins, steps, taps);
    x.fill(trace);
    return trace;
  }
}

/** The description of one step; the families of instructions are its methods. */
class Step {
  private readonly d: Describer;
  private readonly b: FrameView;
  private readonly a: FrameView | null;
  private readonly bs: StackView[];
  private readonly as: StackView[];
  private readonly ins: Ins;
  private readonly op: number;
  private readonly L: number;
  private readonly steps: number;
  private readonly taps: TapEvent[];
  private readonly operand: unknown;
  private readonly into: boolean;
  private readonly allocated: number[] = [];

  constructor(d: Describer, before: Snap, after: Snap, ins: Ins, steps: number, taps: TapEvent[]) {
    this.d = d;
    this.b = before.frame!;
    this.a = after.frame;
    this.bs = this.b.stack;
    this.as = after.frame?.stack ?? [];
    this.ins = ins;
    this.op = ins.op;
    this.L = this.bs.length;
    this.steps = steps;
    this.taps = taps;
    this.operand = ins.mc.dec.res[ins.pc];
    this.into = after.depth > before.depth;
    if (steps === 1) for (let n = before.objects + 1; n <= after.objects; n++) this.allocated.push(n);
    this.before = before;
    this.after = after;
  }
  private readonly before: Snap;
  private readonly after: Snap;

  private get unwound(): boolean {
    return this.after.depth < this.before.depth;
  }

  fill(t: Trace): void {
    const phases: Effect[][] = [];
    const events = this.taps.filter((e): e is ThrowEvent => e.t !== 'cctor');
    const cctor = this.taps.find((e) => e.t === 'cctor');
    const alloc = this.allocated.map((obj): Effect => ({ t: 'alloc', obj }));
    if (events.length > 0 && (this.steps === 1 || this.unwound)) {
      t.kind = 'throw';
      const checks = this.failedChecks(events);
      if (alloc.length) phases.push(alloc);
      if (checks.length) phases.push(checks);
      const first = events.find((e) => e.t === 'throw');
      phases.push([
        {
          t: 'throw',
          exc: first ? this.d.viewer.tagOf(first.exc) : -1,
          type: first ? first.type : '',
          events,
        },
      ]);
      t.phases = phases;
      return;
    }
    if (cctor && cctor.t === 'cctor') {
      t.kind = 'cctor';
      phases.push([
        { t: 'formula', template: `the first use of ${cctor.type} runs its static constructor` },
        { t: 'enter', method: this.a?.name ?? cctor.type },
      ]);
      t.phases = phases;
      return;
    }
    if (this.steps > 1 && !this.isCall()) {
      // Only a call is described as a whole when it runs many steps.
      t.kind = 'over';
    }
    const body = this.body(t);
    if (alloc.length) phases.push(alloc);
    phases.push(...body);
    t.phases = phases;
    if (t.kind === 'native') t.kind = this.into ? 'enter' : this.steps > 1 ? 'over' : 'step';
  }

  private isCall(): boolean {
    return this.op === Op.Call || this.op === Op.Callvirt || this.op === Op.Newobj || this.op === Op.Calli;
  }

  // ---- Helpers ----------------------------------------------------------------------------------------------------

  /** The stack accounting: `pops` values removed, `pushes` added; made to agree with the two views. */
  private account(t: Trace, pops: number, pushes: number): void {
    const want = this.L - pops + pushes;
    if (want !== this.as.length || pops > this.L) {
      // The instruction took another shape than expected (a struct, an unusual call): trust the views.
      pushes = Math.max(0, Math.min(pushes, this.as.length));
      pops = Math.max(0, Math.min(this.L, this.L + pushes - this.as.length));
    }
    t.stack = { pops, pushes };
    this.pops = pops;
    this.pushes = pushes;
  }
  private pops = 0;
  private pushes = 0;

  /** The unnamed computation: the operands go into a formula and the result comes out. */
  private compute(template: string, inputs: number, kinds = 'ab'): Effect[][] {
    const base = this.L - this.pops;
    const phase1: Effect[] = [];
    for (let i = 0; i < inputs; i++)
      phase1.push(move(stk(base + i), opSlot(kinds[i] ?? 'x'), this.bs[base + i], false));
    const out: Effect[] = [{ t: 'formula', template }];
    const res: Effect[] = [];
    for (let i = 0; i < this.pushes; i++)
      res.push(move(opSlot('r'), stk(base + i), this.as[base + i], false));
    return [phase1, out, res].filter((p) => p.length > 0);
  }

  /** The type operand of the instruction. */
  private typeOperand(): LoadedType | 'scalar' {
    const t = this.operand as LoadedType | undefined;
    return t && typeof t === 'object' && 'instanceFields' in t ? t : 'scalar';
  }

  /** What `ldind`, `stind`, `ldobj` and `stobj` read or write: a struct for the last two, otherwise a scalar. */
  private accessType(): LoadedType | 'scalar' {
    return this.op === Op.Ldobj || this.op === Op.Stobj ? this.typeOperand() : 'scalar';
  }

  /** The place that a reference on the stack at index `i` (of the before view) points to, `extra` bytes in. */
  private target(i: number, extra = 0, access?: LoadedType | 'scalar'): Place {
    const v = this.bs[i];
    if (v?.addr !== undefined && v.addr >= 0x1000) return this.d.resolve(v.addr + extra, access);
    return { k: 'raw', addr: 0 };
  }

  /** What the checks of the instruction say when it threw: the one that failed. */
  private failedChecks(events: ThrowEvent[]): Effect[] {
    const first = events.find((e) => e.t === 'throw');
    const type = first && first.t === 'throw' ? first.type : '';
    const op = this.op;
    const what: CheckKind | null = /DivideByZero/.test(type)
      ? 'divide'
      : /Overflow/.test(type)
        ? 'overflow'
        : /IndexOutOfRange/.test(type)
          ? 'bounds'
          : /NullReference/.test(type)
            ? 'null'
            : /InvalidCast|ArrayTypeMismatch/.test(type)
              ? 'type'
              : /Arithmetic/.test(type) && op === Op.Ckfinite
                ? 'finite'
                : null;
    if (!what || op === Op.Throw || op === Op.Rethrow) return [];
    return [{ t: 'check', what, ok: false, detail: type }];
  }

  private check(what: CheckKind, detail: string): Effect {
    return { t: 'check', what, ok: true, detail };
  }

  private body(t: Trace): Effect[][] {
    const op = this.op;
    const L = this.L;
    const ins = this.ins;
    const calls = this.isCall();
    if (calls) return this.call(t);
    if (op === Op.Ret) return this.ret(t);
    if (this.into || this.unwound) {
      t.stack = null;
      return [];
    }
    t.kind = 'step';
    const same = (pops: number, pushes: number): void => this.account(t, pops, pushes);

    if (CONSTANTS.has(op)) {
      same(0, 1);
      return [[move(imm, stk(L), this.as[L], true)]];
    }
    if (OPAQUE_PUSH.has(op)) {
      same(0, 1);
      return this.compute(textOfOpaque(op), 0);
    }
    switch (op) {
      case Op.Nop:
      case Op.Break:
        same(0, 0);
        return [];
      case Op.Dup:
        same(0, 1);
        return [[move(stk(L - 1), stk(L), this.bs[L - 1], true)]];
      case Op.Pop:
        same(1, 0);
        return [[move(stk(L - 1), opSlot('discard'), this.bs[L - 1], false)]];
      case Op.Ldarg:
        same(0, 1);
        return [
          [move({ k: 'arg', n: ins.arg }, stk(L), declared(this.as[L], this.b.args[ins.arg]?.value), true)],
        ];
      case Op.Ldloc:
        same(0, 1);
        return [
          [
            move(
              { k: 'local', n: ins.arg },
              stk(L),
              declared(this.as[L], this.b.locals[ins.arg]?.value),
              true,
            ),
          ],
        ];
      case Op.Starg:
        same(1, 0);
        return [
          [
            move(
              stk(L - 1),
              { k: 'arg', n: ins.arg },
              declared(this.bs[L - 1], this.a?.args[ins.arg]?.value),
              false,
            ),
          ],
        ];
      case Op.Stloc:
        same(1, 0);
        return [
          [
            move(
              stk(L - 1),
              { k: 'local', n: ins.arg },
              declared(this.bs[L - 1], this.a?.locals[ins.arg]?.value),
              false,
            ),
          ],
        ];
      case Op.Ldarga:
      case Op.Ldloca:
        same(0, 1);
        return [[{ t: 'ref', from: stk(L), to: { k: op === Op.Ldarga ? 'arg' : 'local', n: ins.arg } }]];
      case Op.Ldvirtftn:
        same(1, 1);
        return this.compute('virtual lookup({a})', 1, 'a');
      case Op.Newarr:
        return this.newarr(t);
      case Op.Ldlen:
        return this.ldlen(t);
      case Op.Box:
        return this.box(t);
      case Op.Unbox:
      case Op.UnboxAny:
        return this.unbox(t);
      case Op.Castclass:
      case Op.Isinst:
        return this.cast(t);
      case Op.Ldfld:
      case Op.Ldflda:
        return this.ldfld(t);
      case Op.Stfld:
        return this.stfld(t);
      case Op.Ldsfld:
      case Op.Ldsflda:
      case Op.Stsfld:
        return this.staticField(t);
      case Op.Initobj: {
        same(1, 0);
        return [[{ t: 'zero', at: this.target(L - 1, 0, this.typeOperand()) }]];
      }
      case Op.Cpobj: {
        same(2, 0);
        return [
          [
            move(
              this.target(L - 1, 0, this.typeOperand()),
              this.target(L - 2, 0, this.typeOperand()),
              this.bs[L - 1],
              true,
            ),
          ],
        ];
      }
      case Op.Cpblk: {
        same(3, 0);
        return [
          [
            {
              t: 'copy',
              from: this.target(L - 2),
              to: this.target(L - 3),
              size: Number(this.bs[L - 1].text) || 0,
            },
          ],
        ];
      }
      case Op.Initblk: {
        same(3, 0);
        return [[{ t: 'zero', at: this.target(L - 3, 0, 'scalar') }]];
      }
      case Op.Localloc: {
        same(1, 1);
        const at: Place = { k: 'raw', addr: this.as[L - 1]?.addr ?? 0 };
        return [
          [move(stk(L - 1), opSlot('size'), this.bs[L - 1], false)],
          [{ t: 'zero', at }],
          [{ t: 'produce', val: this.as[L - 1], at: stk(L - 1) }],
        ];
      }
      case Op.Switch:
        return this.switchOp(t);
      case Op.Br:
        same(0, 0);
        return [[this.jump()]];
      case Op.Brfalse:
      case Op.Brtrue:
        same(1, 0);
        return [
          [move(stk(L - 1), opSlot('a'), this.bs[L - 1], false)],
          [{ t: 'formula', template: op === Op.Brtrue ? '{a} != 0' : '{a} == 0' }],
          [this.jump()],
        ];
      case Op.Leave:
        same(this.L, 0);
        return [[this.jump()]];
      case Op.Endfinally:
      case Op.Endfilter:
        same(op === Op.Endfilter ? 1 : this.L, 0);
        return [[{ t: 'branch', taken: true, to: this.a?.il ?? -1 }]];
      case Op.Calli:
        return this.call(t);
      default:
    }
    if (BRANCH_COMPARE.has(op)) {
      same(2, 0);
      return [
        [
          move(stk(L - 2), opSlot('a'), this.bs[L - 2], false),
          move(stk(L - 1), opSlot('b'), this.bs[L - 1], false),
        ],
        [{ t: 'formula', template: BRANCH_COMPARE.get(op)! }],
        [this.jump()],
      ];
    }
    if (BINARY.has(op)) {
      same(2, 1);
      const checks = this.arithmeticChecks();
      const out = this.compute(BINARY.get(op)!, 2);
      if (checks.length) out.splice(1, 0, checks);
      return out;
    }
    if (UNARY.has(op)) {
      same(1, 1);
      const out = this.compute(UNARY.get(op)!, 1, 'a');
      if (op === Op.Ckfinite) out.splice(1, 0, [this.check('finite', `${this.bs[L - 1].text} is finite`)]);
      return out;
    }
    if (CONV_NAMES.has(op)) {
      same(1, 1);
      const out = this.compute(convTemplate(op), 1, 'a');
      if (/Ovf/.test(OP_NAMES.get(op) ?? ''))
        out.splice(1, 0, [this.check('overflow', `${this.bs[L - 1].text} fits`)]);
      return out;
    }
    if (LOAD_IND.has(op)) {
      same(1, 1);
      const p = this.target(L - 1, 0, this.accessType());
      return [[{ t: 'ref', from: stk(L - 1), to: p }], [move(p, stk(L - 1), this.as[L - 1], true)]];
    }
    if (STORE_IND.has(op)) {
      same(2, 0);
      const p = this.target(L - 2, 0, this.accessType());
      return [[{ t: 'ref', from: stk(L - 2), to: p }], [move(stk(L - 1), p, this.bs[L - 1], false)]];
    }
    if (LOAD_ELEM.has(op) || STORE_ELEM.has(op) || op === Op.Ldelema) return this.element(t);
    // Anything else: the operands go in and the results come out.
    const pushes = Math.max(0, this.as.length - (L - Math.min(L, 1)));
    same(Math.min(L, 1), pushes);
    return this.compute(t.name, this.pops, 'abcdefgh');
  }

  /** The checks of arithmetic that can fail. */
  private arithmeticChecks(): Effect[] {
    const op = this.op;
    const L = this.L;
    if (op === Op.Div || op === Op.DivUn || op === Op.Rem || op === Op.RemUn)
      return [this.check('divide', `divisor ${this.bs[L - 1].text} is not zero`)];
    if (/Ovf/.test(OP_NAMES.get(op) ?? '')) return [this.check('overflow', 'the result fits')];
    return [];
  }

  /** The jump of a branch: whether it was taken, and where control is now (a `finally` may come before the target). */
  private jump(): Effect {
    const dec = this.ins.mc.dec;
    const always = this.op === Op.Br || this.op === Op.Leave;
    const moved = this.a !== null && (this.a.method !== this.b.method || this.a.pc !== this.ins.pc + 1);
    const taken = always || moved;
    const to = this.a ? this.a.il : -1;
    const target = dec.il[dec.arg[this.ins.pc]];
    const final = this.op === Op.Leave && target !== to ? target : undefined;
    return {
      t: 'branch',
      taken,
      to: taken ? to : (dec.il[this.ins.pc + 1] ?? to),
      ...(final !== undefined ? { final } : {}),
    };
  }

  private switchOp(t: Trace): Effect[][] {
    this.account(t, 1, 0);
    const targets = this.ins.wide as Int32Array;
    const idx = this.bs[this.L - 1];
    return [
      [move(stk(this.L - 1), opSlot('a'), idx, false)],
      [{ t: 'formula', template: `switch {a}: ${targets.length} targets` }],
      [this.jump()],
    ];
  }

  // ---- Fields, elements and objects ---------------------------------------------------------------------------

  private fieldOf(): FieldInfo | null {
    const f = this.operand as FieldInfo | undefined;
    return f && typeof f === 'object' && 'owner' in f && 'offset' in f ? f : null;
  }

  private ldfld(t: Trace): Effect[][] {
    const L = this.L;
    const f = this.fieldOf();
    this.account(t, 1, 1);
    const entry = this.bs[L - 1];
    const effects: Effect[][] = [];
    let place: Place;
    if (entry.stackType === 'struct') {
      place = { k: 'stack', i: L - 1, path: f ? [f.name] : [] };
    } else {
      place = f ? this.target(L - 1, f.offset, f.shape) : { k: 'raw', addr: 0 };
      if (entry.stackType === 'O') effects.push([this.check('null', 'the object is not null')]);
    }
    if (this.op === Op.Ldflda) return [...effects, [{ t: 'ref', from: stk(L - 1), to: place }]];
    effects.push([move(place, stk(L - 1), this.as[L - 1], true)]);
    return effects;
  }

  private stfld(t: Trace): Effect[][] {
    const L = this.L;
    const f = this.fieldOf();
    this.account(t, 2, 0);
    const holder = this.bs[L - 2];
    const place = f ? this.target(L - 2, f.offset, f.shape) : ({ k: 'raw', addr: 0 } as Place);
    const effects: Effect[][] = [];
    if (holder.stackType === 'O') effects.push([this.check('null', 'the object is not null')]);
    effects.push([move(stk(L - 1), place, this.bs[L - 1], false)]);
    return effects;
  }

  private staticField(t: Trace): Effect[][] {
    const L = this.L;
    const f = this.fieldOf();
    if (!f) {
      this.account(t, 0, 1);
      return [];
    }
    const place = this.d['staticPlace'](f);
    if (this.op === Op.Stsfld) {
      this.account(t, 1, 0);
      return [[move(stk(L - 1), place, this.bs[L - 1], false)]];
    }
    this.account(t, 0, 1);
    if (this.op === Op.Ldsflda) return [[{ t: 'ref', from: stk(L), to: place }]];
    return [[move(place, stk(L), this.as[L], true)]];
  }

  private element(t: Trace): Effect[][] {
    const op = this.op;
    const L = this.L;
    const store = STORE_ELEM.has(op);
    const arrAt = store ? L - 3 : L - 2;
    const idxAt = arrAt + 1;
    this.account(t, store ? 3 : 2, store ? 0 : 1);
    const arr = this.bs[arrAt];
    const idx = Number(this.bs[idxAt].text);
    const length = arr.tag ? this.d.readPlace({ k: 'field', obj: arr.tag, field: 'Length' }) : null;
    const place: Place = { k: 'elem', obj: arr.tag ?? 0, index: Number.isInteger(idx) ? idx : 0 };
    const effects: Effect[][] = [
      [this.check('null', 'the array is not null')],
      [this.check('bounds', `index ${this.bs[idxAt].text} < length ${length?.text ?? '?'}`)],
    ];
    if (op === Op.Ldelema) effects.push([{ t: 'ref', from: stk(arrAt), to: place }]);
    else if (store) {
      if (op === Op.StelemRef) effects.push([this.check('type', "the value fits the array's element type")]);
      effects.push([move(stk(L - 1), place, this.bs[L - 1], false)]);
    } else effects.push([move(place, stk(arrAt), this.as[arrAt], true)]);
    return effects;
  }

  private ldlen(t: Trace): Effect[][] {
    const L = this.L;
    this.account(t, 1, 1);
    const arr = this.bs[L - 1];
    return [
      [this.check('null', 'the array is not null')],
      [move({ k: 'field', obj: arr.tag ?? 0, field: 'Length' }, stk(L - 1), this.as[L - 1], true)],
    ];
  }

  private newarr(t: Trace): Effect[][] {
    const L = this.L;
    this.account(t, 1, 1);
    return [
      [move(stk(L - 1), opSlot('length'), this.bs[L - 1], false)],
      [{ t: 'formula', template: 'new array of {length} elements' }],
      [{ t: 'produce', val: this.as[L - 1], at: stk(L - 1) }],
    ];
  }

  private box(t: Trace): Effect[][] {
    const L = this.L;
    this.account(t, 1, 1);
    const ty = this.operand as LoadedType | undefined;
    if (ty && !ty.isValueType) return [];
    const after = this.as[L - 1];
    if (!after || after.addr === undefined || (ty && ty.name.startsWith('System.Nullable')))
      return [[{ t: 'produce', val: after, at: stk(L - 1) }]];
    const inside = this.d.resolve(after.addr + 8, ty ?? 'scalar');
    return [
      [move(stk(L - 1), inside, this.bs[L - 1], false)],
      [{ t: 'produce', val: after, at: stk(L - 1) }],
    ];
  }

  private unbox(t: Trace): Effect[][] {
    const L = this.L;
    const ty = this.operand as LoadedType | undefined;
    if (this.op === Op.UnboxAny && ty && !ty.isValueType) return this.cast(t);
    this.account(t, 1, 1);
    const entry = this.bs[L - 1];
    if (ty && ty.name.startsWith('System.Nullable'))
      return [
        [this.check('type', `${entry.str ?? entry.text} holds the expected type`)],
        [{ t: 'produce', val: this.as[L - 1], at: stk(L - 1) }],
      ];
    const effects: Effect[][] = [
      [this.check('null', 'the object is not null')],
      [this.check('type', `${entry.str ?? entry.text} holds the expected type`)],
    ];
    if (entry.addr !== undefined) {
      const inside = this.d.resolve(entry.addr + 8, ty ?? 'scalar');
      if (this.op === Op.Unbox) effects.push([{ t: 'ref', from: stk(L - 1), to: inside }]);
      else effects.push([move(inside, stk(L - 1), this.as[L - 1], true)]);
    }
    return effects;
  }

  private cast(t: Trace): Effect[][] {
    const L = this.L;
    this.account(t, 1, 1);
    const entry = this.bs[L - 1];
    const target = this.operand as LoadedType | undefined;
    if (!entry || entry.addr === undefined || !target)
      return [[this.check('type', 'null passes every cast')]];
    const chain: string[] = [];
    for (let c: LoadedType | null = this.d.it.heap.typeOf(entry.addr); c && chain.length < 12; c = c.base)
      chain.push(c.name);
    const ok = this.as[L - 1]?.text !== 'null';
    const check: Effect = {
      t: 'check',
      what: 'type',
      ok,
      detail: `${chain.join(' ⊂ ')} ${ok ? 'is' : 'is not'} ${target.name}`,
    };
    // A failed `isinst` leaves null where the reference was.
    return [
      [check],
      ...(ok ? [] : [[{ t: 'produce', val: this.as[L - 1], at: stk(L - 1) } satisfies Effect]]),
    ];
  }

  // ---- Calls ------------------------------------------------------------------------------------------------------

  private call(t: Trace): Effect[][] {
    const L = this.L;
    const op = this.op;
    const m = this.operand as MethodInfo | { special: string } | undefined;
    const info = m && 'signature' in m ? m : null;
    let args = info ? info.signature.params.length + (info.hasThis && op !== Op.Newobj ? 1 : 0) : 0;
    if (op === Op.Newobj && info) args = info.signature.params.length;
    const returns = op === Op.Newobj ? true : info ? info.signature.returnType.name !== 'System.Void' : true;
    const callee = this.a?.name ?? '';
    if (this.into) {
      t.kind = 'enter';
      t.stack = null;
      args = Math.min(args, L);
      const a = this.a!;
      const base = L - args;
      const effects: Effect[] = [];
      const shift = op === Op.Newobj && info && !info.isStatic && a.args.length > args ? 1 : 0;
      if (op === Op.Newobj && shift) {
        effects.push(move(opSlot('new'), { k: 'arg', n: 0 }, a.args[0].value, true));
      }
      const adjusted: Effect[] = [];
      for (let i = 0; i < args && i + shift < a.args.length; i++) {
        const to: Place = { k: 'arg', n: i + shift };
        const val = this.bs[base + i];
        const got = a.args[i + shift].value;
        if (sameValue(val, got)) effects.push(move(stk(base + i), to, val, false));
        else {
          // The call changed the value on the way (a value type that is boxed to call an interface method).
          effects.push(move(stk(base + i), opSlot('adjust'), val, false));
          adjusted.push({ t: 'produce', val: got, at: to });
        }
      }
      return [effects, ...(adjusted.length ? [adjusted] : []), [{ t: 'enter', method: callee }]];
    }
    // Run to its end in one go (a step over, a native): the arguments go into the call box and the result comes back.
    t.kind = this.steps > 1 ? 'over' : 'step';
    let pushes = returns ? 1 : 0;
    let pops = Math.min(args, L);
    if (L - pops + pushes !== this.as.length) {
      pushes = Math.max(0, Math.min(1, this.as.length));
      pops = Math.max(0, Math.min(L, L + pushes - this.as.length));
    }
    this.account(t, pops, pushes);
    const base = L - this.pops;
    const phase1: Effect[] = [];
    for (let i = 0; i < this.pops; i++)
      phase1.push(move(stk(base + i), { k: 'call' }, this.bs[base + i], false));
    const label = info ? `${info.owner.name.split('.').pop()}.${info.name}` : 'call';
    const out: Effect[][] = [
      phase1,
      [
        {
          t: 'formula',
          template: `${label}(${this.bs
            .slice(base, L)
            .map((_, i) => `{${String.fromCharCode(97 + i)}}`)
            .join(', ')})`,
        },
      ],
    ];
    if (this.pushes > 0) out.push([move({ k: 'call' }, stk(base), this.as[base], false)]);
    return out;
  }

  private ret(t: Trace): Effect[][] {
    const L = this.L;
    t.kind = 'leave';
    t.stack = null;
    const a = this.a;
    const name = a?.name ?? 'the end of the program';
    const returns = this.d.it.frames.length === this.before.depth - 1 && L > 0 && a && this.as.length > 0;
    const effects: Effect[][] = [];
    const m = this.ins.mc.retSlots > 0;
    if (m && returns && a) effects.push([move(stk(L - 1), stk(this.as.length - 1), this.bs[L - 1], false)]);
    effects.push([{ t: 'leave', method: name }]);
    return effects;
  }
}

const textOfOpaque = (op: number): string =>
  op === Op.Ldtoken ? 'the runtime handle' : op === Op.Ldftn ? 'a pointer to the method' : 'sizeof(T)';
