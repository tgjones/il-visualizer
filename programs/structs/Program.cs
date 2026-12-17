using System;
using System.Collections.Generic;
// Structs without their own Equals or GetHashCode, used as keys: the bytes of the struct or its first field decide.
struct K { public int V; public int W; }
struct Pad { public byte A; public int B; }
struct F { public double D; }
struct R { public string S; public int N; }
struct Nest { public K In; public string T; }
struct Empty { }
enum E { A, B }
class P { static void Main() {
  var d = new Dictionary<K, string> { [new K { V = 1, W = 2 }] = "a" }; Console.WriteLine(d[new K { V = 1, W = 2 }] + " " + d.ContainsKey(new K { V = 1, W = 3 }));
  Console.WriteLine(new Pad { A = 1, B = 2 }.GetHashCode() == new Pad { A = 1, B = 2 }.GetHashCode());
  Console.WriteLine(new F { D = 1.5 }.GetHashCode() == new F { D = 1.5 }.GetHashCode());
  Console.WriteLine(new K { V = 1 }.GetHashCode() == new K { V = 1 }.GetHashCode());
  Console.WriteLine(new R { S = "x", N = 1 }.GetHashCode() == new R { S = "x", N = 2 }.GetHashCode());
  Console.WriteLine(new Empty().Equals(new Empty()) + " " + new Empty().GetHashCode().GetType().Name + " " + (new Nest { In = new K { V = 1 }, T = "t" }.GetHashCode() == new Nest { In = new K { V = 1 }, T = "u" }.GetHashCode()));
  Console.WriteLine(((object)E.A).GetHashCode() + " " + ((object)E.B).Equals(E.B) + " " + ((object)1).Equals(1) + " " + ((ValueType)new K { V = 3 }).Equals(new K { V = 3 }));
  var st = new Dictionary<(int, int), int> { [(1, 2)] = 3 }; Console.WriteLine(st[(1, 2)]);
  var o = new object(); Console.WriteLine(o.GetHashCode() == o.GetHashCode());
}}
