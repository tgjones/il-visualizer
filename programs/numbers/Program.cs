using System;
using System.Globalization;
using System.Text;

enum Color { Red, Green = 5, Blue }
[Flags] enum Perm { None = 0, Read = 1, Write = 2, Exec = 4 }

class P
{
    static void Main()
    {
        // integers
        Console.WriteLine(42); Console.WriteLine(-17L); Console.WriteLine(ulong.MaxValue); Console.WriteLine(int.MinValue);
        Console.WriteLine(255.ToString("X")); Console.WriteLine(255.ToString("x4")); Console.WriteLine(1234567.ToString("N0"));
        Console.WriteLine(12.ToString("D5")); Console.WriteLine((-5).ToString("D3")); Console.WriteLine(1234.5678.ToString("F2"));
        Console.WriteLine(0.5.ToString("P1")); Console.WriteLine(1234.5.ToString("C")); Console.WriteLine(1e10.ToString("E3"));
        Console.WriteLine(1234.5.ToString("#,##0.00")); Console.WriteLine(7.ToString("000"));
        // floating point
        Console.WriteLine(3.14159); Console.WriteLine(1.0 / 3); Console.WriteLine(1.0f / 3); Console.WriteLine(100.0); Console.WriteLine(1e21);
        Console.WriteLine(1e-7); Console.WriteLine(double.NaN); Console.WriteLine(double.PositiveInfinity); Console.WriteLine(-0.0);
        Console.WriteLine(double.Epsilon); Console.WriteLine(double.MaxValue); Console.WriteLine(float.MinValue); Console.WriteLine(0.1 + 0.2);
        Console.WriteLine((0.1 + 0.2).ToString("R")); Console.WriteLine(Math.PI.ToString("G5")); Console.WriteLine(2.5.ToString("0.0"));
        Console.WriteLine(Math.Round(2.5)); Console.WriteLine(Math.Round(3.5)); Console.WriteLine(Math.Round(2.567, 2)); Console.WriteLine(Math.Sqrt(2));
        Console.WriteLine(Math.Pow(2, 0.5)); Console.WriteLine(Math.Sin(1)); Console.WriteLine(Math.Exp(1)); Console.WriteLine(Math.Log(10));
        // parsing
        Console.WriteLine(int.Parse("123")); Console.WriteLine(int.Parse("-45")); Console.WriteLine(int.Parse(" 7 "));
        Console.WriteLine(long.Parse("9223372036854775807")); Console.WriteLine(double.Parse("3.25")); Console.WriteLine(double.Parse("1e3"));
        Console.WriteLine(float.Parse("0.1")); Console.WriteLine(int.Parse("ff", NumberStyles.HexNumber));
        Console.WriteLine(int.TryParse("abc", out int r1) + " " + r1); Console.WriteLine(int.TryParse("99", out int r2) + " " + r2);
        Console.WriteLine(double.TryParse("x", out double d1) + " " + d1); Console.WriteLine(decimal.Parse("12.340"));
        Console.WriteLine(uint.Parse("4000000000")); Console.WriteLine(byte.Parse("200")); Console.WriteLine(Convert.ToInt32("77")); Console.WriteLine(Convert.ToString(255, 2));
        Console.WriteLine(Convert.ToInt32("ff", 16)); Console.WriteLine(Convert.ToBase64String(new byte[] { 1, 2, 3, 250 }));
        // interpolation
        string name = "World"; int n = 5; double v = 3.14159;
        Console.WriteLine($"Hello, {name}! n={n}, v={v:F2}, hex={n + 250:X}, padded=[{name,10}] [{name,-10}] [{n:000}]");
        Console.WriteLine($"{{literal}} {n * 2} {(n > 3 ? "big" : "small")} {DateTime.MinValue.Year}");
        Console.WriteLine(string.Format("{0} + {1} = {2}", 1, 2, 3)); Console.WriteLine(string.Format("{0:N2}|{1,8:F1}|{2:P0}", 1234.567, 2.55, 0.256));
        Console.WriteLine(string.Join(", ", new[] { 1, 2, 3 })); Console.WriteLine(string.Concat("a", 1, 'c', 2.5, true, null, 3L));
        // StringBuilder
        var sb = new StringBuilder();
        for (int i = 0; i < 5; i++) sb.Append(i).Append(',');
        sb.AppendLine("end"); sb.AppendFormat("{0:00}-{1}", 7, "x").Insert(0, "[").Append(']');
        sb.Replace("1", "ONE"); Console.Write(sb.ToString()); Console.WriteLine(); Console.WriteLine(sb.Length);
        sb.Clear(); sb.Append('x', 3).Append(1.5).Append(true); Console.WriteLine(sb);
        // enums
        Console.WriteLine(Color.Green); Console.WriteLine((Color)6); Console.WriteLine((Color)9); Console.WriteLine(Color.Blue.ToString("D"));
        Console.WriteLine(Enum.Parse<Color>("Blue")); Console.WriteLine(Enum.IsDefined(typeof(Color), 5)); Console.WriteLine(string.Join(",", Enum.GetNames<Color>()));
        Console.WriteLine(Perm.Read | Perm.Exec); Console.WriteLine((Perm)0); Console.WriteLine((Perm.Read | Perm.Write).HasFlag(Perm.Write));
        Console.WriteLine($"{Color.Red} {Color.Blue:D} {Perm.Write:G}");
        // chars, strings
        Console.WriteLine(char.IsDigit('5') + " " + char.IsLetter('x') + " " + char.ToUpper('q') + " " + (int)'A' + " " + char.GetNumericValue('7'));
        Console.WriteLine("Hello".ToUpper() + "WORLD".ToLowerInvariant() + " " + "a,b,,c".Split(',').Length + " " + "  trim ".Trim() + "|" + "abc".PadLeft(6, '*') + "|" + "Hello".Replace('l', 'L'));
        Console.WriteLine("hello world".IndexOf("wor") + " " + "abc".CompareTo("abd") + " " + string.Compare("a", "B", StringComparison.OrdinalIgnoreCase) + " " + "x".Equals("X", StringComparison.OrdinalIgnoreCase));
        Console.WriteLine(new DateTime(2024, 3, 5, 14, 7, 9).ToString("yyyy-MM-dd HH:mm:ss") + " " + 5.ToString(CultureInfo.InvariantCulture) + " " + 1.5.ToString(CultureInfo.InvariantCulture));
        Console.WriteLine(1234567.891m.ToString("N2") + " " + (decimal)1 / 3 + " " + decimal.MaxValue + " " + Math.Round(2.345m, 2) + " " + (0.1m + 0.2m));
        Console.WriteLine(Int128.MaxValue); Console.WriteLine(new System.Numerics.BigInteger(2).GetHashCode() != 0); Console.WriteLine(System.Numerics.BigInteger.Pow(7, 40));
    }
}
