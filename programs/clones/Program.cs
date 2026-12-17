using System;
using System.Collections.Generic;
// MemberwiseClone, Object.GetType and GC calls on their real code.
class Foo : ICloneable { public int X = 5; public string N = "n"; public object Clone() => MemberwiseClone(); }
struct S { public int A; }
class P { static void Main() {
  var f = new Foo(); var g = (Foo)f.Clone(); g.X = 6; Console.WriteLine(f.X + " " + g.X + " " + (f.N == g.N) + " " + ReferenceEquals(f, g));
  var a = new[] { 1, 2, 3 }; var b = (int[])a.Clone(); b[0] = 9; Console.WriteLine(a[0] + " " + b[0] + " " + b.Length);
  var m = new int[2, 3]; m[1, 2] = 7; var m2 = (int[,])m.Clone(); Console.WriteLine(m2[1, 2] + " " + m2.GetLength(1));
  var sa = new[] { "a", "b" }; var sb = (string[])sa.Clone(); Console.WriteLine(sb[1]);
  Console.WriteLine(f.GetType().Name + " " + ((object)3).GetType() + " " + a.GetType() + " " + typeof(List<int>).GetType() + " " + new S().GetType().Name + " " + ((object)new S()).GetType().FullName + " " + "s".GetType().Name + " " + (f.GetType() == typeof(Foo)));
  try { object o = null; o.GetType(); } catch (NullReferenceException) { Console.WriteLine("nre"); }
  GC.SuppressFinalize(f); GC.ReRegisterForFinalize(f); GC.SuppressFinalize(a); GC.SuppressFinalize("s");
  GC.Collect(); Console.WriteLine(GC.GetTotalMemory(false) > 0);
}}
