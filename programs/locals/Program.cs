using System;
// Arithmetic and locals: values move between the evaluation stack and locals, and checked conversions test their range.
static class Program
{
    static int Main()
    {
        int a = 6;
        int b = 7;
        int c = a * b + 1;
        long d = c;
        d <<= 3;
        double x = c / 4.0;
        int n = checked((int)d);
        byte small = checked((byte)(c + 200));
        bool big = x > 10;
        Console.WriteLine(n + " " + x + " " + small + " " + big);
        return c;
    }
}
