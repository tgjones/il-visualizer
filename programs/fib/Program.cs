using System;
// Recursion: each call is a new frame with its own arguments; step into it, and step out when you have seen enough.
static class Program
{
    static int Fib(int n) => n < 2 ? n : Fib(n - 1) + Fib(n - 2);

    static int Main()
    {
        int r = Fib(5);
        Console.WriteLine(r);
        return r;
    }
}
