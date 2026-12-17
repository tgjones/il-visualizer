using System;
using System.Collections.Generic;
// Structs without their own Equals or GetHashCode, used as keys: the bytes of the struct or its first field decide.
struct K { public int V; public int W; }
struct Pad { public byte A; public int B; }
struct F { public double D; }
struct R { public string S; public int N; }
struct Nest { public K In; public string T; }
struct Empty { }
struct Mixed { public double D; public string S; public Nest N; }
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
  // Equals on structs that are not bit-comparable: padding, references, floating point, nested structs.
  var hp = new HashSet<Pad> { new Pad { A = 1, B = 2 } }; Console.WriteLine(hp.Contains(new Pad { A = 1, B = 2 }) + " " + hp.Contains(new Pad { A = 1, B = 3 }));
  Console.WriteLine(new R { S = "x" + 1, N = 1 }.Equals(new R { S = "x1", N = 1 }) + " " + new R { S = "x", N = 1 }.Equals(new R { S = "y", N = 1 }) + " " + new R { N = 1 }.Equals(new R { N = 1 }) + " " + new R { N = 1 }.Equals(new R { S = "y", N = 1 }));
  Console.WriteLine(new F { D = double.NaN }.Equals(new F { D = double.NaN }) + " " + new F { D = 0.0 }.Equals(new F { D = -0.0 }) + " " + new F { D = 1.5 }.Equals(new F { D = 2.5 }));
  Console.WriteLine(new Mixed { D = 1, S = "a", N = new Nest { In = new K { V = 1 }, T = "t" } }.Equals(new Mixed { D = 1, S = "a", N = new Nest { In = new K { V = 1 }, T = "t" } }) + " " + new Mixed { D = 1, N = new Nest { T = "t" } }.Equals(new Mixed { D = 1, N = new Nest { T = "u" } }) + " " + new Pad().Equals(new F()));
  var dr = new Dictionary<R, int> { [new R { S = "k", N = 1 }] = 7 }; Console.WriteLine(dr[new R { S = "k", N = 1 }]);
  var o = new object(); Console.WriteLine(o.GetHashCode() == o.GetHashCode());
}}
