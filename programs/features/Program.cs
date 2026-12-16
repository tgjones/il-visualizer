using System;
using System.Collections;
using System.Collections.Generic;

// Instruction groups that the other programs touch lightly: try/finally on the normal path, function pointers,
// virtual delegates, Nullable<T>, static constructors, large structs, ref locals and returns, variance, boxed struct
// calls, checked arithmetic and string indexing. Exit code only.
class Base { public virtual int V() => 1; public int W() => V() * 10; }
class Derived : Base { public override int V() => 2; }

struct Disposable : IDisposable
{
    public static int Disposed;
    public int Id;
    public void Dispose() { Disposed += 100 + Id; }
}

struct Wide
{
    public long A, B, C;
    public string Name;
    public Inner In;
    public Wide(long a, string name) { A = a; B = a * 2; C = a * 3; Name = name; In = new Inner { X = (int)a, Y = (int)a + 1 }; }
}

struct Inner { public int X, Y; }

interface IProducer<out T> { T Make(); }
class StringProducer : IProducer<string> { public string Make() => "producer"; }

class Ordered
{
    public static int Log = 0;
    public static int Value = Note(1, 1);
    static Ordered() { Log = Log * 10 + 2; Value += Note(3, 10); }
    public Ordered() { Log = Log * 10 + 4; }
    public static void Touch() { Log = Log * 10 + 5; }
    static int Note(int digit, int v) { Log = Log * 10 + digit; return v; }
}

class Lazy2 { public static readonly int X = 5; }

class Counter : IEnumerable<int>
{
    public int Limit;
    public IEnumerator<int> GetEnumerator() => new Enumerator(Limit);
    IEnumerator IEnumerable.GetEnumerator() => GetEnumerator();
    class Enumerator : IEnumerator<int>
    {
        int i = -1, limit;
        public Enumerator(int limit) { this.limit = limit; }
        public int Current => i;
        object IEnumerator.Current => i;
        public bool MoveNext() => ++i < limit;
        public void Reset() { i = -1; }
        public static int Disposals;
        public void Dispose() { Disposals++; }
    }
    public static int Disposals => Enumerator.Disposals;
}

static unsafe class Program
{
    static int finallyRuns;

    static int Twice(int x) => x * 2;

    static int TryReturn()
    {
        try { return 1; }
        finally { finallyRuns += 10; }
    }

    static int Nested(int n)
    {
        int sum = 0;
        for (int i = 0; i < n; i++)
        {
            try
            {
                try { if (i % 2 == 0) continue; sum += i; }
                finally { finallyRuns += 1; }
            }
            finally { finallyRuns += 100; }
        }
        return sum;
    }

    static ref int Find(int[] a, int v)
    {
        for (int i = 0; i < a.Length; i++) if (a[i] == v) return ref a[i];
        throw new InvalidOperationException();
    }

    static Wide Echo(Wide w) { w.A += 1; return w; }

    static int Sum(params int[] xs) { int s = 0; foreach (var x in xs) s += x; return s; }

    static int Checked(int a, int b) { checked { return a + b * 2; } }

    static T Gen<T>(T v) where T : struct => v;

    static int Main()
    {
        int sum = 0;

        sum += TryReturn() + finallyRuns;
        sum += Nested(6) + finallyRuns;
        int disposals = 0;
        using (var d = new Disposable { Id = 3 }) { disposals++; }
        sum += Disposable.Disposed + disposals;
        var counter = new Counter { Limit = 5 };
        foreach (var x in counter) sum += x;
        sum += Counter.Disposals * 1000;

        delegate*<int, int> fp = &Twice;
        sum += fp(21);

        Base b = new Derived();
        Func<int> viaVirtual = b.V;
        sum += viaVirtual() + b.W();
        Func<int> nonVirtual = new Base().V;
        sum += nonVirtual();

        int? a = 5, none = null;
        sum += a.Value + (none ?? 7) + (a + 1).GetValueOrDefault() + (none.HasValue ? 1000 : 0);
        object boxed = a;
        sum += boxed is int ? 20 : 2000;
        object boxedNone = none;
        sum += boxedNone == null ? 30 : 3000;
        int? back = (int?)boxed;
        sum += back == 5 ? 40 : 4000;

        sum += Ordered.Log;                  // the static constructor ran before this field was read
        Ordered.Touch();
        new Ordered();
        sum += Ordered.Value + Ordered.Log;
        sum += Lazy2.X;

        var w = new Wide(10, "ten");
        var w2 = Echo(w);
        sum += (int)(w.A + w2.A + w2.B + w2.C) + w2.Name.Length + w2.In.Y;
        var ws = new Wide[3];
        ws[1] = w2;
        ws[2] = ws[1];
        ws[2].In.X = 99;
        sum += ws[1].In.X + ws[2].In.X + ws[0].Name?.Length ?? 500;

        var nums = new[] { 4, 8, 15, 16, 23, 42 };
        ref int slot = ref Find(nums, 15);
        slot = 150;
        ref int at = ref nums[0];
        at += 1;
        sum += nums[2] + nums[0] + Sum() + Sum(1, 2, 3);

        IProducer<object> producer = new StringProducer();
        sum += ((string)producer.Make()).Length;
        IComparable ic = 7;
        sum += ic.CompareTo(7) + ic.CompareTo(3);
        IDisposable asInterface = new Disposable { Id = 1 };
        asInterface.Dispose();
        sum += Disposable.Disposed;

        sum += Checked(100, 20);
        int big = int.MaxValue;
        sum += unchecked(big + 2) < 0 ? 7 : 700;

        string s = "hello";
        sum += s[1] + s.Length + (s[4] == 'o' ? 1 : 100);
        sum += Gen(5) + Gen<long>(7) > 10 ? 1 : 100;
        int total = 0;
        for (int i = 0; i < 3000; i++) { total += i ^ (i >> 3); total &= 0xFFFFF; }
        sum += total;
        return sum & 0xFF;
    }
}
