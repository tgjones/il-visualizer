using System;
// Opcodes that other programs rarely reach: checked conversions and arithmetic, small and floating-point element and
// indirect accesses, and rethrow. The corpus test uses it; the picker does not list it.
static class Program
{
    static int Main()
    {
        long s = 0;
        long l = 100;
        ulong ul = 200;
        uint u = 300;
        int i = 50;
        s += checked((sbyte)i);
        s += checked((short)i);
        s += checked((ushort)i);
        s += checked((uint)i);
        s += (long)checked((ulong)l);
        s += checked((sbyte)(uint)i);
        s += checked((byte)ul);
        s += checked((long)ul);
        s += checked((nint)l);
        s += (long)checked((nuint)ul);
        s += checked((nint)ul);
        s += checked((int)u);
        s += checked((short)u > 0 ? 1 : 0);
        s += checked((ushort)u);
        s += checked((uint)ul);
        s += checked((long)u);
        s += (long)checked((ulong)u);
        s += checked((int)u + (int)u);
        s += checked(u + u);
        s += checked(u * u / 1000);
        s += checked(u - 100u);
        s += checked(i - 7);

        sbyte[] a = { -1, 2 };
        byte[] b = { 255, 1 };
        short[] c = { -300, 4 };
        uint[] d = { 4000000000, 1 };
        nint[] e = new nint[2];
        float[] f = { 1.5f, 2.5f };
        double[] g = { 1.25, 2.5 };
        e[1] = 9;
        f[0] = f[1] + 1;
        sbyte sb = a[0];
        float fl = 3f;
        double db = 4.0;
        ref sbyte ra = ref a[1];
        ra = (sbyte)(ra + 1);
        ref float rb = ref f[1];
        rb = rb + 0.5f;
        ref double rc = ref g[0];
        rc = rc * 2;
        sb = ra;
        fl = rb;
        db = rc;
        ref sbyte rd = ref sb;
        rd = (sbyte)(rd + 1);
        ref float re = ref fl;
        re = re + 1f;
        ref double rf = ref db;
        rf = rf * 2;
        int elements = a[0] + b[0] + c[0] + (int)(d[0] / 1000000) + (int)e[1] + (int)f[0] + (int)g[1] + sb + (int)fl + (int)db;

        int rethrown = 0;
        try
        {
            try { throw new InvalidOperationException("inner"); }
            catch (InvalidOperationException) { Console.WriteLine("inner"); throw; }
        }
        catch (Exception e2) { Console.WriteLine("outer " + e2.Message); rethrown = 1; }
        long r = s + elements + rethrown;
        try { int x = 300; byte y = checked((byte)x); r += y; }
        catch (OverflowException) { r += 1000; }
        Console.WriteLine(r);
        return (int)(r & 0xff);
    }
}
