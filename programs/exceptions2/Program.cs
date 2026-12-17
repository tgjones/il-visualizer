using System;
using System.Collections.Generic;
using System.Linq;

// More exception paths: throw null, a filter that throws, exceptions crossing delegates and library callbacks, loops with
// break and continue in try/finally, a throwing Dispose, deep stacks, and static constructors run by the library.
class Res : IDisposable
{
    string name; bool fail;
    public Res(string name, bool fail = false) { this.name = name; this.fail = fail; }
    public void Dispose()
    {
        Console.WriteLine("dispose " + name);
        if (fail) throw new InvalidOperationException("dispose " + name);
    }
}

struct Pair : IDisposable
{
    public int Id;
    public void Dispose() { Console.WriteLine("pair " + Id); }
}

class Staticky
{
    public static readonly List<int> Items = Build();
    static List<int> Build() { throw new ApplicationException("static"); }
}

class Program
{
    static void Show(string label, Action a)
    {
        try { a(); Console.WriteLine(label + ": no exception"); }
        catch (Exception e) { Console.WriteLine(label + ": " + e.GetType().Name + ": " + e.Message); }
    }

    static bool Boom() { throw new Exception("filter boom"); }

    static int Deep(int n)
    {
        if (n == 0) throw new Exception("deep");
        try { return Deep(n - 1) + 1; }
        finally { if (n % 2500 == 0) Console.WriteLine("unwind " + n); }
    }

    static void Main()
    {
        Show("throw null", () => { Exception e = null; throw e; });
        Show("filter throws", () =>
        {
            try { throw new Exception("one"); }
            catch (Exception) when (Boom()) { Console.WriteLine("not here"); }
        });
        Show("multicast", () =>
        {
            Action a = () => Console.WriteLine("first");
            a += () => throw new InvalidOperationException("second fails");
            a += () => Console.WriteLine("third");
            a();
        });
        Show("sort comparer", () => new List<int> { 3, 1, 2 }.Sort((x, y) => throw new Exception("compare")));
        Show("lazy linq", () =>
        {
            var q = new[] { 1, 2, 0 }.Select(x => 10 / x);
            Console.WriteLine("built");
            foreach (var v in q) Console.WriteLine(v);
        });
        Show("deep", () => Console.WriteLine(Deep(10000)));
        Show("dispose throws", () =>
        {
            using var a = new Res("a");
            using var b = new Res("b", true);
            throw new Exception("body");
        });
        Show("dispose only", () => { using var b = new Res("c", true); });
        Show("struct dispose", () => { using var p = new Pair { Id = 3 }; throw new Exception("pair body"); });
        Show("static ctor", () => Console.WriteLine(Staticky.Items.Count));
        Show("static ctor again", () => Console.WriteLine(Staticky.Items.Count));
        Show("null guard", () => ArgumentNullException.ThrowIfNull((object)null, "thing"));
        Show("convert", () => Console.WriteLine(Convert.ToInt32("x1")));
        Show("int overflow parse", () => Console.WriteLine(int.Parse("99999999999")));
        Show("array copy", () => Array.Copy(new int[2], new int[1], 2));
        Show("format", () => Console.WriteLine(string.Format("{0} {2}", 1, 2)));
        Show("enumerator", () => { var e = new List<int>().GetEnumerator(); Console.WriteLine(e.Current); });
        Show("dictionary add", () => { var d = new Dictionary<int, int>(); d.Add(1, 1); d.Add(1, 2); });
        Show("stack", () => new Stack<int>().Pop());
        Show("queue", () => new Queue<int>().Dequeue());
        Show("cast to interface", () => { object o = "s"; Console.WriteLine(((IDisposable)o).GetType()); });
        Show("sequence", () => Console.WriteLine(new[] { 1, 2 }.Single()));

        int sum = 0;
        for (int i = 0; i < 6; i++)
        {
            try
            {
                if (i == 1) continue;
                if (i == 4) break;
                if (i == 2) throw new Exception("two");
                sum += i;
            }
            catch (Exception) { sum += 100; }
            finally { sum += 1000; }
        }
        Console.WriteLine("sum " + sum);

        try
        {
            try { throw new Exception("a"); }
            catch (Exception e) when (e.Message == "a")
            {
                try { throw new Exception("b"); }
                catch (Exception e2) { Console.WriteLine("inner " + e2.Message); }
                throw;
            }
        }
        catch (Exception e) { Console.WriteLine("outer " + e.Message); }

        Exception saved = null;
        try { throw new Exception("kept"); } catch (Exception e) { saved = e; }
        try { throw saved; } catch (Exception e) { Console.WriteLine("again " + e.Message + " " + ReferenceEquals(e, saved)); }
        Environment.Exit(sum % 256);
    }
}
