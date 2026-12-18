using System;
// Exceptions: a throw searches for a handler, runs the finally blocks on the way, and jumps to the catch.
static class Program
{
    static int Divide(int a, int b)
    {
        try
        {
            return a / b;
        }
        finally
        {
            Console.WriteLine("divided");
        }
    }

    static int Main()
    {
        try
        {
            Divide(6, 3);
            Divide(1, 0);
        }
        catch (DivideByZeroException e)
        {
            Console.WriteLine("caught " + e.GetType().Name);
            return 1;
        }
        return 0;
    }
}
