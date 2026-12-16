using System;
// Classes, structs, interfaces, generics, statics, boxing, enums and switches. Exit code only.
interface IShape
{
    int Sides { get; }
    int Area();
    int Describe() => Sides * 100 + Area();   // default interface method
}

interface IScale { int Scale(int by); }

interface IFactory<T> { static abstract T Create(int n); static abstract int Magic { get; } }

abstract class Shape : IShape
{
    public abstract int Sides { get; }
    public abstract int Area();
    public virtual string Kind => "shape";
    public override int GetHashCode() => Sides * 31 + Area();
    public static int Count;
    protected Shape() { Count++; }
}

class Rect : Shape, IScale
{
    public int W, H;
    public Rect(int w, int h) { W = w; H = h; }
    public override int Sides => 4;
    public override int Area() => W * H;
    int IScale.Scale(int by) => W * by + H * by;
}

sealed class Square : Rect
{
    public Square(int s) : base(s, s) { }
    public override string Kind => "square";
    public override int Area() => base.Area() + 1;
}

class Triangle : Shape
{
    readonly int b, h;
    public Triangle(int b, int h) { this.b = b; this.h = h; }
    public override int Sides => 3;
    public override int Area() => b * h / 2;
}

struct Vec : IFactory<Vec>, IComparable<Vec>
{
    public int X, Y;
    public Vec(int x, int y) { X = x; Y = y; }
    public static Vec operator +(Vec a, Vec b) => new Vec(a.X + b.X, a.Y + b.Y);
    public int Dot(Vec o) => X * o.X + Y * o.Y;
    public void Move(int dx) { X += dx; }
    public static Vec Create(int n) => new Vec(n, n * 2);
    public static int Magic => 7;
    public int CompareTo(Vec o) => (X + Y).CompareTo(o.X + o.Y);
    public override string ToString() => "vec";
}

struct Big
{
    public long A, B, C, D;
    public Big(long a) { A = a; B = a + 1; C = a + 2; D = a + 3; }
    public long Sum() => A + B + C + D;
}

enum Color : byte { Red = 1, Green = 2, Blue = 4 }

class Stack<T>
{
    T[] items = new T[2];
    int count;
    public void Push(T v)
    {
        if (count == items.Length)
        {
            var bigger = new T[count * 2];
            for (int i = 0; i < count; i++) bigger[i] = items[i];
            items = bigger;
        }
        items[count++] = v;
    }
    public T Pop() => items[--count];
    public int Count => count;
}

class Node<T> where T : class
{
    public T Value;
    public Node<T> Next;
}

static class Statics
{
    public static int Log = 1;
    public static readonly int Computed = Init();
    static int Init() { Log = Log * 10 + 2; return Log + 5; }
}

class Lazy
{
    public static int Value = Compute();
    static int Compute() { Statics.Log = Statics.Log * 10 + 3; return 40; }
}

static class Program
{
    static T Max<T>(T a, T b) where T : IComparable<T> => a.CompareTo(b) >= 0 ? a : b;

    static int Make<T>(int n) where T : IFactory<T> => T.Magic + n;

    static T Build<T>(int n) where T : IFactory<T> => T.Create(n);

    static int Swap<T>(ref T a, ref T b)
    {
        T t = a; a = b; b = t;
        return 1;
    }

    static void Fill(out int a, out Vec v) { a = 9; v = new Vec(3, 4); }

    static int Switch(int n)
    {
        switch (n)
        {
            case 0: return 10;
            case 1: return 11;
            case 2: return 12;
            case 3: return 13;
            case 7: return 17;
            default: return -1;
        }
    }

    static int ColorValue(Color c) => c switch
    {
        Color.Red => 1,
        Color.Green => 20,
        Color.Blue => 300,
        _ => 0,
    };

    static unsafe int StackAlloc()
    {
        int* p = stackalloc int[8];
        for (int i = 0; i < 8; i++) p[i] = i * i;
        int sum = 0;
        for (int i = 0; i < 8; i++) sum += p[i];
        return sum;
    }

    static int Box(object o) => o is int i ? i : o is Vec v ? v.X : o is Color c ? (int)c : o == null ? -1 : 0;

    static int Main()
    {
        int sum = 0;
        IShape[] shapes = { new Rect(3, 4), new Square(5), new Triangle(6, 7) };
        foreach (var s in shapes)
        {
            sum += s.Describe();
            sum += s.Sides;
            sum += ((Shape)s).Kind.Length;
            sum += s.GetHashCode() & 7;
        }
        sum += Shape.Count;
        sum += ((IScale)shapes[0]).Scale(2);
        sum += shapes[2] is IScale ? 1000 : 1;
        sum += (shapes[1] as Rect)?.W ?? -50;
        sum += (shapes[2] as Rect)?.W ?? -50;

        var v1 = new Vec(1, 2);
        var v2 = v1 + new Vec(10, 20);
        v1.Move(5);
        sum += v1.Dot(v2) + v1.X + v2.Y;
        sum += Max(v1, v2).X;
        sum += Max(3, 9) + Max(5L, 2L).CompareTo(1L);
        sum += Make<Vec>(1) + Build<Vec>(4).Y;
        var big = new Big(100);
        sum += (int)big.Sum();
        var copy = big;
        copy.A = 0;
        sum += (int)(big.A - copy.A);

        var st = new Stack<int>();
        for (int i = 0; i < 20; i++) st.Push(i * 3);
        int popped = 0;
        while (st.Count > 0) popped += st.Pop();
        sum += popped;
        var vs = new Stack<Vec>();
        vs.Push(new Vec(1, 1));
        vs.Push(new Vec(2, 2));
        vs.Push(new Vec(3, 3));
        sum += vs.Pop().X + vs.Pop().Y;
        var n = new Node<string> { Value = "x", Next = new Node<string>() };
        sum += n.Value.Length + (n.Next.Value == null ? 100 : 0);

        sum += Statics.Computed + Statics.Log;
        sum += Lazy.Value + Statics.Log;

        int a = 4, b = 8;
        sum += Swap(ref a, ref b) * (a - b);
        string s1 = "left", s2 = "right";
        sum += Swap(ref s1, ref s2) + s1.Length;
        Fill(out int fa, out Vec fv);
        sum += fa + fv.Y;

        for (int i = 0; i < 9; i++) sum += Switch(i);
        sum += ColorValue(Color.Blue) + ColorValue((Color)2) + ColorValue((Color)9);
        sum += StackAlloc();
        sum += Box(41) + Box(new Vec(6, 0)) + Box(Color.Blue) + Box(null) + Box("s");
        object boxed = 77;
        sum += (int)boxed + (boxed is long ? 1000 : 0);
        sum += typeof(Rect) == typeof(Rect) ? 1 : 1000;
        sum += shapes[0].GetType() == typeof(Rect) ? 1 : 1000;
        sum += shapes[1].GetType() == typeof(Rect) ? 1000 : 1;
        long wide = int.MaxValue;
        wide += 10;
        sum += (int)(wide >> 20) + (int)(wide % 1000);
        return sum & 0xFF;
    }
}
