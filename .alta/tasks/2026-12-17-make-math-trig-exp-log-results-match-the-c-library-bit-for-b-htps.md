---
title: "Make Math trig/exp/log results match the C library bit for bit"
kind: gap
status: pending
created: 2026-12-17
summary: "JavaScript's Math.sin, cos, exp, log and others differ from the macOS libm in the last bit for up to 35% of arguments, so programs that print them can differ from dotnet."
---

## Why
Measured in M6 over 3,000 arguments per function against `dotnet` on macOS arm64: `tan` 36%, `sinh` 26%, `tanh` 26%, `acos` 15%, `cosh` 12%, `exp` 8%, `sin`/`cos`/`asin` about 2.5%, and similar for `cbrt`, `asinh`, `atanh`, `log10`, `atan2`. `sqrt`, `pow` and rounding agree. `programs/mathfn` covers only the exact functions for this reason.

## What to do
Find out whether libm is correctly rounded for these (compare with a high-precision reference). If so, implement correctly rounded versions (double-double or BigInt); otherwise port the libm routines. Then add the functions to `programs/mathfn`. Also check `Math.Pow(x, 0.5)`, which differs.

## Where
`src/exec/math.ts`, `programs/mathfn/Program.cs`.
