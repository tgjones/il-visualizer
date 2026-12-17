using System;
using System.Collections.Generic;
using System.Linq;

record Point(int X, int Y) { public int Sum => X + Y; }
record Person(string Name, int Age);
record struct Pair(int A, string B);
record Employee(string Name, int Age, string Dept) : Person(Name, Age);
abstract record Shape;
record Circle(double R) : Shape;
record Rect(double W, double H) : Shape;
interface IAnimal { string Name { get; } }
class Dog : IAnimal { public string Name => "dog"; public int Legs = 4; }
class Fish : IAnimal { public string Name => "fish"; }

class P
{
    static IEnumerable<int> Fib(int n) { int a = 0, b = 1; for (int i = 0; i < n; i++) { yield return a; (a, b) = (b, a + b); } }
    static IEnumerable<string> Words() { yield return "x"; try { yield return "y"; } finally { Console.WriteLine("cleanup"); } yield return "z"; }
    static string Describe(object o) => o switch
    {
        null => "null",
        int i when i < 0 => "negative int",
        int i => $"int {i}",
        string { Length: 0 } => "empty string",
        string s => $"string {s}",
        Point(var x, var y) when x == y => $"diagonal {x}",
        Point { X: > 10 } => "far point",
        Point p => $"point {p}",
        int[] { Length: 3 } arr => $"triple {arr[0]}",
        IEnumerable<int> e => $"seq {e.Count()}",
        IAnimal { Name: "dog" } a => "a dog",
        IAnimal a => $"animal {a.Name}",
        _ => "other"
    };
    static double Area(Shape s) => s switch { Circle c => Math.PI * c.R * c.R, Rect(var w, var h) => w * h, _ => 0 };
    static string Grade(int s) => s switch { >= 90 => "A", >= 80 and < 90 => "B", >= 70 => "C", _ => "F" };

    static void Main()
    {
        var p = new Point(3, 4); var q = p with { Y = 10 };
        Console.WriteLine(p); Console.WriteLine(q); Console.WriteLine(p == new Point(3, 4)); Console.WriteLine(p.Equals(q)); Console.WriteLine(p.GetHashCode() == new Point(3, 4).GetHashCode()); Console.WriteLine(p.Sum);
        var (px, py) = p; Console.WriteLine(px + py);
        Console.WriteLine(new Person("Ann", 30)); Console.WriteLine(new Employee("Bob", 40, "IT")); Console.WriteLine(new Pair(1, "z")); Console.WriteLine(new Pair(1, "z") == new Pair(1, "z"));
        foreach (var o in new object[] { null, -3, 8, "", "hi", new Point(2, 2), new Point(20, 1), new Point(1, 2), new[] { 7, 8, 9 }, new List<int> { 1, 2 }, new Dog(), new Fish(), 3.5 }) Console.WriteLine(Describe(o));
        Console.WriteLine(Area(new Circle(2))); Console.WriteLine(Area(new Rect(2, 3))); Console.WriteLine(Grade(95) + Grade(85) + Grade(72) + Grade(10));
        Console.WriteLine(string.Join(",", Fib(10)));
        foreach (var w in Words()) { Console.WriteLine(w); if (w == "y") break; }
        foreach (var w in Words()) Console.Write(w); Console.WriteLine();
        // collection expressions
        int[] a = [1, 2, 3]; List<int> l = [4, 5, ..a, 6]; IEnumerable<string> e = ["a", "b"]; Span<int> sp = [9, 8, 7]; int[] empty = [];
        Console.WriteLine(string.Join(",", l) + " " + string.Join("", e) + " " + sp.Length + " " + empty.Length);
        Dictionary<string, int> d = new() { ["a"] = 1, ["b"] = 2 }; Console.WriteLine(d["b"]);
        // ranges
        var arr = new[] { 0, 1, 2, 3, 4, 5, 6, 7 }; string s = "Hello, World";
        Console.WriteLine(string.Join(",", arr[2..5]) + " " + arr[^1] + " " + string.Join(",", arr[^3..]) + " " + s[..5] + " " + s[7..] + " " + s[^5..^1]);
        Range r = 1..3; Index ix = ^2; Console.WriteLine(r + " " + ix + " " + arr[ix] + " " + arr.AsSpan(r).Length);
        // patterns
        object o2 = 42; if (o2 is int n && n > 40) Console.WriteLine("big " + n); if (o2 is not string) Console.WriteLine("not string");
        var tup = (1, "two", 3.0); var (t1, t2, t3) = tup; Console.WriteLine(tup + " " + t2 + t3 + t1);
        int[] list = [1, 2, 3]; if (list is [1, .., 3]) Console.WriteLine("list pattern"); if (list is [var first, ..var rest]) Console.WriteLine(first + " " + rest.Length);
        // decimal
        decimal m = 10.5m; m *= 3; Console.WriteLine(m + " " + m / 7 + " " + decimal.Round(m / 7, 3) + " " + (m > 31) + " " + (int)m + " " + (decimal)2.5 + " " + decimal.Negate(m) + " " + m % 4 + " " + decimal.Floor(-1.5m) + " " + 79228162514264337593543950335m);
        decimal sum = 0; for (int i = 0; i < 10; i++) sum += 0.1m; Console.WriteLine(sum == 1.0m);
        // misc
        Console.WriteLine(nameof(Point) + " " + typeof(Person).Name + " " + new Point(1, 1).GetType().FullName);
        var anon = new { A = 1, B = "x" }; Console.WriteLine(anon); Console.WriteLine(anon.Equals(new { A = 1, B = "x" }));
        string? ns = null; Console.WriteLine(ns?.Length ?? -1); int? ni = 5; Console.WriteLine(ni + 1); ns ??= "set"; Console.WriteLine(ns);
        Console.WriteLine(new[] { 3, 1, 2 }.OrderByDescending(x => x).Select(x => x * x).Sum() + " " + new[] { "a", "bb", "cc" }.GroupBy(x => x.Length).Count());
        Console.WriteLine(string.Join(",", new[] { 1, 2, 3, 4, 5, 6 }.Chunk(4).Select(c => c.Length)));
        Console.WriteLine(new[] { 5, 3, 8 }.Max() + " " + new[] { 5, 3, 8 }.Average() + " " + Enumerable.Range(1, 5).Aggregate((x, y) => x * y) + " " + new[] { 1, 2, 3 }.Zip(new[] { "a", "b" }).Count());
        Span<int> stack = stackalloc int[4]; for (int i = 0; i < 4; i++) stack[i] = i * i; Console.WriteLine(stack[3]);
        Console.WriteLine(((Func<int, int>)(x => x + 1))(4)); local(); void local() => Console.WriteLine("local"); static int Twice(int x) => x * 2; Console.WriteLine(Twice(4));
        var (min, max) = (arr.Min(), arr.Max()); Console.WriteLine(min + max);
        using var disp = new D(); Console.WriteLine("end");
    }
}
class D : IDisposable { public void Dispose() => Console.WriteLine("disposed"); }
