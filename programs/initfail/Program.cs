using System;

// A static constructor that throws: its type fails with a TypeInitializationException, now and at every later use.
class Broken
{
    public static int Value = Compute();
    static int Compute() { throw new InvalidOperationException("cctor failed"); }
    public static void Touch() { }
}

class Lazy
{
    public static readonly int X;
    static Lazy() { Console.WriteLine("Lazy cctor"); X = 4; }
}

class Program
{
    static int Main()
    {
        int n = 0;
        for (int i = 0; i < 2; i++)
        {
            try { Console.WriteLine(Broken.Value); }
            catch (TypeInitializationException e)
            {
                n++;
                Console.WriteLine(e.GetType().Name + ": " + e.Message);
                Console.WriteLine(e.InnerException.GetType().Name + ": " + e.InnerException.Message);
                Console.WriteLine(e.TypeName);
            }
        }
        try { Broken.Touch(); } catch (TypeInitializationException) { n++; }
        Console.WriteLine(Lazy.X);
        Console.WriteLine("n=" + n);
        return Broken.Value;
    }
}
