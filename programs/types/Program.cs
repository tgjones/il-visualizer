using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;

namespace Layouts
{
    // ---- Classes (auto layout) ---------------------------------------------------------------------------------
    public class Empty { }
    public class OneInt { public int A; }
    public class OneByte { public byte A; }
    public class Mixed
    {
        public byte B1; public long L; public string S = ""; public short Sh; public int I; public object? O;
        public bool Flag; public char C; public double D; public float F;
    }
    public class MixedDerived : Mixed { public byte Extra; public long More; public string? T; }
    public class ByteBase { public byte X; }
    public class ByteDerived : ByteBase { public byte Y; }
    public class IntBase { public int A; }
    public class LongDerived : IntBase { public long B; }
    public class GapBase { public int A; public byte B; }
    public class GapDerived : GapBase { public byte C; public short D; public int E; public long F; }
    public class RefBase { public string? S; public byte B; }
    public class RefDerived : RefBase { public object? O; public byte C; }
    public class WithStruct { public byte B; public Small S; public int I; public Big Bg; }
    public class GapMulti : ByteBase { public byte B1; public byte B2; public byte B3; public short S; public int I; public long L; }
    public class VtOrder { public Small S; public byte B; public int I; public ByteInt Z; public Big G; }
    public class VtOrder2 { public Big G; public Small S; public ByteInt Z; public long L; }
    public class VtRef { public int I; public WithRef W; public byte B; public Small S; public string? Str; }
    public class EnumClass { public byte A; public Color64 B; public Color8 C; public Color32 D; public short E; }
    public class SeqBoolClass { public byte A; public bool B; public long C; public char D; }
    [StructLayout(LayoutKind.Sequential)]
    public class SeqBoolClass2 { public byte A; public bool B; public long C; public char D; }
    public class PtrClass { public byte A; public nint B; public byte C; public unsafe void* D; public int E; }
    public class P4 { public int A; }
    public class D4 : P4 { public int X; public long Y; public byte Z; }
    public class Arrays { public int[]? A; public byte B; public string[,]? M; }
    public class Chain1 { public byte A; }
    public class Chain2 : Chain1 { public int B; }
    public class Chain3 : Chain2 { public byte C; public short D; }
    [StructLayout(LayoutKind.Sequential)]
    public class SeqClass { public byte A; public long B; public int C; }
    [StructLayout(LayoutKind.Sequential)]
    public class SeqClassRef { public byte A; public string? S; public int C; }
    [StructLayout(LayoutKind.Explicit)]
    public class ExplicitClass { [FieldOffset(0)] public int A; [FieldOffset(8)] public long B; [FieldOffset(4)] public byte C; }
    [StructLayout(LayoutKind.Explicit)]
    public class ExplicitRefClass { [FieldOffset(0)] public object? O; [FieldOffset(8)] public int A; [FieldOffset(16)] public string? S; }
    [StructLayout(LayoutKind.Explicit, Size = 64)]
    public class ExplicitSizedClass { [FieldOffset(8)] public int A; }

