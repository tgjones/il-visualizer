using System;
using System.Collections.Generic;
class Foo { public int X = 5; }
class Priv { Priv() { } }
class NoCtor { public NoCtor(int a) { } }
struct S { public int A; }
struct WithCtor { public int A; public WithCtor() { A = 7; } }
abstract class Abs { }
interface I { }
class P { static T Make<T>() where T : new() => new T();
static void Main() {
  Console.WriteLine(Make<Foo>().X + " " + Make<S>().A + " " + Make<WithCtor>().A + " " + Make<List<int>>().Count + " " + Make<int>());
  Console.WriteLine(((Foo)Activator.CreateInstance(typeof(Foo))).X + " " + Activator.CreateInstance<S>().A + " " + Activator.CreateInstance(typeof(S)) + " " + Activator.CreateInstance(typeof(WithCtor)) + " " + Activator.CreateInstance(typeof(List<string>)) + " " + Activator.CreateInstance<Foo>().X + " " + (Activator.CreateInstance(typeof(int)) is int));
  foreach (var t in new[] { typeof(NoCtor), typeof(Abs), typeof(I), typeof(Priv) })
    try { Console.WriteLine(Activator.CreateInstance(t)); } catch (Exception e) { Console.WriteLine(e.GetType().Name + ": " + e.Message); }
  try { Make<Foo>(); Activator.CreateInstance(typeof(NoCtor), true); } catch (Exception e) { Console.WriteLine(e.GetType().Name + ": " + e.Message); }
}}
