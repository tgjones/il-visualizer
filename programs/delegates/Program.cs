using System;
// Delegates, lambdas, closures, events, multicast and generics over delegates. Exit code only.
delegate int BinOp(int a, int b);
delegate void Visitor(int x);

class Counter
{
    public int Total;
    public event Visitor Visited;
    public void Add(int x) { Total += x; }
    public void Twice(int x) { Total += 2 * x; }
    public static int Static(int x) => x * 3;
    public void Visit(int x) { Visited?.Invoke(x); }
}

static class Ext
{
    public static int Times(this Counter c, int y) => c.Total * y;
}

static class Program
{
    static int Apply(BinOp f, int a, int b) => f(a, b);
    static int Sub(int a, int b) => a - b;

    static Func<int, int> Adder(int n) => x => x + n;

    static Func<int> CounterFactory()
    {
        int c = 0;
        return () => ++c;
    }

    static T Fold<T>(T[] items, T seed, Func<T, T, T> f)
    {
        T acc = seed;
        foreach (var i in items) acc = f(acc, i);
        return acc;
    }

    static int Main()
    {
        int sum = 0;
        BinOp add = (a, b) => a + b;
        BinOp mul = (a, b) => a * b;
        sum += Apply(add, 3, 4) + Apply(mul, 3, 4) + Apply(Sub, 10, 3);
        sum += add(1, 2);

        var c = new Counter();
        Visitor v = c.Add;
        v(5);
        v += c.Twice;
        v(10);               // Add 10, Twice 20
        sum += c.Total;
        v -= c.Add;
        v(1);
        sum += c.Total;
        Func<int, int> st = Counter.Static;
        sum += st(7);

        var add5 = Adder(5);
        var add9 = Adder(9);
        sum += add5(1) + add9(1);
        var next = CounterFactory();
        next(); next();
        sum += next();

        int local = 0;
        Action bump = () => local += 10;
        bump(); bump();
        sum += local;

        sum += Fold(new[] { 1, 2, 3, 4 }, 0, (acc, x) => acc + x * x);
        sum += Fold(new[] { 2L, 3L, 4L }, 1L, (acc, x) => acc * x) > 20 ? 1 : 0;

        c.Visited += x => sum += x;
        c.Visited += x => sum += x * 2;
        c.Visit(4);
        c.Visit(1);

        Func<int, int> times = c.Times;
        sum += times(2);

        Action nothing = null;
        sum += nothing == null ? 1 : 100;
        nothing += () => sum += 1000;
        nothing();
        Func<int, int, int> combined = (a, b) => a;
        combined += (a, b) => b;
        sum += combined(8, 9);     // the last result wins

        Func<int, int> fact = null;
        fact = n => n <= 1 ? 1 : n * fact(n - 1);
        sum += fact(5);
        return sum & 0xFF;
    }
}