    // ---- Structs -----------------------------------------------------------------------------------------------
    public struct EmptyStruct { }
    public struct SeqBool { public byte A; public bool B; public long C; public char D; }
    public struct SeqWithAuto { public byte A; public AutoStruct B; public byte C; }
    public struct SeqWithTuple { public byte A; public (int, long, byte) B; public byte C; }
    public struct SeqWithEnum { public byte A; public Color32 B; public byte C; }
    public struct SeqWithNullable { public byte A; public int? B; public byte C; public long D; }
    public struct Ptrs { public byte A; public unsafe void* B; public nint C; public byte D; }
    [StructLayout(LayoutKind.Explicit)]
    public struct ExplicitNested { [FieldOffset(0)] public ByteInt A; [FieldOffset(2)] public long B; }
    [StructLayout(LayoutKind.Explicit)]
    public struct ExplicitWithRefStruct { [FieldOffset(0)] public WithRef A; [FieldOffset(16)] public byte B; }
    public struct Small { public byte A; }
    public struct ByteInt { public byte A; public int B; }
    public struct ByteLongShort { public byte A; public long B; public short C; }
    public struct Big { public long A; public long B; public byte C; }
    public struct Nested { public Small S; public ByteInt B; public byte Z; public Big Bg; }
    public struct WithRef { public byte A; public string? S; public int B; }
    public struct WithRefs { public byte A; public object? O1; public short B; public string? O2; public long L; }
    public struct NestedRef { public byte A; public WithRef R; public int B; }
    public struct Enums { public Color8 A; public Color16 B; public Color64 C; public byte D; }
    public enum Color8 : byte { Red, Green }
    public enum Color16 : short { Red, Green }
    public enum Color32 { Red, Green }
    public enum Color64 : long { Red, Green }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    public struct Packed1 { public byte A; public int B; public long C; public short D; }
    [StructLayout(LayoutKind.Sequential, Pack = 2)]
    public struct Packed2 { public byte A; public int B; public long C; }
    [StructLayout(LayoutKind.Sequential, Pack = 4)]
    public struct Packed4 { public byte A; public int B; public long C; }
    [StructLayout(LayoutKind.Sequential, Pack = 8)]
    public struct Packed8 { public byte A; public int B; public long C; }
    [StructLayout(LayoutKind.Sequential, Pack = 1)]
    public struct PackedRef { public byte A; public string? S; }
    [StructLayout(LayoutKind.Auto)]
    public struct AutoStruct { public byte A; public long B; public short C; public int D; }
    [StructLayout(LayoutKind.Sequential, Size = 32)]
    public struct SizedStruct { public byte A; public int B; }
    [StructLayout(LayoutKind.Sequential, Size = 2)]
    public struct SmallSizedStruct { public int A; }
    [StructLayout(LayoutKind.Explicit)]
    public struct Union { [FieldOffset(0)] public int I; [FieldOffset(0)] public float F; [FieldOffset(0)] public byte B; [FieldOffset(4)] public short S; }
    [StructLayout(LayoutKind.Explicit)]
    public struct UnionRef { [FieldOffset(0)] public object? O; [FieldOffset(8)] public long L; [FieldOffset(8)] public double D; }
    [StructLayout(LayoutKind.Explicit, Size = 24)]
    public struct ExplicitSized { [FieldOffset(4)] public int A; }
    [StructLayout(LayoutKind.Explicit)]
    public struct ExplicitUnaligned { [FieldOffset(1)] public byte A; [FieldOffset(2)] public short B; [FieldOffset(8)] public long C; }
    [InlineArray(4)] public struct IntBuf { public int E; }
    [InlineArray(3)] public struct ByteBuf { public byte E; }
    [InlineArray(2)] public struct RefBuf { public object? E; }
    [InlineArray(5)] public struct ShortBuf { public short E; }
    [InlineArray(3)] public struct StructBuf { public ByteInt E; }
    public struct WithBuf { public byte A; public IntBuf B; public byte C; }
    public ref struct RefStruct { public ref int R; public int Len; public ref byte R2; }
    public ref struct ByteRefOnly { public ref byte R; }

    // ---- Generics ----------------------------------------------------------------------------------------------
    public struct Pair<T1, T2> { public T1 A; public T2 B; }
    public struct Single<T> { public T A; public byte Z; }
    public class Box<T> { public T? Value; public byte Tag; }
    public class Node<T> { public Node<T>? Next; public T? Item; public int Count; }
    public class GenBase<T> { public T? A; public int N; }
    public class GenDerived<T> : GenBase<T> { public T? B; public byte M; }
    public class Outer { public class Inner { public int A; public byte B; } public struct InnerS { public byte A; public long B; } }
    public class SelfRef { public Pair<SelfRef?, int> P; public byte B; }

    // ---- Alignment of nested values ----------------------------------------------------------------------------
    public struct Wrap<T> { public byte A; public T B; }

    // ---- Dispatch ----------------------------------------------------------------------------------------------
    public interface IA { int F(); int G(int x); }
    public interface IB : IA { int H(); }
    public interface IDefault { int Name() => 1; int Other() => 2; }
    public interface IDefaultOverride : IDefault { int IDefault.Name() => 10; }
    public interface IStatic<T> where T : IStatic<T> { static abstract T Zero { get; } static abstract int Id(); static virtual int Twice() => 2; }
    public interface ICov<out T> { T Get(); }
    public interface IContra<in T> { void Put(T t); }
    public class Animal { public virtual string Speak() => "..."; public virtual int Legs() => 4; public string Name() => "animal"; public virtual string Both() => "a"; }
    public class Dog : Animal { public override string Speak() => "woof"; public new virtual string Name() => "dog"; public virtual string Fetch() => "ball"; }
    public class Puppy : Dog { public override string Speak() => "yip"; public override int Legs() => 4; public sealed override string Both() => "p"; }
    public abstract class Shape { public abstract double Area(); public virtual string Label() => "shape"; }
    public class Square : Shape, IA { public override double Area() => 1; public int F() => 1; public int G(int x) => x; }
    public class ImplB : IB { public int F() => 1; public int G(int x) => x; public int H() => 3; }
    public class ExplicitImpl : IA { int IA.F() => 5; int IA.G(int x) => x + 1; public int F() => 100; }
    public class BaseImpl { public virtual int F() => 1; public int G(int x) => x; }
    public class DerivedImpl : BaseImpl, IA { public override int F() => 2; }
    public class UsesDefault : IDefault { public int Other() => 22; }
    public class UsesOverride : IDefaultOverride { }
    public class DiamondImpl : IDefault, IDefaultOverride { }
    public struct Meters : IStatic<Meters> { public int V; public static Meters Zero => default; public static int Id() => 7; }
    public class CovImpl : ICov<string>, IContra<object> { public string Get() => ""; public void Put(object o) { } }
    public class Generic<T> : IA { public virtual T? Get() => default; public int F() => 1; public int G(int x) => x; public virtual void Set(T t) { } }
    public class GenericStr : Generic<string> { public override string? Get() => "s"; public override void Set(string t) { } }

