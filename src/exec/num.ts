/** Number conversions with the behaviour of the .NET runtime: float to integer saturates, NaN becomes 0. */
const TWO63 = 9223372036854775808;
const TWO64 = 18446744073709551616;

export const satI32 = (x: number): number =>
  x !== x ? 0 : x >= 2147483647 ? 2147483647 : x <= -2147483648 ? -2147483648 : Math.trunc(x);

/** Saturates to [0, 2^32 - 1]; the result is returned as the int32 with the same bits. */
export const satU32 = (x: number): number =>
  (x !== x || x <= 0 ? 0 : x >= 4294967295 ? 4294967295 : Math.trunc(x)) | 0;

export const satI64 = (x: number): bigint =>
  x !== x
    ? 0n
    : x >= TWO63
      ? 0x7fffffffffffffffn
      : x <= -TWO63
        ? -0x8000000000000000n
        : BigInt(Math.trunc(x));

/** Saturates to [0, 2^64 - 1]; the result is the int64 with the same bits. */
export const satU64 = (x: number): bigint =>
  x !== x || x <= 0 ? 0n : x >= TWO64 ? -1n : BigInt.asIntN(64, BigInt(Math.trunc(x)));

const bitLength = (x: bigint): number => x.toString(2).length;

/** `(float)long` with a single rounding: `Number(x)` first would round twice. */
export function i64ToF32(v: bigint): number {
  const neg = v < 0n;
  let x = neg ? -v : v;
  if (x < 0x20000000000000n) return Math.fround(neg ? -Number(x) : Number(x));
  const k = bitLength(x) - 53;
  const sticky = (x & ((1n << BigInt(k)) - 1n)) !== 0n;
  x = (x >> BigInt(k)) | (sticky ? 1n : 0n);
  const r = Math.fround(Number(x) * 2 ** k);
  return neg ? -r : r;
}

/** `(float)ulong`, from the int64 holding the same bits. */
export function u64ToF32(v: bigint): number {
  const x = BigInt.asUintN(64, v);
  if (x < 0x20000000000000n) return Math.fround(Number(x));
  const k = bitLength(x) - 53;
  const sticky = (x & ((1n << BigInt(k)) - 1n)) !== 0n;
  return Math.fround(Number((x >> BigInt(k)) | (sticky ? 1n : 0n)) * 2 ** k);
}

export const u64ToF64 = (v: bigint): number => Number(BigInt.asUintN(64, v));

/** Saturates to `[lo, hi]`, as the conversions of a float to a small integer type do. */
export const satRange = (x: number, lo: number, hi: number): number =>
  x !== x ? 0 : x >= hi ? hi : x <= lo ? lo : Math.trunc(x);
