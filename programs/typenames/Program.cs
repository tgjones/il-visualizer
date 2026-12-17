using System;
using System.Collections.Generic;
// Type names as the runtime writes them: Name, FullName (with the assemblies of type arguments), ToString, Namespace.
class Foo { public class Inner { } }
struct S { }
enum E { A }
class P { static void Main() {
  foreach (var t in new[] { typeof(Foo), typeof(Foo.Inner), typeof(S), typeof(E), typeof(int), typeof(string), typeof(int[]), typeof(int[,]), typeof(int[][]), typeof(List<int>), typeof(Dictionary<string, List<Foo>>), typeof(int?), typeof(IEnumerable<int>), typeof(Action<int>), typeof(object), typeof(P), typeof((int, string)), typeof(List<int[]>), typeof(List<Foo.Inner>) })
    Console.WriteLine(t.Name + " | " + t.FullName + " | " + t.Namespace + " | " + t + " | " + t.IsGenericType + " " + t.IsArray + " " + t.IsValueType + " " + t.IsEnum + " " + t.IsNested + " " + (t.DeclaringType?.Name ?? "-"));
  Console.WriteLine(new Foo().GetType().Name + " " + new List<string>().GetType().FullName.Length);
  try { object o = "s"; int i = (int)o; } catch (Exception e) { Console.WriteLine(e.GetType().FullName + ": " + e.Message); }
}}
