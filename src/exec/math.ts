import type { MethodInfo } from '../types/index.ts';
import { intrinsic } from './natives.ts';

// `System.Math` and `System.MathF`: the JIT turns these into calls of the C library, so they have no usable IL.
// A `float` argument arrives as a double, and the result of a `MathF` method is narrowed by the call.

const f64 = (it: { dv: DataView }, base: number, i: number): number => it.dv.getFloat64(base + 8 * i, true);

/** The overloads for `double` and `float`; `int`, `long` and `decimal` run their IL. */
const floating = (m: MethodInfo): boolean => {
  const p = m.signature.params[0]?.name;
  return p === 'System.Double' || p === 'System.Single';
};

const unary: Record<string, (x: number) => number> = {
  Abs: Math.abs,
  Acos: Math.acos,
  Acosh: Math.acosh,
  Asin: Math.asin,
  Asinh: Math.asinh,
  Atan: Math.atan,
  Atanh: Math.atanh,
  Cbrt: Math.cbrt,
  Ceiling: Math.ceil,
  Cos: Math.cos,
  Cosh: Math.cosh,
  Exp: Math.exp,
  Floor: Math.floor,
  Log: Math.log,
  Log10: Math.log10,
  Log2: Math.log2,
  Sin: Math.sin,
  Sinh: Math.sinh,
  Sqrt: Math.sqrt,
  Tan: Math.tan,
  Tanh: Math.tanh,
  Truncate: Math.trunc,
  Round: (x) => {
    // To nearest, ties to even.
    const r = Math.round(x);
    return Math.abs(x % 1) === 0.5 && r % 2 !== 0 ? r - 1 : r;
  },
};
const binary: Record<string, (x: number, y: number) => number> = {
  Atan2: Math.atan2,
  Pow: Math.pow,
  FMod: (x, y) => x % y,
  IEEERemainder: (x, y) => {
    if (Number.isNaN(x) || Number.isNaN(y) || !Number.isFinite(x) || y === 0) return NaN;
    if (!Number.isFinite(y)) return x;
    const q = x / y;
    const n = Math.round(q);
    const r = Math.abs(q % 1) === 0.5 && n % 2 !== 0 ? n - 1 : n;
    return x - r * y;
  },
  CopySign: (x, y) => (Object.is(y, -0) || y < 0 ? -Math.abs(x) : Math.abs(x)),
};

for (const cls of ['Math', 'MathF']) {
  const single = cls === 'MathF';
  const out = (v: number): number => (single ? Math.fround(v) : v);
  for (const [name, fn] of Object.entries(unary))
    intrinsic(`System.${cls}::${name}`, (it, _m, base) => out(fn(f64(it, base, 0))), floating);
  for (const [name, fn] of Object.entries(binary))
    intrinsic(
      `System.${cls}::${name}`,
      (it, _m, base) => out(fn(f64(it, base, 0), f64(it, base, 1))),
      floating,
    );
  intrinsic(
    `System.${cls}::FusedMultiplyAdd`,
    (it, _m, base) => out(f64(it, base, 0) * f64(it, base, 1) + f64(it, base, 2)),
    floating,
  );
}
