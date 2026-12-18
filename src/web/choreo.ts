// The choreographer: plays the `Trace` of one step as flights of value chips between the places of the stage, then
// makes the stage agree with the state after the step (`reconcile`), whatever happened on the way. Adapted from
// assembly-visualizer's, with the places of IL (evaluation stack, arguments, locals, object cards) instead of registers.
import type { FrameView, ObjectView, ValueView } from '../engine/index.ts';
import type { Effect, Place, Trace } from '../describe/index.ts';
import { changes, snapshot } from './audit.ts';
import { drawCards, el, stackTypeOf, valueEl, varTable, type StageParts } from './stage.ts';

type Move = Extract<Effect, { t: 'move' }>;
type Thrown = Extract<Effect, { t: 'throw' }>;

/** What the page lends the choreographer. */
export interface ChoreoHooks {
  /** Where the operand of the running instruction is on the screen (the start of an immediate's flight). */
  imm(): DOMRect | null;
  /** Marks the target of a branch in the IL pane; null clears it. */
  branch(il: number | null): void;
}

/** What the stage shows once a step is over. */
export interface After {
  frame: FrameView | null;
  objects: ObjectView[];
}

/** Length of the lead-in, in phases. */
const LEAD = 0.8;

/** Where a chip will sit once it lands: measured in place (where `land` puts it), so that it does not jump at the end. */
function landingRect(dst: HTMLElement, chip: HTMLElement): DOMRect {
  const old = dst.querySelector<HTMLElement>(':scope > .val');
  const probe = chip.cloneNode(true) as HTMLElement;
  probe.style.visibility = 'hidden';
  if (old) old.style.display = 'none';
  dst.insertBefore(probe, dst.querySelector(':scope > .st'));
  const r = probe.getBoundingClientRect();
  probe.remove();
  if (old) old.style.display = '';
  return r;
}

/** The label of a stack row: the stack type that the view gave the value, or what it has to be. */
const stackLabel = (v: ValueView): string => (v as { stackType?: string }).stackType ?? stackTypeOf(v);

/** A copy of a value as it is on the stage, without the marks of a play. */
function cloneValue(v: HTMLElement): HTMLElement {
  const c = v.cloneNode(true) as HTMLElement;
  c.classList.remove('gone', 'hit', 'pending', 'rest', 'born');
  return c;
}

/** A place in a frame below the one on screen (a reference that a caller passed down): the stage shows no row for it. */
const inCaller = (p: Place): boolean => 'frame' in p && p.frame !== undefined;

const opName = (p: Place): string | null => (p.k === 'op' ? p.slot : p.k === 'call' ? 'call' : null);

/** The names of the operation slots that a trace uses, in order of appearance. */
function slotsOf(trace: Trace): string[] {
  const names: string[] = [];
  const add = (n: string | null): void => void (n && !names.includes(n) && names.push(n));
  for (const e of trace.phases.flat()) {
    if (e.t === 'move') {
      add(opName(e.from));
      add(opName(e.to));
    } else if (e.t === 'produce') add(e.at ? opName(e.at) : 'r');
  }
  return names;
}

export class Choreographer {
  private anims = new Set<Animation>();
  private timers = new Set<ReturnType<typeof setTimeout>>();
  /** Wake the pending sleeps of a cancelled play. */
  private wakers = new Set<() => void>();
  /** Counts plays; a play whose number is no longer current stops at its next await. */
  private gen = 0;
  private playing: Promise<void> = Promise.resolve();
  private slots = new Map<string, HTMLElement>();
  private text: HTMLElement | null = null;
  private note: HTMLElement | null = null;
  private arrows: SVGSVGElement | null = null;
  /** Told what the reconcile of each play changed on screen (`npm run audit`). */
  audit?: (trace: Trace, changes: string[]) => void;
  /** The places that a play could not find on the stage, for tests. */
  readonly unresolved: string[] = [];

  private readonly parts: StageParts;
  private readonly overlay: HTMLElement;
  private readonly hooks: ChoreoHooks;

