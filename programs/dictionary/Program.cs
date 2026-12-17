using System;
using System.Collections.Generic;

var d = new Dictionary<string, int>();
string[] words = { "one", "two", "three", "two", "one", "two" };
foreach (var w in words) d[w] = d.TryGetValue(w, out var c) ? c + 1 : 1;
foreach (var kv in d) Console.WriteLine(kv.Key + "=" + kv.Value);
Console.WriteLine(d.ContainsKey("three"));
d.Remove("one");
Console.WriteLine(d.Count);

var squares = new Dictionary<int, long>();
for (int i = 0; i < 100; i++) squares[i] = (long)i * i;
long total = 0;
foreach (var v in squares.Values) total += v;
Console.WriteLine(total);

var sd = new SortedDictionary<string, int> { ["z"] = 1, ["a"] = 2, ["m"] = 3 };
foreach (var kv in sd) Console.Write(kv.Key + kv.Value + " ");
Console.WriteLine();
return d.Count;
