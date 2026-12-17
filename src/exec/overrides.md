# Overrides

The interpreter runs the real IL of the libraries. It replaces a method that has IL only when that IL cannot work here
because it depends on the internals of the real runtime. Each replacement is listed here with its reason, and
`test/exec.overrides.test.ts` checks that this list and the code agree.

Methods that have no IL at all (internal calls, P/Invokes) and JIT intrinsics (`Unsafe`, `Interlocked`) are not
overrides: they are the normal case, and they are written in `natives.ts` and `intrinsics.ts`.

| Method                                                                      | Reason                                                                                                           | Plan                                                                              |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------- |

No method is replaced at the moment.