  constructor(parts: StageParts, overlay: HTMLElement, hooks: ChoreoHooks) {
    this.parts = parts;
    this.overlay = overlay;
    this.hooks = hooks;
  }

  /**
   * Stops the play in progress: running flights land, the rest is skipped and the stage is reconciled. Resolves once
   * it has stopped.
   */
  cancel(): Promise<void> {
    this.gen++;
    for (const a of this.anims) a.finish();
    this.anims.clear();
    for (const wake of this.wakers) wake();
    return this.playing;
  }

  /**
   * Plays the trace of the step that ended in `after`. `phaseMs` of 0 means instant. `reconcile` draws the state after
   * the step; it runs at the end of every play, cancelled or not. `lead` holds the stage for a moment first, so that
   * the viewer takes in the instruction before anything moves.
   */
  play(trace: Trace, after: After, phaseMs: number, reconcile: () => void, lead = false): Promise<void> {
    this.playing = this.perform(trace, after, phaseMs, reconcile, lead, ++this.gen);
    return this.playing;
  }

  private async perform(
    trace: Trace,
    after: After,
    ms: number,
    reconcile: () => void,
    lead: boolean,
    gen: number,
  ): Promise<void> {
    const live = (): boolean => gen === this.gen;
    try {
      this.prepare(trace, after);
      if (lead && ms > 0) await this.sleep(ms * LEAD);
      for (const phase of trace.phases) {
        if (!live()) break;
        await Promise.all(phase.map((e, i) => this.apply(e, trace, after, ms, i)));
        if (ms > 0 && live()) await this.sleep(ms * 0.12);
      }
    } finally {
      this.clear();
      const drawn = this.audit ? snapshot(this.parts) : null;
      reconcile();
      if (drawn) this.audit?.(trace, changes(drawn, snapshot(this.parts)));
    }
  }

  /** Lays out the operation area, the cards of the objects and, for a call, the callee's arguments. */
  private prepare(trace: Trace, after: After): void {
    const p = this.parts;
    this.clear();
    this.hooks.branch(null);
    const area = el('div', 'slots');
    for (const name of slotsOf(trace)) {
      const slot = el('span', 'slot', el('small', undefined, name));
      slot.dataset.slot = name;
      this.slots.set(name, slot);
      area.append(slot);
    }
    this.text = el('div', 'ftext');
    this.note = el('div', 'fnote');
    p.formula.replaceChildren(area, this.text, this.note);
    const unborn = new Set<number>(trace.allocated);
    drawCards(p, after.objects, unborn);
    if (trace.kind === 'enter' && after.frame) {
      varTable(p.args, after.frame.args, 'none', true);
      varTable(p.locals, after.frame.locals, 'none', true);
    }
    // A value that is written into a field or an element is hidden until its flight lands.
    for (const e of trace.phases.flat())
      if (e.t === 'move' && (e.to.k === 'field' || e.to.k === 'elem') && !unborn.has(e.to.obj))
        this.host(e.to, trace)?.querySelector(':scope > .val')?.classList.add('pending');
  }

  private clear(): void {
    this.slots.clear();
    this.text = this.note = null;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    this.arrows?.remove();
    this.arrows = null;
    this.overlay.replaceChildren();
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((res) => {
      const wake = (): void => {
        clearTimeout(t);
        this.wakers.delete(wake);
        res();
      };
      const t = setTimeout(wake, ms);
      this.wakers.add(wake);
    });
  }

  // ---- Places ---------------------------------------------------------------------------------------------------

