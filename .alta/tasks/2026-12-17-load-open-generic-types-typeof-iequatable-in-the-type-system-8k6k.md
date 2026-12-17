---
title: "Load open generic types (typeof(IEquatable<>)) in the type system"
kind: gap
status: pending
created: 2026-12-17
summary: "The type system cannot load an open generic type, so ComparerHelpers.CreateDefaultEqualityComparer and CreateDefaultComparer stay as overrides instead of running their real IL."
---

## Why
`typeof(IEquatable<>)` fails with "takes 1 type argument(s), not 0". The real `ComparerHelpers` code uses open generic types and `MakeGenericType`, so both comparer factories are overrides listed in `src/exec/overrides.md`. The step 1 plan notes this only as a reason, not as planned work.

## What to do
Let `ldtoken` and `typeof` produce a `RuntimeType` for an open generic type definition, and support `MakeGenericType` and `IsGenericTypeDefinition` over it. Then remove both comparer overrides and the rows in `overrides.md`.

## Where
`src/types/` (loading), `src/exec/reflection.ts`, `src/exec/reflection.ts` comparer overrides, `src/exec/overrides.md`.
