import type { GcLayout, LoadedType } from './model.ts';

export type LayoutKind = 'auto' | 'sequential' | 'explicit';

export interface LayoutInput {
  isClass: boolean;
  kind: LayoutKind;
  /** Maximum alignment of a field (the `Pack` of the type), or 0 for none. */
  pack: number;
  /** The declared `Size` of a struct, or 0. */
  classSize: number;
  /** Where the fields of a class start: the end of the fields of its base class. */
  start: number;
  fields: { type: LoadedType; explicitOffset: number }[];
  /** `[InlineArray(n)]`: the single field repeats this many times; 0 for none. */
  inlineCount: number;
  /** Full name of the type, for the few types the runtime lays out specially. */
  fullName: string;
}

export interface LayoutResult {
  offsets: number[];
  /** The end of the last field: from the object address for a class, from the value start for a struct. */
  end: number;
  alignment: number;
  /** The size of a struct, rounded up to its alignment. For a class this is the same as `end`. */
  size: number;
  hasRefs: boolean;
  gc: GcLayout;
}

const alignUp = (n: number, a: number): number => Math.ceil(n / a) * a;

type Group = 'ref' | 'prim' | 'value';

/** The group of a field in the automatic layout: references first, then primitives by size, then structs. */
const groupOf = (t: LoadedType): Group =>
  t.isReference ? 'ref' : t.kind === 'struct' && !t.isEnum && !t.isPrimitive ? 'value' : 'prim';

/** Alignment of a field of type `t` in a type that is not packed. */
export const alignmentOf = (t: LoadedType): number =>
  t.isReference || t.kind !== 'struct' ? 8 : t.alignment;

/**
 * Field layout as CoreCLR does it on 64-bit platforms (measured against the real runtime: see `npm run record:layout`).
 *
 * - Explicit layout uses the given offsets.
 * - A sequential type with no object references keeps the declared order and the natural alignment (limited by `Pack`).
 * - Everything else is laid out automatically: first small fields fill the gap that the base class left, then
 *   references, then primitives from the largest size to the smallest, then structs in declared order.
 */
export function layoutFields(inp: LayoutInput): LayoutResult {
  const fields = inp.fields;
  const offsets: number[] = new Array<number>(fields.length).fill(0);
  let hasRefs = false;
  let managedSequential = inp.kind !== 'auto';
  for (const f of fields) {
    if (f.type.isReference) hasRefs = true;
    else if (f.type.kind === 'struct') {
      if (f.type.hasRefs) hasRefs = true;
    }
  }
  if (hasRefs) managedSequential = false;

  const cap = (a: number): number => (inp.pack > 0 ? Math.min(a, inp.pack) : a);
  let pos = inp.start;
  let alignment = 1;

  if (inp.inlineCount > 0 && fields.length === 1) {
    const t = fields[0].type;
    const elemAlign = alignmentOf(t);
    offsets[0] = 0;
    pos = t.size * inp.inlineCount;
    alignment = elemAlign;
  } else if (inp.kind === 'explicit') {
    fields.forEach((f, i) => {
      offsets[i] = inp.start + f.explicitOffset;
      pos = Math.max(pos, offsets[i] + f.type.size);
      alignment = Math.max(alignment, cap(alignmentOf(f.type)));
    });
  } else if (managedSequential) {
    fields.forEach((f, i) => {
      const a = cap(alignmentOf(f.type));
      pos = alignUp(pos, a);
      offsets[i] = pos;
      pos += f.type.size;
      alignment = Math.max(alignment, a);
    });
  } else {
    const placed = new Array<boolean>(fields.length).fill(false);
    const place = (i: number, a: number): void => {
      pos = alignUp(pos, a);
      offsets[i] = pos;
      pos += fields[i].type.size;
      alignment = Math.max(alignment, a);
      placed[i] = true;
    };
    // 1. Fill the gap after the base class with small primitives, the largest that fits the alignment first.
    if (inp.isClass) {
      for (;;) {
        if (pos % 8 === 0) break;
        const room = pos & -pos;
        let found = -1;
        for (const size of [4, 2, 1]) {
          if (size > room) continue;
          found = fields.findIndex(
            (f, i) => !placed[i] && groupOf(f.type) === 'prim' && f.type.size === size,
          );
          if (found >= 0) break;
        }
        if (found < 0) break;
        place(found, fields[found].type.size);
      }
    }
    // 2. References.
    fields.forEach((f, i) => {
      if (!placed[i] && groupOf(f.type) === 'ref') place(i, 8);
    });
    // 3. Primitives, largest first.
    for (const size of [8, 4, 2, 1]) {
      fields.forEach((f, i) => {
        if (!placed[i] && groupOf(f.type) === 'prim' && f.type.size === size) place(i, size);
      });
    }
    // 4. Structs, in declared order.
    fields.forEach((f, i) => {
      if (!placed[i]) place(i, alignmentOf(f.type));
    });
    // The references force at least pointer alignment on a struct.
    if (hasRefs) alignment = Math.max(alignment, 8);
  }

  let size = pos;
  if (!inp.isClass) {
    if (inp.fullName === 'System.Int128' || inp.fullName === 'System.UInt128') alignment = 16;
    size = alignUp(Math.max(pos, inp.classSize, 1), alignment);
  }

  // Where the references are.
  const gc: GcLayout = { refOffsets: [], interiorOffsets: [] };
  fields.forEach((f, i) => {
    const t = f.type;
    const copies = inp.inlineCount > 0 ? inp.inlineCount : 1;
    for (let c = 0; c < copies; c++) {
      const off = offsets[i] + c * t.size;
      if (t.isReference) gc.refOffsets.push(off);
      else if (t.kind === 'byref') gc.interiorOffsets.push(off);
      else if (t.kind === 'struct') {
        for (const r of t.gc.refOffsets) gc.refOffsets.push(off + r);
        for (const r of t.gc.interiorOffsets) gc.interiorOffsets.push(off + r);
      }
    }
  });
  gc.refOffsets.sort((a, b) => a - b);
  gc.interiorOffsets.sort((a, b) => a - b);

  return { offsets, end: pos, alignment, size, hasRefs, gc };
}
