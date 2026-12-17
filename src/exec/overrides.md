# Overrides

The interpreter runs the real IL of the libraries. It replaces a method that has IL only when that IL cannot work here
because it depends on the internals of the real runtime. Each replacement is listed here with its reason, and
`test/exec.overrides.test.ts` checks that this list and the code agree.

Methods that have no IL at all (internal calls, P/Invokes) and JIT intrinsics (`Unsafe`, `Interlocked`) are not
overrides: they are the normal case, and they are written in `natives.ts` and `intrinsics.ts`.

| Method                                                                      | Reason                                                                                                           | Plan                                                                              |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `System.Collections.Generic.ComparerHelpers::CreateDefaultEqualityComparer` | The real code picks the comparer class by reflection over `typeof(T)` (`MakeGenericType` of open generic types). | Blocked: the type system cannot load open generic types (`typeof(IEquatable<>)`). |
| `System.Collections.Generic.ComparerHelpers::CreateDefaultComparer`         | The same.                                                                                                        | The same.                                                                         |
