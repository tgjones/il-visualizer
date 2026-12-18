using System;
// Arrays: an array is an object; every access checks the index, and a ref points into an element.
static class Program
{
    static int Main()
    {
        int[] a = new int[4];
        for (int i = 0; i < a.Length; i++) a[i] = i * i;
        ref int r = ref a[2];
        r += 10;
        int total = 0;
        foreach (int v in a) total += v;
        Console.WriteLine(total);
        return total;
    }
}
