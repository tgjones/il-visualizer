using System;
// Boxing: a value becomes an object on the heap and comes back out; a cast checks the type of the object.
static class Program
{
    static int Main()
    {
        int i = 42;
        object o = i;
        i = 7;
        int back = (int)o;
        object text = "hello";
        string s = text as string;
        string none = o as string;
        Console.WriteLine(back + " " + i + " " + s + " " + (none == null));
        return back;
    }
}
