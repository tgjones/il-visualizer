import type { ValueView } from '../engine/view.ts';

const isOpaque = (v: ValueView): boolean => v.type === 'struct' && v.fields === undefined;

/**
 * Whether two views show the same value, as when a store moves a slot into a local or field of another declared type:
 * `bool true` and `int32 1`, a managed pointer `&0x10` and a native `0x10`, `uint32 4294967295` and `int32 -1`.
 */
export function sameValue(a: ValueView, b: ValueView): boolean {
  // A struct on the stack whose type the view does not know is only bytes: there is nothing to compare it with.
  if (isOpaque(a) || isOpaque(b)) return true;
  const norm = (v: ValueView): string => {
    const t = v.text.replace(/^&(?=0x)/, '');
    if (t === 'true') return '1';
    if (t === 'false' || t === 'null') return '0';
    const c = /^'(.)'$/.exec(t);
    if (c) return String(c[1].charCodeAt(0));
    const u = /^'\\u([0-9a-f]{4})'$/.exec(t);
    if (u) return String(parseInt(u[1], 16));
    return t;
  };
  const x = norm(a);
  const y = norm(b);
  if (x === y) return true;
  try {
    const p = BigInt(x);
    const q = BigInt(y);
    return BigInt.asUintN(32, p) === BigInt.asUintN(32, q) || BigInt.asUintN(64, p) === BigInt.asUintN(64, q);
  } catch {
    const f = Number(x);
    const g = Number(y);
    return !Number.isNaN(f) && !Number.isNaN(g) && (f === g || Math.fround(f) === Math.fround(g));
  }
}
