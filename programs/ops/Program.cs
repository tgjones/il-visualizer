using System;

// Arithmetic, conversions and comparisons over edge values. `Compute` fills `R`; Main prints it. The interpreter
// runs `Compute` (no Console needed) and test/ops.test.ts compares R with the lines this program prints.
struct Small { public byte B; public sbyte S; public short H; public ushort U; public char C; public bool Z; }

static unsafe class Program
{
    static long[] R = new long[1 << 16];
    static int n;
    static void Add(long v) { R[n++] = v; }
    static void Add(ulong v) { R[n++] = unchecked((long)v); }
    static long Bits(double d) { return *(long*)&d; }
    static long Bits(float f) { return *(int*)&f; }

    static readonly int[] I =
    {
        0, 1, -1, 2, 7, -7, 31, 32, 33, 255, 256, 65535, 65536, int.MaxValue, int.MinValue, int.MaxValue - 1,
        int.MinValue + 1, 0x12345678, unchecked((int)0x87654321),
    };

    static readonly long[] L =
    {
        0, 1, -1, 2, 63, 64, int.MaxValue, int.MinValue, uint.MaxValue, long.MaxValue, long.MinValue,
        long.MaxValue - 1, 0x123456789ABCDEF0, -0x123456789ABCDEF0, 5000000000, 1L << 53, (1L << 53) + 1,
    };

    static readonly double[] D =
    {
        0, -0.0, 1, -1, 0.5, 1.5, -1.5, 2.5, 1e10, -1e10, 1e20, -1e20, 2147483647.0, 2147483648.0, -2147483648.0,
        -2147483649.0, 4294967295.0, 4294967296.0, 9.223372036854775807e18, 1.8446744073709552e19, double.NaN,
        double.PositiveInfinity, double.NegativeInfinity, double.Epsilon, double.MaxValue, 3.14159265358979,
        1.0 / 3, 255.9, 256.0, -128.5, 65535.5, 300.7,
    };

    static readonly float[] F =
    {
        0f, -0f, 1f, -1f, 0.5f, 1.5f, -2.5f, 16777216f, 16777217f, 1e10f, -1e10f, 3e38f, float.NaN,
        float.PositiveInfinity, float.NegativeInfinity, 0.1f, 1f / 3f, 2147483648f, 4294967296f, 255.5f,
    };

    static void Ints()
    {
        foreach (int a in I)
        {
            Add(-a); Add(~a);
            Add((sbyte)a); Add((byte)a); Add((short)a); Add((ushort)a); Add((char)a); Add((uint)a); Add((long)a);
            Add((ulong)a); Add(a != 0 ? 1 : 0);
            Add(Bits((double)a)); Add(Bits((float)a)); Add(Bits((double)(uint)a)); Add(Bits((float)(uint)a));
            foreach (int b in I)
            {
                Add(a + b); Add(a - b); Add(a * b); Add(a & b); Add(a | b); Add(a ^ b);
                Add(a << (b & 31)); Add(a >> (b & 31)); Add((int)((uint)a >> (b & 31)));
                Add(a == b ? 1 : 0); Add(a != b ? 1 : 0); Add(a < b ? 1 : 0); Add(a > b ? 1 : 0);
                Add(a <= b ? 1 : 0); Add(a >= b ? 1 : 0);
                Add((uint)a < (uint)b ? 1 : 0); Add((uint)a > (uint)b ? 1 : 0);
                Add((uint)a <= (uint)b ? 1 : 0); Add((uint)a >= (uint)b ? 1 : 0);
                Add((uint)a + (uint)b); Add((uint)a * (uint)b); Add((long)a * b); Add((ulong)a * (ulong)(uint)b);
                if (b != 0 && !(a == int.MinValue && b == -1)) { Add(a / b); Add(a % b); }
                if (b != 0) { Add((uint)a / (uint)b); Add((uint)a % (uint)b); }
            }
        }
    }

