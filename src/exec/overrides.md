# Overrides

The interpreter runs the real IL of the libraries. It replaces a method that has IL only when that IL cannot work here
because it depends on the internals of the real runtime. Each replacement is listed here with its reason, and
`test/exec.overrides.test.ts` checks that this list and the code agree.

Methods that have no IL at all (internal calls, P/Invokes) and JIT intrinsics (`Unsafe`, `Interlocked`) are not
overrides: they are the normal case, and they are written in `natives.ts` and `intrinsics.ts`.

| Method                                                            | Reason                                                                                                                                                                                                      | Plan                                               |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------- |
| `System.Object::GetType`                                          | The real code reads the `MethodTable` of the object. The result is the `RuntimeType` object that the interpreter keeps for each loaded type.                                                                | Stays: type objects are ours (M4).                 |
| `System.Runtime.CompilerServices.RuntimeHelpers::InitializeArray` | The real code reads the field info and the `MethodTable` of the runtime to find the data.                                                                                                                   | Stays.                                             |
| `System.Delegate::CombineImpl`                                    | The real code builds the invocation list with spans, `Unsafe` and `RuntimeHelpers.GetMethodTable`. The result has the layout the real code uses (`_helperObject` is a `Wrapper[]`, `_extraData` the count). | Try the real IL at M4 and remove this if it works. |
| `System.Delegate::RemoveImpl`                                     | The same.                                                                                                                                                                                                   | The same.                                          |
