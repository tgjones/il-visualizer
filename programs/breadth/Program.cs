using System;
using System.Collections.Generic;
using System.Linq;
using System.Numerics;
using System.Text;

interface IShape { double Area { get; } static abstract string Kind { get; } }
struct Sq : IShape { public double S; public double Area => S * S; public static string Kind => "square"; }
static class Ext { public static string Twice(this string s) => s + s; public static T Sum2<T>(this IEnumerable<T> xs) where T : INumber<T> { T acc = T.Zero; foreach (var x in xs) acc += x; return acc; } }
class Node<T> where T : IComparable<T> { public T Val; public Node<T> L, R; public void Add(T v) { if (v.CompareTo(Val) < 0) { L ??= new Node<T> { Val = v }; } else { R ??= new Node<T> { Val = v }; } } }
ref struct Buf { public Span<int> S; public Buf(Span<int> s) { S = s; } public int Total() { int t = 0; foreach (var x in S) t += x; return t; } }
class Animal : IComparable<Animal> { public string Name; public int CompareTo(Animal o) => string.Compare(Name, o.Name, StringComparison.Ordinal); public override string ToString() => Name; }
delegate int Op(int a, int b);
class P
{
    static int Sum(params int[] xs) => xs.Sum();
    static string Opt(int a, int b = 2, string c = "z") => $"{a}{b}{c}";
    static T Max<T>(T a, T b) where T : IComparable<T> => a.CompareTo(b) >= 0 ? a : b;
    static string Kind<T>() where T : IShape => T.Kind;
    static void Main()
    {
        Console.WriteLine(Kind<Sq>() + " " + new Sq { S = 3 }.Area + " " + "ab".Twice() + " " + new[] { 1, 2, 3 }.Sum2() + " " + new[] { 1.5, 2.5 }.Sum2());
        Console.WriteLine(Sum(1, 2, 3) + " " + Opt(1) + " " + Opt(1, c: "q") + " " + Max("a", "b") + " " + Max(3, 2));
        var st = new Stack<int>(); st.Push(1); st.Push(2); var q = new Queue<string>(); q.Enqueue("a"); q.Enqueue("b"); var hs = new HashSet<int> { 3, 1, 3, 2 }; var sd = new SortedDictionary<string, int> { ["b"] = 2, ["a"] = 1 }; var ll = new LinkedList<int>(new[] { 1, 2, 3 }); var sl = new SortedList<int, string> { [2] = "x", [1] = "y" };
        Console.WriteLine(st.Pop() + " " + q.Dequeue() + " " + hs.Count + " " + string.Join(",", sd) + " " + ll.Last.Value + " " + string.Join(",", sl.Keys) + " " + string.Join(",", hs.OrderBy(x => x)));
        var pq = new PriorityQueue<string, int>(); pq.Enqueue("lo", 5); pq.Enqueue("hi", 1); Console.WriteLine(pq.Dequeue());
        var animals = new List<Animal> { new() { Name = "cat" }, new() { Name = "ant" }, new() { Name = "bee" } }; animals.Sort(); Console.WriteLine(string.Join(",", animals));
        animals.Sort((a, b) => b.Name.Length.CompareTo(a.Name.Length)); Array.Sort(new[] { 3, 1, 2 }, (a, b) => b - a);
        Console.WriteLine(string.Join(",", new[] { "b", "A", "c" }.OrderBy(x => x, StringComparer.OrdinalIgnoreCase)));
        Console.WriteLine(new BigInteger(123456789) * 987654321 + " " + BigInteger.Parse("123456789012345678901234567890") % 97 + " " + BigInteger.Pow(2, 100) + " " + (new BigInteger(10) / 3) + " " + new BigInteger(-5).Sign);
        Console.WriteLine(new Complex(1, 2) * new Complex(3, 4)); Console.WriteLine(new Vector3(1, 2, 3).Length()); Console.WriteLine(Vector<int>.Count > 0);
        var t1 = (1, "a"); var t2 = (1, "a"); Console.WriteLine(t1 == t2); Console.WriteLine(t1.CompareTo((2, "a"))); Console.WriteLine(Tuple.Create(1, 2).Item2);
        Span<int> data = stackalloc int[] { 1, 2, 3, 4 }; Console.WriteLine(new Buf(data).Total() + " " + data.Slice(1, 2).ToArray().Length + " " + data.IndexOf(3) + " " + MemoryExtensions.SequenceEqual(data, new[] { 1, 2, 3, 4 }));
        string text = "The quick brown fox"; Console.WriteLine(string.Join("|", text.Split(' ', StringSplitOptions.RemoveEmptyEntries)) + " " + text.Contains("quick") + " " + text.StartsWith("The") + " " + text.Substring(4, 5) + " " + text.LastIndexOf('o') + " " + text.ToCharArray().Count(char.IsUpper) + " " + string.Concat(text.Reverse()));
        Console.WriteLine(text.Normalize() + " " + string.IsNullOrWhiteSpace("  ") + " " + "a-b".Replace("-", "+") + " " + "x".PadRight(3, '.') + "|" + "abc"[1] + " " + "ß".ToUpperInvariant() + " " + char.ConvertFromUtf32(0x1F600).Length + " " + Encoding.UTF8.GetBytes("héllo").Length + " " + Encoding.UTF8.GetString(new byte[] { 104, 105 }));
        Op add = (a, b) => a + b; Op mul = (a, b) => a * b; Op both = add + mul; Console.WriteLine(both(3, 4) + " " + both.GetInvocationList().Length);
        Func<int, Func<int, int>> curry = a => b => a * b; Console.WriteLine(curry(3)(4)); Action<string> pr = Console.WriteLine; pr("action");
        var lookup = new[] { "apple", "avocado", "banana" }.ToLookup(s => s[0]); Console.WriteLine(lookup['a'].Count() + " " + string.Join(",", new[] { 1, 2, 3, 4 }.Where(x => x % 2 == 0).Select(x => x * x)) + " " + new[] { 3, 1, 2 }.OrderBy(x => x).First() + " " + new[] { 1, 2, 3 }.SelectMany(x => new[] { x, x }).Count() + " " + string.Join(",", new[] { 1, 2, 3 }.Skip(1).Take(5).Reverse()) + " " + new[] { 1, 2, 2, 3 }.Distinct().Count() + " " + new[] { 1, 2 }.Concat(new[] { 3 }).Contains(3) + " " + new[] { 1, 2, 3 }.All(x => x > 0) + " " + new[] { "a", "b" }.Zip(new[] { 1, 2 }, (s, n) => s + n).Last());
        Console.WriteLine(string.Join(",", Enumerable.Range(0, 20).Where(i => i % 3 == 0).Select(i => i.ToString("D2")).Take(4)) + " " + Enumerable.Repeat("x", 3).Aggregate((a, b) => a + b) + " " + new[] { 1, 5, 3 }.MaxBy(x => -x) + " " + string.Join(",", new[] { "bb", "a", "ccc" }.OrderBy(s => s.Length).ThenBy(s => s)) + " " + new[] { 1, 2, 3, 4, 5 }.Sum(x => x * 0.5));
        object boxed = 42; Console.WriteLine((int)boxed + " " + boxed.GetType().Name + " " + (boxed is IComparable) + " " + boxed.Equals(42) + " " + ((object)3.5).ToString() + " " + ((IFormattable)1234.5).ToString("N1", null));
        try { checked { int big = int.MaxValue; big++; } } catch (OverflowException e) { Console.WriteLine(e.GetType().Name); }
        try { Console.WriteLine(int.Parse("zz")); } catch (FormatException e) { Console.WriteLine(e.Message); }
        try { Console.WriteLine(new Dictionary<int, int>()[5]); } catch (KeyNotFoundException e) { Console.WriteLine(e.Message); }
        try { ((object)"s" as IDisposable).Dispose(); } catch (NullReferenceException) { Console.WriteLine("nre"); }
        try { var z = new int[2]; z[Index(2)] = 1; } catch (IndexOutOfRangeException e) { Console.WriteLine(e.Message); }
        try { Console.WriteLine(Convert.ToInt32("12x")); } catch (Exception e) { Console.WriteLine(e.GetType().Name + ": " + e.Message); }
        try { Console.WriteLine(DateTime.Parse("not a date")); } catch (FormatException e) { Console.WriteLine(e.GetType().Name); }
        Console.WriteLine(Environment.GetCommandLineArgs().Length + " " + (Environment.GetEnvironmentVariable("NOPE") ?? "null"));
        Console.Error.WriteLine("to stderr"); Console.Out.Flush(); Console.Write('c'); Console.Write(1.5f); Console.Write(true); Console.WriteLine(); Console.WriteLine("{0,5}|{1,-5}|{2:D3}", 1, 2, 3);
        GC.Collect(); Console.WriteLine(GC.GetTotalMemory(false) > 0); Console.WriteLine(GC.CollectionCount(0) >= 0);
    }
    static int Index(int i) => i;
}