    static void Longs()
    {
        foreach (long a in L)
        {
            Add(-a); Add(~a);
            Add((sbyte)a); Add((byte)a); Add((short)a); Add((ushort)a); Add((int)a); Add((uint)a); Add((ulong)a);
            Add(Bits((double)a)); Add(Bits((float)a)); Add(Bits((double)(ulong)a)); Add(Bits((float)(ulong)a));
            foreach (long b in L)
            {
                Add(a + b); Add(a - b); Add(a * b); Add(a & b); Add(a | b); Add(a ^ b);
                Add(a << (int)(b & 63)); Add(a >> (int)(b & 63)); Add((long)((ulong)a >> (int)(b & 63)));
                Add(a == b ? 1 : 0); Add(a < b ? 1 : 0); Add(a > b ? 1 : 0); Add(a <= b ? 1 : 0); Add(a >= b ? 1 : 0);
                Add((ulong)a < (ulong)b ? 1 : 0); Add((ulong)a > (ulong)b ? 1 : 0);
                Add((ulong)a <= (ulong)b ? 1 : 0); Add((ulong)a >= (ulong)b ? 1 : 0);
                Add((long)((ulong)a * (ulong)b));
                if (b != 0 && !(a == long.MinValue && b == -1)) { Add(a / b); Add(a % b); }
                if (b != 0) { Add((long)((ulong)a / (ulong)b)); Add((long)((ulong)a % (ulong)b)); }
            }
        }
    }

    static void Native()
    {
        foreach (long a in L)
        {
            nint x = (nint)a;
            Add(x); Add(-x); Add(~x); Add((int)x); Add((byte)x); Add((long)(nuint)x);
            Add(Bits((double)x)); Add(Bits((double)(nuint)x));
            foreach (long b in L)
            {
                nint y = (nint)b;
                Add(x + y); Add(x - y); Add(x * y); Add(x & y); Add(x | y); Add(x ^ y);
                Add(x << (int)(b & 63)); Add(x >> (int)(b & 63)); Add((long)((nuint)x >> (int)(b & 63)));
                Add(x < y ? 1 : 0); Add(x == y ? 1 : 0); Add((nuint)x < (nuint)y ? 1 : 0); Add((nuint)x >= (nuint)y ? 1 : 0);
                if (y != 0 && !(x == long.MinValue && y == -1)) { Add(x / y); Add(x % y); }
                if (y != 0) { Add((long)((nuint)x / (nuint)y)); Add((long)((nuint)x % (nuint)y)); }
            }
            // mixing native int with int32, as address arithmetic does
            Add(x + 5); Add(5 + x); Add(x - 5); Add(x * 3); Add(x == 0 ? 1 : 0);
        }
    }

    static void Doubles()
    {
        foreach (double a in D)
        {
            Add(Bits(-a)); Add(Bits((float)a));
            Add((sbyte)a); Add((byte)a); Add((short)a); Add((ushort)a); Add((int)a); Add((uint)a);
            Add((long)a); Add((long)(ulong)a); Add((char)a);
            Add(a < 0 ? 1 : 0); Add(a == a ? 1 : 0); Add(a > 0 ? 1 : 0); Add(!(a < 1) ? 1 : 0); Add(!(a >= 1) ? 1 : 0);
            foreach (double b in D)
            {
                Add(Bits(a + b)); Add(Bits(a - b)); Add(Bits(a * b)); Add(Bits(a / b)); Add(Bits(a % b));
                Add(a == b ? 1 : 0); Add(a != b ? 1 : 0); Add(a < b ? 1 : 0); Add(a > b ? 1 : 0);
                Add(a <= b ? 1 : 0); Add(a >= b ? 1 : 0);
                Add(!(a < b) ? 1 : 0); Add(!(a > b) ? 1 : 0); Add(!(a <= b) ? 1 : 0); Add(!(a >= b) ? 1 : 0);
            }
        }
    }

    static void Floats()
    {
        foreach (float a in F)
        {
            Add(Bits(-a)); Add(Bits((double)a));
            Add((sbyte)a); Add((byte)a); Add((short)a); Add((ushort)a); Add((int)a); Add((uint)a);
            Add((long)a); Add((long)(ulong)a);
            foreach (float b in F)
            {
                Add(Bits(a + b)); Add(Bits(a - b)); Add(Bits(a * b)); Add(Bits(a / b)); Add(Bits(a % b));
                Add(a == b ? 1 : 0); Add(a < b ? 1 : 0); Add(a >= b ? 1 : 0); Add(!(a > b) ? 1 : 0);
                // float and double meet: float is widened
                Add(Bits(a + 0.1)); Add(Bits(a * (double)b));
            }
        }
    }

