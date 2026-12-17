---
title: "Compare structs that hold references, floats or padding in ValueType.Equals"
kind: gap
status: pending
created: 2026-12-17
summary: "ValueType.Equals on a struct that is not bit-comparable calls FieldInfo.GetValue through reflection, which stops the run, so such structs cannot be dictionary keys or compared with Equals."
---

## Why
Found in the M6 audit with `programs/structs`: `new HashSet<Pad>{...}.Contains(...)` (struct `{ byte A; int B; }`) and structs with a `string` or `double` field and no `Equals` of their own stop with "Reflection over members is not supported: ... System.ValueType::Equals". `GetHashCode` works now (`ValueType_GetHashCodeStrategy`), `Equals` does not.

## What to do
Override `System.ValueType::Equals` (or answer `FieldInfo.GetValue` for fields of structs) so it compares the fields: references with `Equals`, floating point as `double.Equals` does, nested structs recursively. Add the cases to `programs/structs`.

## Where
`src/exec/reflection.ts` (value types section), `programs/structs/Program.cs`.