  /** The element that stands for a place, or null (the miss is noted in `unresolved`). */
  private host(place: Place, trace: Trace): HTMLElement | null {
    const p = this.parts;
    const find = (): HTMLElement | null => {
      switch (place.k) {
        case 'stack':
          if (inCaller(place)) return p.stack;
          return trace.kind === 'leave' ? this.ghost(`ret${place.i}`, place.i) : this.stackHost(place.i);
        case 'arg':
          if (inCaller(place)) return p.args;
          return p.args.querySelector<HTMLElement>(`tr[data-n="${place.n}"] td:last-child`);
        case 'local':
          if (inCaller(place)) return p.locals;
          return p.locals.querySelector<HTMLElement>(`tr[data-n="${place.n}"] td:last-child`);
        case 'field': {
          const card = this.card(place.obj);
          return (
            card?.querySelector<HTMLElement>(`tr[data-field="${CSS.escape(place.field)}"] td:last-child`) ??
            card
          );
        }
        case 'elem': {
          const card = this.card(place.obj);
          return card?.querySelector<HTMLElement>(`.elems [data-i="${place.index}"]`) ?? card;
        }
        case 'op':
          return this.slots.get(place.slot) ?? null;
        case 'call':
          return this.slots.get('call') ?? null;
        case 'static':
        case 'raw':
          return p.cards;
        case 'imm':
          return null;
      }
    };
    const found = find();
    if (!found && place.k !== 'imm') this.unresolved.push(JSON.stringify(place));
    return found;
  }

  private card(tag: number): HTMLElement | null {
    return this.parts.cards.querySelector<HTMLElement>(`.card[data-tag="${tag}"]`);
  }

  /** The row of stack slot `i`, made (with those below it) when the instruction pushes there. */
  private stackHost(i: number): HTMLElement {
    const list = this.parts.stack;
    list.querySelector('.empty')?.remove();
    for (let n = list.querySelectorAll(':scope > li[data-slot]').length; n <= i; n++) {
      const li = el('li', 'ghost', el('span', 'idx', String(n)), el('span', 'st'));
      li.dataset.slot = String(n);
      list.append(li);
    }
    return list.querySelector<HTMLElement>(`:scope > li[data-slot="${i}"]`)!;
  }

  /** A row beside the stack for a value that is on its way to the caller. */
  private ghost(key: string, i: number): HTMLElement {
    const list = this.parts.stack;
    let li = list.querySelector<HTMLElement>(`:scope > li[data-ghost="${key}"]`);
    if (!li) {
      li = el('li', 'ghost', el('span', 'idx', `↩ ${i}`), el('span', 'st'));
      li.dataset.ghost = key;
      list.append(li);
    }
    return li;
  }

  // ---- Effects --------------------------------------------------------------------------------------------------

  private async apply(e: Effect, trace: Trace, after: After, ms: number, index: number): Promise<void> {
    switch (e.t) {
      case 'move':
        return this.fly(e, trace, ms, index);
      case 'formula': {
        if (!this.text) return;
        this.text.textContent = e.template.replace(/\{(\w+)\}/g, (all, name: string) => {
          const v = this.slots.get(name)?.querySelector(':scope > .val .x');
          return v?.textContent ?? all;
        });
        this.text.classList.add('on');
        if (ms) await this.sleep(ms * 0.35);
        return;
      }
      case 'produce': {
        const host = e.at ? this.host(e.at, trace) : (this.slots.get('r') ?? null);
        if (!host) return;
        if (e.at && (inCaller(e.at) || ('path' in e.at && e.at.path))) return host.classList.add('hit');
        const v = valueEl(e.val);
        if (ms) v.classList.add('born');
        this.land(host, v, e.val);
        if (ms) await this.sleep(ms * 0.5);
        return;
      }
      case 'alloc': {
        const card = this.card(e.obj);
        card?.classList.remove('unborn');
        if (ms) card?.classList.add('born');
        if (ms) await this.sleep(ms * 0.5);
        return;
      }
      case 'check': {
        if (!this.note) return;
        const badge = el(
          'span',
          e.ok ? 'check ok' : 'check bad',
          `${e.ok ? '✓' : '✗'} ${e.what}: ${e.detail}`,
        );
        this.note.append(badge);
        if (ms) await this.sleep(ms * 0.4);
        return;
      }
      case 'ref': {
        // The reference itself is the value that the instruction pushed.
        const pushed = e.from.k === 'stack' && !inCaller(e.from) ? after.frame?.stack[e.from.i] : undefined;
        const at = pushed ? this.host(e.from, trace) : null;
        if (at && pushed) this.land(at, valueEl(pushed), pushed);
        this.arrow(at, this.host(e.to, trace), ms);
        if (ms) await this.sleep(ms * 0.5);
        return;
      }
      case 'zero':
      case 'copy': {
        const to = e.t === 'zero' ? e.at : e.to;
        const host = this.host(to, trace);
        if (host) {
          host.classList.add('hit');
          if (e.t === 'zero') this.land(host, valueEl({ type: '', text: '0' }));
        }
        if (e.t === 'copy') this.arrow(this.host(e.from, trace), host, ms);
        if (ms) await this.sleep(ms * 0.4);
        return;
      }
      case 'branch':
        if (e.taken) this.hooks.branch(e.final ?? e.to);
        if (this.note)
          this.note.append(
            el('span', 'check', e.taken ? `→ IL_${e.to.toString(16).padStart(4, '0')}` : 'falls through'),
          );
        if (ms) await this.sleep(ms * 0.4);
        return;
      case 'enter':
      case 'leave':
        this.note?.append(el('span', 'check', `${e.t === 'enter' ? '→ into' : '↩ out of'} ${e.method}`));
        if (e.t === 'enter' && after.frame) {
          varTable(this.parts.args, after.frame.args, 'none');
          varTable(this.parts.locals, after.frame.locals, 'none');
        }
        if (ms) await this.sleep(ms * 0.4);
        return;
      case 'throw':
        this.note?.append(el('span', 'check bad', throwText(e)));
        if (ms) await this.sleep(ms * 0.8);
        return;
    }
  }

