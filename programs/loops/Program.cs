using System;
// Branches: a for loop, a while loop and a switch.
static class Program
{
    static int Main()
    {
        int sum = 0;
        for (int i = 1; i <= 5; i++) sum += i;
        int n = 10;
        int steps = 0;
        while (n != 1)
        {
            n = n % 2 == 0 ? n / 2 : 3 * n + 1;
            steps++;
        }
        string name;
        switch (steps % 4)
        {
            case 0: name = "zero"; break;
            case 1: name = "one"; break;
            case 2: name = "two"; break;
            default: name = "three"; break;
        }
        Console.WriteLine(sum + " " + steps + " " + name);
        return sum;
    }
}
