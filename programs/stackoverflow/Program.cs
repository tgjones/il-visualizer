using System;

// Runaway recursion cannot be caught: the runtime reports it and aborts.
class Program
{
    static int Down(int n) => Down(n + 1) + 1;

    static void Main()
    {
        Console.WriteLine("start");
        try { Console.WriteLine(Down(0)); }
        catch (Exception) { Console.WriteLine("caught"); }
        Console.WriteLine("end");
    }
}
