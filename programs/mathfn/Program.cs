using System;
using System.Collections.Generic;

// Math functions over many arguments, checked bit by bit. Only the functions that JavaScript computes exactly as the C
// library does are here: the trigonometric, hyperbolic, exponential and logarithmic ones differ from it in the last
// bit for 1% to 35% of the arguments (see the notes of M6 in the plan).
class P
{
    static double D(double x) => x;
    static long Bits(double d) => BitConverter.DoubleToInt64Bits(d);
    static void Main()
    {
        var r = new Random(7);
        var names = new List<string>();
        var fns = new List<Func<double, double>> { Math.Sqrt, x => Math.Pow(x, 1.7), x => Math.Pow(2, x), x => Math.Round(x * 100) / 100, x => Math.Floor(x * 3) + Math.Ceiling(x / 7) + Math.Truncate(x), x => x % 0.7, x => Math.Abs(x) };
        string[] n = { "sqrt", "pow1.7", "pow2", "round", "floor", "fmod", "abs" };
        for (int f = 0; f < fns.Count; f++)
        {
            int diffs = 0; long acc = 0;
            for (int i = 0; i < 2000; i++)
            {
                double x = (r.NextDouble() - 0.3) * (i % 3 == 0 ? 1 : i % 3 == 1 ? 10 : 0.01) + (i % 7 == 0 ? 1 : 0);
                double y = fns[f](x);
                acc = acc * 31 + Bits(y);
                if (i < 3) Console.WriteLine(n[f] + " " + x.ToString("R") + " -> " + y.ToString("R"));
            }
            Console.WriteLine(n[f] + " checksum " + acc);
        }
        float fl = 0.1f; Console.WriteLine(MathF.Sqrt(2f) + " " + MathF.Abs(-fl) + " " + MathF.Floor(fl * 15));
        Console.WriteLine(1.0 / 3.0 * 3.0 == 1.0); Console.WriteLine((float)1e10 + " " + (double)float.Epsilon + " " + 123456789.0f);
        double total = 0; for (int i = 1; i <= 1000; i++) total += 1.0 / i; Console.WriteLine(total);
        Console.WriteLine(Math.Floor(-2.5) + " " + Math.Ceiling(-2.5) + " " + Math.Truncate(-2.7) + " " + Math.Round(-2.5) + " " + Math.Round(0.5) + " " + Math.Round(1.5) + " " + Math.Round(2.675, 2) + " " + Math.Round(-0.4));
        Console.WriteLine(Math.Abs(-0.0) + " " + Math.Max(double.NaN, 1) + " " + Math.Min(-0.0, 0.0) + " " + Math.Sign(-3.5) + " " + Math.IEEERemainder(10, 3) + " " + (10.5 % 3) + " " + Math.Clamp(15, 0, 10) + " " + Math.BigMul(long.MaxValue, 3L, out long lo) + " " + lo);
        Console.WriteLine((int)D(3.99) + " " + (int)D(-3.99) + " " + (long)D(1e19) + " " + (uint)D(3e9) + " " + (int)D(double.NaN) + " " + (byte)D(300.7) + " " + (int)D(float.MaxValue) + " " + unchecked((int)D(3e10)) + " " + (ulong)D(-5.0) + " " + (long)D(-1e30));
    }
}
