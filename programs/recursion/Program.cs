// Recursion only: no library calls, so the result is just the exit code.
static class Program
{
    static int Fib(int n) => n < 2 ? n : Fib(n - 1) + Fib(n - 2);

    static long Fact(int n) => n <= 1 ? 1 : n * Fact(n - 1);

    static int Ack(int m, int n) => m == 0 ? n + 1 : n == 0 ? Ack(m - 1, 1) : Ack(m - 1, Ack(m, n - 1));

    static int Gcd(int a, int b) => b == 0 ? a : Gcd(b, a % b);

    static int Hanoi(int n, int from, int to, int via)
    {
        if (n == 0) return 0;
        return Hanoi(n - 1, from, via, to) + 1 + Hanoi(n - 1, via, to, from);
    }

    static bool IsEven(int n) => n == 0 || IsOdd(n - 1);
    static bool IsOdd(int n) => n != 0 && IsEven(n - 1);

    // 60,000 frames deep: the interpreter must not use the host stack for calls.
    static int Depth(int n) => n == 0 ? 0 : 1 + Depth(n - 1);

    static int Collatz(long n)
    {
        int steps = 0;
        while (n != 1)
        {
            n = (n & 1) == 0 ? n / 2 : 3 * n + 1;
            steps++;
        }
        return steps;
    }

    static int Power(int b, int e)
    {
        if (e == 0) return 1;
        int half = Power(b, e / 2);
        return e % 2 == 0 ? half * half : half * half * b;
    }

    static int Permutations(int[] items, int k, int[] counter)
    {
        if (k == items.Length)
        {
            counter[0]++;
            return items[0] * 3 + items[items.Length - 1];
        }
        int sum = 0;
        for (int i = k; i < items.Length; i++)
        {
            (items[k], items[i]) = (items[i], items[k]);
            sum += Permutations(items, k + 1, counter);
            (items[k], items[i]) = (items[i], items[k]);
        }
        return sum;
    }

    static int Main()
    {
        int sum = 0;
        sum += Fib(20);
        sum += (int)(Fact(15) % 1000003);
        sum += Ack(2, 3);
        sum += Gcd(1071, 462);
        sum += Hanoi(10, 1, 3, 2);
        sum += IsEven(1001) ? 1 : 100;
        sum += Depth(60000);
        sum += Collatz(27);
        sum += Power(3, 13);
        var counter = new int[1];
        sum += Permutations(new[] { 1, 2, 3, 4, 5 }, 0, counter) + counter[0];
        return sum & 0xFF;
    }
}
