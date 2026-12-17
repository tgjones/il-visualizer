using System;
using System.Collections.Generic;
using System.Linq;

// Exceptions: the two passes (filters run before finally blocks), nested handlers, rethrow, the exceptions that the
// runtime raises, and exceptions from library code. Messages are compared, stack traces are not printed.
class AppException : Exception
{
    public int Code;
    public AppException(string message, int code) : base(message) { Code = code; }
}

class Base { }
class Other : Base { }
struct Pt { public int X; }

class Disposer : IDisposable
{
    string name;
    public Disposer(string name) { this.name = name; }
    public void Dispose() { Console.WriteLine("dispose " + name); }
}

class Program
{
    static int depth;

    static void Show(string label, Action a)
    {
        try { a(); Console.WriteLine(label + ": no exception"); }
        catch (Exception e) { Console.WriteLine(label + ": " + e.GetType().FullName + ": " + e.Message); }
    }

    static bool Log(string s) { Console.WriteLine("filter " + s); return true; }
    static bool No(string s) { Console.WriteLine("filter " + s); return false; }

    static void Order()
    {
        try
        {
            try
            {
                try { throw new InvalidOperationException("first"); }
                finally { Console.WriteLine("inner finally"); }
            }
            catch (InvalidOperationException e) when (No("a " + e.Message))
            {
                Console.WriteLine("not reached");
            }
            finally { Console.WriteLine("middle finally"); }
        }
        catch (Exception e) when (Log("b " + e.Message))
        {
            Console.WriteLine("caught " + e.Message);
        }
        finally { Console.WriteLine("outer finally"); }
    }

    static int Rethrow()
    {
        try
        {
            try { throw new AppException("deep", 7); }
            catch (AppException e) { Console.WriteLine("rethrowing " + e.Code); throw; }
        }
        catch (AppException e) { return e.Code; }
    }

    static int Wrap()
    {
        try
        {
            try { int[] a = new int[1]; a[2] = 1; }
            catch (IndexOutOfRangeException e) { throw new AppException("wrapped", 9) ; }
        }
        catch (AppException e) { return e.Code + 1; }
        return 0;
    }

    static int FinallyReturn()
    {
        int x = 1;
        try { return x; }
        finally { x = 5; Console.WriteLine("finally x=" + x); }
    }

    static void ThrowInFinally()
    {
        try
        {
            try { throw new Exception("original"); }
            finally { throw new Exception("replacement"); }
        }
        catch (Exception e) { Console.WriteLine("got " + e.Message); }
    }

    static void Recurse(int n)
    {
        try
        {
            if (n == 0) throw new AppException("bottom", 3);
            Recurse(n - 1);
        }
        finally { depth++; }
    }

    static IEnumerable<int> Gen()
    {
        yield return 1;
        throw new InvalidOperationException("gen");
    }

    static void Main()
    {
        Order();
        Console.WriteLine("rethrow " + Rethrow());
        Console.WriteLine("wrap " + Wrap());
        Console.WriteLine("finally return " + FinallyReturn());
        ThrowInFinally();
        try { Recurse(50); } catch (AppException e) { Console.WriteLine("recursed " + e.Message + " " + depth); }

        object o = null;
        string s = null;
        int zero = 0;
        int[] arr = new int[3];
        object[] objs = new string[1];
        object str = "text";
        object boxed = 5;
        Base b = new Base();

        Show("null deref", () => Console.WriteLine(s.Length));
        Show("null call", () => o.ToString());
        Show("index", () => arr[3] = 1);
        Show("negative index", () => Console.WriteLine(arr[zero - 1]));
        Show("divide", () => Console.WriteLine(10 / zero));
        Show("modulo", () => Console.WriteLine(10 % zero));
        Show("overflow", () => Console.WriteLine(checked(int.MaxValue + zero + 1)));
        Show("cast", () => Console.WriteLine((int)str));
        Show("cast class", () => Console.WriteLine((Other)b));
        Show("unbox", () => Console.WriteLine((long)boxed));
        Show("array type", () => objs[0] = 1);
        Show("new array", () => Console.WriteLine(new int[zero - 1].Length));
        Show("custom", () => throw new AppException("custom text", 4));
        Show("argument", () => Console.WriteLine("abc".Substring(5)));
        Show("argument null", () => Console.WriteLine(string.Concat((string)null, "x").Length + string.Join(",", (string[])null)));
        Show("list range", () => Console.WriteLine(new List<int> { 1, 2 }[5]));
        Show("dictionary", () => Console.WriteLine(new Dictionary<string, int>()["missing"]));
        Show("parse", () => Console.WriteLine(int.Parse("abc")));
        Show("linq empty", () => Console.WriteLine(new int[0].First()));
        Show("linq modify", () =>
        {
            var l = new List<int> { 1, 2, 3 };
            foreach (var x in l) l.Add(x);
        });
        Show("generator", () => { foreach (var x in Gen()) Console.WriteLine("gen " + x); });
        Show("not supported", () => throw new NotSupportedException());
        Show("default message", () => throw new Exception());
        Show("inner", () =>
        {
            try { throw new ArgumentException("inner msg"); }
            catch (Exception e) { throw new InvalidOperationException("outer msg", e); }
        });

        try { throw new InvalidOperationException("outer", new ArgumentException("inner")); }
        catch (Exception e) { Console.WriteLine(e.InnerException.GetType().Name + " " + e.InnerException.Message); }

        using (var d1 = new Disposer("one"))
        using (var d2 = new Disposer("two"))
        {
            try { throw new Exception("in using"); }
            catch (Exception e) { Console.WriteLine("caught " + e.Message); }
        }
        try
        {
            using (new Disposer("three")) { throw new Exception("through using"); }
        }
        catch (Exception e) { Console.WriteLine("caught " + e.Message); }

        int code = 0;
        foreach (var x in new[] { 1, 2, 3 })
        {
            try { if (x == 2) throw new Exception("two"); code += x; }
            catch (Exception) { code += 100; continue; }
            finally { code += 1000; }
        }
        Console.WriteLine("loop " + code);

        try { throw new AppException("typed", 12); }
        catch (ArgumentException) { Console.WriteLine("wrong"); }
        catch (AppException e) when (e.Code > 100) { Console.WriteLine("wrong 2"); }
        catch (AppException e) when (e.Code == 12) { Console.WriteLine("right " + e.Code); code = e.Code; }

        Console.WriteLine("done");
        Environment.Exit(code);
    }
}
