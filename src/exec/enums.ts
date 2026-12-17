import { Table, makeToken, tokenTable } from '../pe/index.ts';
import type { LoadedType } from '../types/index.ts';
import { arg, native } from './natives.ts';

// Enums. The real code asks the runtime for the names and values of an enum; here they are read from the metadata of
// the assembly.

const STORAGE: Record<number, string> = { 1: 'Byte', 2: 'UInt16', 4: 'UInt32', 8: 'UInt64' };

/** The names and values of the constants of an enum, in the order of declaration; the values as unsigned numbers. */
export function enumConstants(t: LoadedType): { names: string[]; values: bigint[] } {
  const asm = t.asm!;
  const m = asm.md;
  const size = t.instanceFields[0].shape.size;
  const byField = new Map<number, number>();
  for (let c = 1; c <= m.rows(Table.Constant); c++)
    if (tokenTable(m.token(Table.Constant, c, 'Parent')) === Table.Field)
      byField.set(m.token(Table.Constant, c, 'Parent'), c);
  const names: string[] = [];
  const values: bigint[] = [];
  const [first, end] = m.fieldsOf(t.row);
  for (let f = first; f < end; f++) {
    if ((m.get(Table.Field, f, 'Flags') & 0x40) === 0) continue; // only literals are constants
    const c = byField.get(makeToken(Table.Field, f));
    if (c === undefined) continue;
    const blob = m.blob(Table.Constant, c, 'Value');
    const dv = new DataView(blob.buffer, blob.byteOffset, blob.byteLength);
    let v = 0n;
    for (let i = 0; i < size; i++) v |= BigInt(dv.getUint8(i)) << BigInt(8 * i);
    names.push(m.string(Table.Field, f, 'Name'));
    values.push(v);
  }
  return { names, values };
}

// `Enum.GetEnumValuesAndNames(QCallTypeHandle, ObjectHandleOnStack values, ObjectHandleOnStack names, BOOL)`: the
// values go into an array of the unsigned type of the same size, which is what `EnumInfo<TStorage>` expects.
native('System.Enum::GetEnumValuesAndNames', (it, _m, base) => {
  const t = it.heap.typeTable.type(it.readNat(base + 8));
  const { names, values } = enumConstants(t);
  const size = t.instanceFields[0].shape.size;
  const arr = it.heap.allocArray(it.ts.arrayOf(it.ts.core('System', STORAGE[size]), 1, true), values.length);
  values.forEach((v, i) => {
    const at = it.heap.elementAddress(arr, i);
    if (size === 8) it.dv.setBigUint64(at, v, true);
    else if (size === 4) it.dv.setUint32(at, Number(v), true);
    else if (size === 2) it.dv.setUint16(at, Number(v), true);
    else it.dv.setUint8(at, Number(v));
  });
  it.heap.writeRef(arg(it, base, 2), arr);
  if (arg(it, base, 4) !== 0) {
    const arr2 = it.heap.allocArray(it.ts.arrayOf(it.ts.string, 1, true), names.length);
    names.forEach((n, i) => it.heap.writeRef(it.heap.elementAddress(arr2, i), it.heap.newString(n)));
    it.heap.writeRef(arg(it, base, 3), arr2);
  }
});
