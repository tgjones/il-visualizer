using System;

// An exception that nothing handles ends the program: the finally blocks do not run (the first pass finds no handler),
// the output so far stays, and the exit code is that of an abort.
class Failure : Exception
{
    public Failure(string message) : base(message) { }
}

class Program
{
    static void Work(int n)
    {
        try
        {
            if (n == 0) throw new Failure("nothing handles this");
            Work(n - 1);
        }
        finally { Console.WriteLine("finally " + n); }
    }

    static void Main()
    {
        Console.WriteLine("before");
        try { Work(2); }
        catch (ArgumentException) { Console.WriteLine("not this"); }
        Console.WriteLine("after");
    }
}
