using System;
using System.Collections.Generic;

// Math functions over many arguments, checked bit by bit. This part covers only the functions on which JavaScript's
// Math.* and the C library agree exactly: sqrt, rounding and fmod. The trigonometric, hyperbolic, exponential and
// logarithmic functions, and pow, are computed with JavaScript's Math.* on purpose: they differ from the C library in the last
// bit or two for some arguments, and .NET itself gives different last bits on ARM64 and x64. They are checked at the
// end, to 10 significant digits (4 for MathF), see Approx.
class P
{
    static double D(double x) => x;
    // A value rounded to 10 significant digits, so that a last-bit difference does not show. Clearing the lowest bits
    // would not do: two results one bit apart fall into different buckets one time in four, but they print the same
    // digits unless a rounding boundary lies between them, which is about one time in a million here.
    static string Approx(double d) => d.ToString("G10");
    static string Approx(float f) => f.ToString("G4");
    static long Bits(double d) => BitConverter.DoubleToInt64Bits(d);
    static void Main()
    {
        var r = new Random(7);
        var names = new List<string>();
        var fns = new List<Func<double, double>> { Math.Sqrt, x => Math.Round(x * 100) / 100, x => Math.Floor(x * 3) + Math.Ceiling(x / 7) + Math.Truncate(x), x => x % 0.7, x => Math.Abs(x) };
        string[] n = { "sqrt", "round", "floor", "fmod", "abs" };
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
        Transcendental();
    }

    static void Transcendental()
    {
        // Each function over a few arguments, passed through D so that the compiler does not fold them.
        double[] xs = { 0.3, 1.0, 2.5, -0.7, 10.25, 1e-3, 123.456 };
        double[] unit = { 0.3, -0.7, 0.05, 0.95 };
        var fns = new (string, Func<double, double>, double[])[]
        {
            ("Sin", Math.Sin, xs), ("Cos", Math.Cos, xs), ("Tan", Math.Tan, xs),
            ("Asin", Math.Asin, unit), ("Acos", Math.Acos, unit), ("Atan", Math.Atan, xs),
            ("Sinh", Math.Sinh, xs), ("Cosh", Math.Cosh, xs), ("Tanh", Math.Tanh, xs),
            ("Asinh", Math.Asinh, xs), ("Acosh", Math.Acosh, new[] { 1.5, 2.5, 10.25, 123.456 }), ("Atanh", Math.Atanh, unit),
            ("Exp", Math.Exp, xs), ("Log", Math.Log, new[] { 0.3, 1.0, 2.5, 10.25, 123.456 }),
            ("Log2", Math.Log2, new[] { 0.3, 2.5, 10.25, 123.456 }), ("Log10", Math.Log10, new[] { 0.3, 2.5, 10.25, 123.456 }),
            ("Cbrt", Math.Cbrt, xs),
        };
        foreach (var (name, f, args) in fns)
        {
            var line = "Math." + name;
            foreach (double x in args) line += " " + Approx(f(D(x)));
            Console.WriteLine(line);
        }
        Console.WriteLine("Math.Atan2 " + Approx(Math.Atan2(D(1), D(2))) + " " + Approx(Math.Atan2(D(-3.5), D(0.25))) + " " + Approx(Math.Atan2(D(0.5), D(-4))));
        Console.WriteLine("Math.Pow " + Approx(Math.Pow(D(2.5), D(3.7))) + " " + Approx(Math.Pow(D(10), D(-2.2))) + " " + Approx(Math.Pow(D(0.3), D(0.5))) + " " + Approx(Math.Pow(D(1.3235), D(1.7))) + " " + Approx(Math.Pow(D(2), D(4.3569))) + " " + Approx(Math.Pow(D(2), D(-0.0022))));

        float[] fx = { 0.3f, 1f, 2.5f, -0.7f, 10.25f };
        float[] fu = { 0.3f, -0.7f, 0.95f };
        var ffns = new (string, Func<float, float>, float[])[]
        {
            ("Sin", MathF.Sin, fx), ("Cos", MathF.Cos, fx), ("Tan", MathF.Tan, fx),
            ("Asin", MathF.Asin, fu), ("Acos", MathF.Acos, fu), ("Atan", MathF.Atan, fx),
            ("Sinh", MathF.Sinh, fx), ("Cosh", MathF.Cosh, fx), ("Tanh", MathF.Tanh, fx),
            ("Exp", MathF.Exp, fx), ("Log", MathF.Log, new[] { 0.3f, 1f, 2.5f, 10.25f }),
            ("Log2", MathF.Log2, new[] { 0.3f, 2.5f, 10.25f }), ("Log10", MathF.Log10, new[] { 0.3f, 2.5f, 10.25f }),
            ("Cbrt", MathF.Cbrt, fx),
        };
        foreach (var (name, f, args) in ffns)
        {
            var line = "MathF." + name;
            foreach (float x in args) line += " " + Approx(f(x));
            Console.WriteLine(line);
        }
        Console.WriteLine("MathF.Atan2 " + Approx(MathF.Atan2(1f, 2f)) + " " + Approx(MathF.Atan2(-3.5f, 0.25f)));
        Console.WriteLine("MathF.Pow " + Approx(MathF.Pow(2.5f, 3.7f)) + " " + Approx(MathF.Pow(10f, -2.2f)));
    }
}
