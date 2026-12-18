using System;
// Structs and objects: a struct lives in its local, an object on the heap; ldflda points at a field.
struct Point
{
    public int X;
    public int Y;
}

class Box
{
    public Point Corner;
    public string Label;
}

static class Program
{
    static void Move(ref int v) { v += 5; }

    static int Main()
    {
        Point p = new Point { X = 1, Y = 2 };
        Box b = new Box { Corner = p, Label = "box" };
        p.X = 10;
        Move(ref b.Corner.Y);
        Console.WriteLine(p.X + " " + b.Corner.X + " " + b.Corner.Y + " " + b.Label);
        return b.Corner.Y;
    }
}
