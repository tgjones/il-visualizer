# Overrides

The interpreter runs the real IL of the libraries. It replaces a method that has IL only when that IL cannot work here
because it depends on the internals of the real runtime. Each replacement is listed here with its reason, and
`test/exec.overrides.test.ts` checks that this list and the code agree.

Methods that have no IL at all (internal calls, P/Invokes) and JIT intrinsics (`Unsafe`, `Interlocked`) are not
overrides: they are the normal case, and they are written in `natives.ts` and `intrinsics.ts`.

| Method                                                                      | Reason                                                                                                                                       | Plan                                                   |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| `System.Object::GetType`                                                    | The real code reads the `MethodTable` of the object. The result is the `RuntimeType` object that the interpreter keeps for each loaded type. | Stays: type objects are ours.                          |
| `System.Runtime.CompilerServices.RuntimeHelpers::InitializeArray`           | The real code reads the field info of the runtime to find the data.                                                                          | Stays.                                                 |
| `System.Runtime.CompilerServices.RuntimeHelpers::GetSpanDataFrom`           | The real code reads the field info of the runtime to find the data.                                                                          | Stays.                                                 |
| `System.RuntimeTypeHandle::CanCastTo`                                       | The real code compares the type handles of two `RuntimeType` objects through the runtime's cast cache.                                       | Stays.                                                 |
| `System.RuntimeTypeHandle::CreateInstanceForAnotherGenericParameter`        | The real code asks the runtime to build and instantiate a generic type through a QCall.                                                      | Stays.                                                 |
| `System.Collections.Generic.ComparerHelpers::CreateDefaultEqualityComparer` | The real code picks the comparer class by reflection over `typeof(T)` (`MakeGenericType` of open generic types).                             | Stays; the same choices are made from the loaded type. |
| `System.Collections.Generic.ComparerHelpers::CreateDefaultComparer`         | The same.                                                                                                                                    | The same.                                              |
| `System.GC::SuppressFinalize`                                               | The real code reads the `MethodTable` flags of the object. There are no finalizers.                                                          | Stays until finalizers exist.                          |
| `System.GC::ReRegisterForFinalize`                                          | The same.                                                                                                                                    | The same.                                              |
