import type { MethodInfo } from '../types/index.ts';
import { intrinsic, native } from './natives.ts';

// `System.Math` and `System.MathF`: the JIT turns these into calls of the C library, so they have no usable IL.
// A `float` argument arrives as a double, and the result of a `MathF` method is narrowed by the call.

const f64 = (it: { dv: DataView }, base: number, i: number): number => it.dv.getFloat64(base + 8 * i, true);

/** The overloads for `double` and `float`; `int`, `long` and `decimal` run their IL. */
const floating = (m: MethodInfo): boolean => {
  const p = m.signature.params[0]?.name;
  return p === 'System.Double' || p === 'System.Single';
};

const unary: Record<string, (x: number) => number> = {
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
};
const binary: Record<string, (x: number, y: number) => number> = {
  Atan2: Math.atan2,
  Pow: Math.pow,
  FMod: (x, y) => x % y,
};

for (const cls of ['Math', 'MathF']) {
  const single = cls === 'MathF';
  const out = (v: number): number => (single ? Math.fround(v) : v);
  for (const [name, fn] of Object.entries(unary))
    intrinsic(
      `System.${cls}::${name}`,
      (it, _m, base) => out(fn(f64(it, base, 0))),
      // `Round(double, int)` and its like run their IL.
      (m) => floating(m) && m.signature.params.length === 1,
    );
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

// `Truncate` runs its IL, which ends in the C function `modf`: it returns the fraction and stores the whole part.
for (const cls of ['Math', 'MathF'])
  native(`System.${cls}::ModF`, (it, _m, base) => {
    const x = f64(it, base, 0);
    const whole = Math.trunc(x);
    const at = it.readNat(base + 8);
    if (cls === 'Math') it.dv.setFloat64(at, whole, true);
    else it.dv.setFloat32(at, whole, true);
    // The fraction of an infinity is 0 with the sign of the argument.
    const frac = Number.isFinite(x)
      ? x - whole
      : Object.is(x, Infinity)
        ? 0
        : Object.is(x, -Infinity)
          ? -0
          : x;
    return cls === 'Math' ? frac : Math.fround(frac);
  });

// `Double.ConvertToIntegerNative<T>` (and the `Single` one) is a JIT intrinsic: its IL calls itself. It saturates
// here, as the ARM instruction does: NaN gives 0 and a value out of range gives the nearest limit.
const LIMITS: Record<string, [bigint, bigint]> = {
  'System.SByte': [-(2n ** 7n), 2n ** 7n - 1n],
  'System.Byte': [0n, 2n ** 8n - 1n],
  'System.Int16': [-(2n ** 15n), 2n ** 15n - 1n],
  'System.UInt16': [0n, 2n ** 16n - 1n],
  'System.Int32': [-(2n ** 31n), 2n ** 31n - 1n],
  'System.UInt32': [0n, 2n ** 32n - 1n],
  'System.Int64': [-(2n ** 63n), 2n ** 63n - 1n],
  'System.IntPtr': [-(2n ** 63n), 2n ** 63n - 1n],
  'System.UInt64': [0n, 2n ** 64n - 1n],
  'System.UIntPtr': [0n, 2n ** 64n - 1n],
};
for (const cls of ['Double', 'Single'])
  for (const name of ['ConvertToIntegerNative'])
    intrinsic(`System.${cls}::${name}`, (it, m, base) => {
      const x = Math.trunc(f64(it, base, 0));
      const [lo, hi] = LIMITS[m.typeArgs[0].name];
      const v = Number.isNaN(x) ? 0n : x >= Number(hi) ? hi : x <= Number(lo) ? lo : BigInt(x);
      return m.typeArgs[0].size === 8 ? v : Number(v);
    });