  /** Puts `chip` at the host, replacing the value that was there. */
  private land(host: HTMLElement, chip: HTMLElement, val?: ValueView): void {
    const label = host.querySelector(':scope > .st');
    if (val && label) label.textContent = stackLabel(val); // a stack row names the type of what it holds now
    const old = host.querySelector<HTMLElement>(':scope > .val');
    if (old) old.replaceWith(chip);
    else host.insertBefore(chip, host.querySelector(':scope > .st'));
    host.classList.remove('ghost');
    host.classList.add('hit');
  }

  private async fly(e: Move, trace: Trace, ms: number, index: number): Promise<void> {
    const dst = this.host(e.to, trace);
    if (!dst) return;
    const src = e.from.k === 'imm' ? null : this.host(e.from, trace);
    const srcVal = src?.querySelector<HTMLElement>(':scope > .val') ?? null;
    const from = e.from.k === 'imm' ? this.hooks.imm() : ((srcVal ?? src)?.getBoundingClientRect() ?? null);
    // The value of a field of a struct is not a place of its own on the stage: only the whole host flashes.
    const whole = inCaller(e.to) || ('path' in e.to && !!e.to.path);
    const chip = valueEl(e.val);
    // The value looks different at the destination (an `int32` on the stack for a `bool` local): the two crossfade.
    const before = srcVal && !whole && srcVal.textContent !== chip.textContent ? cloneValue(srcVal) : null;
    if (!e.copy) srcVal?.classList.add('gone');
    else srcVal?.classList.add('hit');

    const land = (): void => {
      chip.classList.remove('flying');
      chip.style.transform = '';
      if (whole) {
        chip.remove();
        dst.classList.add('hit');
        return;
      }
      this.land(dst, chip, e.val);
      if (!ms) chip.classList.add('rest');
    };
    if (!ms) return land();

    dst.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
    // A new row is as tall as it will be from the start, so that landing moves nothing.
    if (dst.classList.contains('ghost') && !whole) {
      const holder = chip.cloneNode(true) as HTMLElement;
      holder.classList.add('pending');
      const label = dst.querySelector(':scope > .st');
      if (label) label.textContent = stackLabel(e.val);
      dst.insertBefore(holder, dst.querySelector(':scope > .st'));
    }
    const to = landingRect(dst, chip);
    // What flies is the chip itself, or a box that holds the old look and the new one while it changes size.
    const flyer = before ? el('span', 'morph', before, chip) : chip;
    flyer.classList.add('flying');
    this.overlay.appendChild(flyer);
    const own = flyer.getBoundingClientRect();
    const start = from ?? to;
    // From a value to a value the corners meet; from anything else (an operand, a whole row) the centres do.
    const corner = !!srcVal && e.from.k !== 'imm';
    const at = (r: DOMRect): { x: number; y: number } =>
      corner
        ? { x: r.left, y: r.top }
        : { x: r.left + r.width / 2 - own.width / 2, y: r.top + r.height / 2 - own.height / 2 };
    const p0 = at(start);
    const p1 = at(to);
    const timing: KeyframeAnimationOptions = {
      duration: ms * 0.85,
      delay: Math.min(index, 8) * ms * 0.04,
      fill: 'both',
    };
    // Nothing about the chip but its place changes at takeoff and landing: the lift (a halo and a shadow, which take no
    // room) fades in and out, and the crossfade and the resize run in between.
    const halo = (a: number): Keyframe => ({
      backgroundColor: `rgba(27, 38, 54, ${a})`,
      boxShadow: `0 0 0 ${3 * a}px rgba(27, 38, 54, ${a}), 0 ${4 * a}px ${12 * a}px rgba(0, 0, 0, ${0.5 * a})`,
    });
    const anims: Animation[] = [];
    const run = (keys: Keyframe[], opts: KeyframeAnimationOptions, target: HTMLElement = flyer): void => {
      const a = target.animate?.(keys, { ...timing, ...opts });
      if (a) anims.push(a);
    };
    run(
      [{ transform: `translate(${p0.x}px, ${p0.y}px)` }, { transform: `translate(${p1.x}px, ${p1.y}px)` }],
      {
        easing: 'cubic-bezier(.4,0,.2,1)',
      },
    );
    run([halo(0), { ...halo(1), offset: 0.2 }, { ...halo(1), offset: 0.8 }, halo(0)], { easing: 'linear' });
    if (before) {
      run(
        [
          { width: `${start.width}px`, height: `${start.height}px` },
          { width: `${to.width}px`, height: `${to.height}px` },
        ],
        {
          easing: 'cubic-bezier(.4,0,.2,1)',
        },
      );
      run([{ opacity: 1 }, { opacity: 0 }], { easing: 'ease-in-out' }, before);
      run([{ opacity: 0 }, { opacity: 1 }], { easing: 'ease-in-out' }, chip);
    }
    if (anims.length) {
      for (const a of anims) this.anims.add(a);
      try {
        await Promise.all(anims.map((a) => a.finished));
      } catch {
        /* cancelled */
      }
      for (const a of anims) {
        this.anims.delete(a);
        a.cancel?.(); // fill: 'both' would otherwise keep the last keyframe after landing
      }
    } else await this.sleep(ms * 0.85);
    if (before) flyer.replaceWith(chip); // out of the box, to land alone
    land();
  }