    static void Narrow()
    {
        var bytes = new byte[I.Length];
        var sbytes = new sbyte[I.Length];
        var shorts = new short[I.Length];
        var ushorts = new ushort[I.Length];
        var chars = new char[I.Length];
        var bools = new bool[I.Length];
        var floats = new float[I.Length];
        var u32s = new uint[I.Length];
        for (int i = 0; i < I.Length; i++)
        {
            int v = I[i];
            bytes[i] = (byte)v; sbytes[i] = (sbyte)v; shorts[i] = (short)v; ushorts[i] = (ushort)v;
            chars[i] = (char)v; bools[i] = v != 0; floats[i] = v; u32s[i] = (uint)v;
        }
        for (int i = 0; i < I.Length; i++)
        {
            Add(bytes[i]); Add(sbytes[i]); Add(shorts[i]); Add(ushorts[i]); Add(chars[i]); Add(bools[i] ? 1 : 0);
            Add(Bits(floats[i])); Add(u32s[i]);
            byte lb = (byte)I[i]; lb += 200; Add(lb);
            sbyte ls = (sbyte)I[i]; ls -= 100; Add(ls);
            short lh = (short)I[i]; lh *= 300; Add(lh);
            ushort lu = (ushort)I[i]; lu = (ushort)(lu - 1); Add(lu);
            char lc = (char)I[i]; lc++; Add(lc);
            Small s = default;
            s.B = (byte)I[i]; s.S = (sbyte)I[i]; s.H = (short)I[i]; s.U = (ushort)I[i]; s.C = (char)I[i]; s.Z = I[i] > 5;
            Add(s.B); Add(s.S); Add(s.H); Add(s.U); Add(s.C); Add(s.Z ? 1 : 0);
            // through a pointer to a narrow local
            byte pb = 0;
            *(&pb) = (byte)I[i];
            Add(pb);
            int wide = 0;
            *(byte*)&wide = (byte)I[i];
            Add(wide);
        }
    }

    static int Switchy(int x)
    {
        switch (x)
        {
            case -1: return 100;
            case 0: return 200;
            case 1: return 300;
            case 2: return 400;
            case 3: return 500;
            case 5: return 600;
            default: return x;
        }
    }

    static void Misc()
    {
        foreach (int a in I) Add(Switchy(a));
        // uint wrap-around and ternaries on mixed types
        uint u = uint.MaxValue; u++; Add(u);
        ulong ul = ulong.MaxValue; ul++; Add((long)ul);
        long big = long.MinValue; big--; Add(big);
        int mi = int.MinValue; mi--; Add(mi);
        // integer constants of every encoding
        Add(0); Add(1); Add(8); Add(9); Add(-1); Add(127); Add(128); Add(-128); Add(-129); Add(100000);
        Add(0x7FFFFFFFFFFFL); Add(-5000000000L); Add(Bits(1.5f)); Add(Bits(2.25)); Add(Bits(float.Epsilon));
        // sizeof and stackalloc
        Add(sizeof(int)); Add(sizeof(long)); Add(sizeof(Small)); Add(sizeof(byte));
        int* p = stackalloc int[16];
        for (int i = 0; i < 16; i++) p[i] = i * 3;
        long sum = 0;
        for (int i = 0; i < 16; i++) sum += p[i];
        Add(sum);
        byte* q = stackalloc byte[32];
        for (int i = 0; i < 32; i++) q[i] = (byte)(i * 9);
    }

    public static int Divide(int a, int b) { return a / b; }
    public static int Checked(int a, int b) { return checked(a + b); }
    public static int Negate(int[] a) { return -a[0]; }

    public static long[] Compute()
    {
        n = 0;
        Ints(); Longs(); Native(); Doubles(); Floats(); Narrow(); Misc();
        var result = new long[n];
        for (int i = 0; i < n; i++) result[i] = R[i];
        return result;
    }

    static int Main()
    {
        var r = Compute();
        foreach (long v in r) Console.WriteLine(v);
        return 0;
    }
}
