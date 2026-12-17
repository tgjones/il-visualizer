using System;
// Math methods that run their real code: Abs, CopySign, IEEERemainder, Round, Truncate and the conversions of doubles.
class P { static double D(double x) => x; static float F(float x) => x;
static void Main() {
  Console.WriteLine(Math.Abs(D(-2.5)) + " " + Math.Abs(int.MinValue + 1) + " " + Math.Abs(-3L) + " " + Math.Abs(D(-0.0)) + " " + Math.Abs(D(double.NaN)) + " " + MathF.Abs(F(-1f)) + " " + Math.Abs(-2.5m));
  Console.WriteLine(Math.CopySign(D(3.0), D(-1.0)) + " " + Math.CopySign(D(3.0), D(-0.0)) + " " + MathF.CopySign(F(2), F(-1)) + " " + Math.IEEERemainder(D(10), D(3)) + " " + Math.IEEERemainder(D(11), D(4)) + " " + Math.IEEERemainder(D(5), D(0)) + " " + MathF.IEEERemainder(F(10), F(3)));
  Console.WriteLine(Math.Round(D(2.5)) + " " + Math.Round(D(-3.5)) + " " + Math.Round(D(0.5)) + " " + Math.Round(D(-0.5)) + " " + Math.Round(D(1.5)) + " " + Math.Round(D(4503599627370497.0)) + " " + Math.Round(D(0.49999999999999994)) + " " + Math.Round(D(7.45), 1) + " " + Math.Round(D(2.5), MidpointRounding.AwayFromZero) + " " + MathF.Round(F(2.5f)) + " " + MathF.Round(F(-2.5f)) + " " + Math.Round(D(double.NaN)) + " " + Math.Round(D(1e300)));
  Console.WriteLine(Math.Truncate(D(-2.7)) + " " + Math.Truncate(D(2.7)) + " " + Math.Truncate(D(-0.3)) + " " + MathF.Truncate(F(2.7f)) + " " + Math.Truncate(D(1e300)) + " " + Math.Truncate(D(double.NaN)) + " " + Math.Truncate(-2.7m) + " " + Math.Truncate(D(double.NegativeInfinity)));
  Console.WriteLine((int)D(3e9) + " " + (long)D(double.NaN) + " " + (uint)D(-5) + " " + (byte)D(260) + " " + checked((int)D(2e9)) + " " + int.CreateSaturating(D(1e20)) + " " + long.CreateSaturating(D(-1e30)) + " " + uint.CreateTruncating(D(7.9)) + " " + (int)F(2.9f) + " " + ulong.CreateSaturating(D(1e30)));
}}