  /** A line from one host to another, which stays until the play ends. */
  private arrow(from: HTMLElement | null, to: HTMLElement | null, ms: number): void {
    if (!from || !to || !ms) {
      to?.classList.add('hit');
      return;
    }
    const svgNs = 'http://www.w3.org/2000/svg';
    if (!this.arrows) {
      this.arrows = document.createElementNS(svgNs, 'svg');
      this.arrows.setAttribute('class', 'arrows');
      this.overlay.append(this.arrows);
    }
    const a = from.getBoundingClientRect();
    const b = to.getBoundingClientRect();
    const line = document.createElementNS(svgNs, 'line');
    line.setAttribute('x1', String(a.left + a.width / 2));
    line.setAttribute('y1', String(a.top + a.height / 2));
    line.setAttribute('x2', String(b.left + b.width / 2));
    line.setAttribute('y2', String(b.top + b.height / 2));
    this.arrows.append(line);
    to.classList.add('hit');
  }
}

function throwText(e: Thrown): string {
  const looked = e.events.filter((x) => x.t === 'search').length;
  const handler = e.events.find((x) => x.t === 'handler');
  const where = handler
    ? `caught in ${handler.method}`
    : e.events.some((x) => x.t === 'unhandled')
      ? 'unhandled'
      : '';
  return `throw ${e.type}${e.exc > 0 ? ` #${e.exc}` : ''}: ${looked} region${looked === 1 ? '' : 's'} searched${where ? `, ${where}` : ''}`;
}
