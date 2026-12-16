import { Table, tokenRow, tokenTable, type Assembly } from '../pe/index.ts';

const group = <V>(pairs: Iterable<[number, V]>): Map<number, V[]> => {
  const m = new Map<number, V[]>();
  for (const [k, v] of pairs) {
    const list = m.get(k);
    if (list) list.push(v);
    else m.set(k, [v]);
  }
  return m;
};

/** Lookups over the metadata tables of an assembly that the type loader needs, each built on first use. */
export class AsmIndex {
  readonly asm: Assembly;
  private ifaces?: Map<number, number[]>;
  private gparams?: Map<number, number[]>;
  private impls?: Map<number, number[]>;
  private classLayouts?: Map<number, { pack: number; size: number }>;
  private fieldOffsets?: Map<number, number>;
  private fieldRvas?: Map<number, number>;
  private inlineLengths?: Map<number, number>;

  constructor(asm: Assembly) {
    this.asm = asm;
  }

  /** TypeDefOrRef tokens of the interfaces a TypeDef names. */
  interfacesOf(typeDefRow: number): number[] {
    const m = this.asm.md;
    this.ifaces ??= group(
      Array.from({ length: m.rows(Table.InterfaceImpl) }, (_, i): [number, number] => [
        m.get(Table.InterfaceImpl, i + 1, 'Class'),
        m.token(Table.InterfaceImpl, i + 1, 'Interface'),
      ]),
    );
    return this.ifaces.get(typeDefRow) ?? [];
  }

  /** GenericParam rows of a TypeDef or MethodDef token, in the order of their numbers. */
  genericParams(ownerToken: number): number[] {
    const m = this.asm.md;
    this.gparams ??= group(
      Array.from({ length: m.rows(Table.GenericParam) }, (_, i): [number, number] => [
        m.token(Table.GenericParam, i + 1, 'Owner'),
        i + 1,
      ]),
    );
    const rows = this.gparams.get(ownerToken) ?? [];
    return rows.length < 2
      ? rows
      : [...rows].sort(
          (a, b) => m.get(Table.GenericParam, a, 'Number') - m.get(Table.GenericParam, b, 'Number'),
        );
  }

  /** MethodImpl rows of a TypeDef. */
  methodImplsOf(typeDefRow: number): number[] {
    const m = this.asm.md;
    this.impls ??= group(
      Array.from({ length: m.rows(Table.MethodImpl) }, (_, i): [number, number] => [
        m.get(Table.MethodImpl, i + 1, 'Class'),
        i + 1,
      ]),
    );
    return this.impls.get(typeDefRow) ?? [];
  }

  classLayout(typeDefRow: number): { pack: number; size: number } | undefined {
    const m = this.asm.md;
    if (!this.classLayouts) {
      this.classLayouts = new Map();
      for (let i = 1; i <= m.rows(Table.ClassLayout); i++) {
        this.classLayouts.set(m.get(Table.ClassLayout, i, 'Parent'), {
          pack: m.get(Table.ClassLayout, i, 'PackingSize'),
          size: m.get(Table.ClassLayout, i, 'ClassSize'),
        });
      }
    }
    return this.classLayouts.get(typeDefRow);
  }

  /** The `FieldOffset` of a field of an explicit layout, if it has one. */
  fieldOffset(fieldRow: number): number | undefined {
    const m = this.asm.md;
    if (!this.fieldOffsets) {
      this.fieldOffsets = new Map();
      for (let i = 1; i <= m.rows(Table.FieldLayout); i++)
        this.fieldOffsets.set(m.get(Table.FieldLayout, i, 'Field'), m.get(Table.FieldLayout, i, 'Offset'));
    }
    return this.fieldOffsets.get(fieldRow);
  }

  fieldRva(fieldRow: number): number {
    const m = this.asm.md;
    if (!this.fieldRvas) {
      this.fieldRvas = new Map();
      for (let i = 1; i <= m.rows(Table.FieldRVA); i++)
        this.fieldRvas.set(m.get(Table.FieldRVA, i, 'Field'), m.get(Table.FieldRVA, i, 'RVA'));
    }
    return this.fieldRvas.get(fieldRow) ?? 0;
  }

  /** The TypeDef that declares a method. */
  ownerOfMethod(methodRow: number): number {
    const m = this.asm.md;
    let lo = 1;
    let hi = m.rows(Table.TypeDef);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (m.get(Table.TypeDef, mid, 'MethodList') <= methodRow) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The TypeDef that declares a field. */
  ownerOfField(fieldRow: number): number {
    const m = this.asm.md;
    let lo = 1;
    let hi = m.rows(Table.TypeDef);
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (m.get(Table.TypeDef, mid, 'FieldList') <= fieldRow) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  }

  /** The length of `[InlineArray(n)]` on a TypeDef, or 0. */
  inlineLength(typeDefRow: number): number {
    if (!this.inlineLengths) this.inlineLengths = this.scanInlineArrays();
    return this.inlineLengths.get(typeDefRow) ?? 0;
  }

  private scanInlineArrays(): Map<number, number> {
    const m = this.asm.md;
    const out = new Map<number, number>();
    const isInlineArrayCtor = (ctor: number): boolean => {
      const row = tokenRow(ctor);
      if (tokenTable(ctor) === Table.MemberRef) {
        const parent = m.token(Table.MemberRef, row, 'Class');
        return (
          tokenTable(parent) === Table.TypeRef &&
          m.string(Table.TypeRef, tokenRow(parent), 'Name') === 'InlineArrayAttribute'
        );
      }
      if (tokenTable(ctor) === Table.MethodDef) {
        const owner = this.ownerOfMethod(row);
        return m.string(Table.TypeDef, owner, 'Name') === 'InlineArrayAttribute';
      }
      return false;
    };
    for (let i = 1; i <= m.rows(Table.CustomAttribute); i++) {
      const parent = m.token(Table.CustomAttribute, i, 'Parent');
      if (tokenTable(parent) !== Table.TypeDef) continue;
      if (!isInlineArrayCtor(m.token(Table.CustomAttribute, i, 'Type'))) continue;
      const blob = m.blob(Table.CustomAttribute, i, 'Value');
      out.set(
        tokenRow(parent),
        new DataView(blob.buffer, blob.byteOffset, blob.byteLength).getInt32(2, true),
      );
    }
    return out;
  }
}