    public static class Cases
    {
        public static Type[] All() => new[]
        {
            typeof(Empty), typeof(OneInt), typeof(OneByte), typeof(Mixed), typeof(MixedDerived), typeof(ByteBase), typeof(ByteDerived),
            typeof(IntBase), typeof(LongDerived), typeof(GapBase), typeof(GapDerived), typeof(RefBase), typeof(RefDerived),
            typeof(WithStruct), typeof(Arrays), typeof(Chain1), typeof(Chain2), typeof(Chain3), typeof(SeqClass), typeof(SeqClassRef),
            typeof(ExplicitClass), typeof(ExplicitRefClass), typeof(ExplicitSizedClass),
            typeof(EmptyStruct), typeof(Small), typeof(ByteInt), typeof(ByteLongShort), typeof(Big), typeof(Nested), typeof(WithRef),
            typeof(WithRefs), typeof(NestedRef), typeof(Enums), typeof(Packed1), typeof(Packed2), typeof(Packed4), typeof(Packed8),
            typeof(PackedRef), typeof(AutoStruct), typeof(SizedStruct), typeof(SmallSizedStruct), typeof(Union), typeof(UnionRef),
            typeof(ExplicitSized), typeof(ExplicitUnaligned), typeof(IntBuf), typeof(ByteBuf), typeof(RefBuf), typeof(ShortBuf),
            typeof(StructBuf), typeof(WithBuf), typeof(RefStruct), typeof(ByteRefOnly),
            typeof(Pair<byte, long>), typeof(Pair<string, int>), typeof(Pair<Pair<byte, int>, byte>), typeof(Pair<long, byte>),
            typeof(Single<byte>), typeof(Single<long>), typeof(Single<string>), typeof(Single<Small>), typeof(Box<int>), typeof(Box<string>),
            typeof(Box<Pair<byte, long>>), typeof(Node<int>), typeof(Node<string>), typeof(GenBase<byte>), typeof(GenDerived<byte>),
            typeof(GenDerived<long>), typeof(GenDerived<string>), typeof(Outer.Inner), typeof(Outer.InnerS), typeof(SelfRef),
            typeof(EnumClass), typeof(SeqBoolClass), typeof(SeqBoolClass2), typeof(PtrClass), typeof(SeqBool), typeof(SeqWithAuto), typeof(SeqWithTuple),
            typeof(SeqWithEnum), typeof(SeqWithNullable), typeof(Ptrs), typeof(ExplicitNested), typeof(ExplicitWithRefStruct), typeof(GapMulti), typeof(VtOrder), typeof(VtOrder2), typeof(VtRef), typeof(D4),
            typeof(Wrap<Int128>), typeof(Wrap<decimal>), typeof(Wrap<Guid>), typeof(Wrap<DateTime>), typeof(Wrap<Union>), typeof(Wrap<IntBuf>),
            typeof(Wrap<Packed1>), typeof(Wrap<WithRef>), typeof(Wrap<EmptyStruct>), typeof(Wrap<UInt128>), typeof(Wrap<Half>), typeof(Wrap<Big>),
            typeof(Wrap<Packed4>), typeof(Wrap<RefBuf>), typeof(Wrap<ExplicitUnaligned>), typeof(Wrap<AutoStruct>),
            // Library types
            typeof(Guid), typeof(DateTime), typeof(TimeSpan), typeof(decimal), typeof(Int128), typeof(UInt128), typeof(Half), typeof(char),
            typeof(nint), typeof(double), typeof(bool), typeof(KeyValuePair<int, string>), typeof(KeyValuePair<long, byte>),
            typeof(int?), typeof(long?), typeof(byte?), typeof((int, long, byte)), typeof(ValueTuple<string, int>),
            typeof(Span<int>), typeof(ReadOnlySpan<char>), typeof(Memory<byte>), typeof(ArraySegment<int>),
            typeof(List<int>), typeof(List<string>), typeof(Dictionary<string, int>), typeof(Exception), typeof(Lazy<int>),
            typeof(Stack<int>), typeof(HashSet<long>), typeof(Version), typeof(Random), typeof(System.Text.StringBuilder),
            typeof(Color8), typeof(Color32), typeof(Color64), typeof(DayOfWeek),
        };
    }

    public static class Program
    {
        public static int Main()
        {
            Console.WriteLine(Cases.All().Length);
            return 0;
        }
    }
}
