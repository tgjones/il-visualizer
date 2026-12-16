// Prints the size and field offsets that the real runtime chose for the types of `Layouts.Cases.All()` in a program.
// usage: dotnet layout.dll <program.dll>
// Class sizes are the BaseSize of the MethodTable (header and type pointer included). Field offsets are measured from
// the address of the object (the type pointer), or from the start of a value, so the first field of a class is at 8.
using System.Reflection;
using System.Reflection.Emit;
using System.Runtime.CompilerServices;
using System.Runtime.InteropServices;
using System.Text.Json;

var asm = Assembly.LoadFrom(Path.GetFullPath(args[0]));
var cases = (Type[])asm.GetType("Layouts.Cases")!.GetMethod("All")!.Invoke(null, null)!;
var results = new List<object>();
foreach (var t in cases)
{
    bool isValue = t.IsValueType;
    long size = isValue ? SizeOf(t) : Marshal.ReadInt32(t.TypeHandle.Value, 4);
    var fields = new List<object>();
    foreach (var f in t.GetFields(BindingFlags.Instance | BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.DeclaredOnly))
    {
        long? off = null;
        try { off = OffsetOf(t, f); } catch (Exception) { }
        fields.Add(new { name = f.Name, offset = off });
    }
    results.Add(new { name = Format(t), kind = isValue ? "struct" : "class", size, fields });
}
Console.WriteLine(JsonSerializer.Serialize(results, new JsonSerializerOptions { WriteIndented = true }));

static string Format(Type t)
{
    if (t.IsGenericType)
    {
        var def = t.GetGenericTypeDefinition();
        var name = def.IsNested ? Format(def.DeclaringType!) + "+" + def.Name : def.Namespace + "." + def.Name;
        return name + "<" + string.Join(",", t.GetGenericArguments().Select(Format)) + ">";
    }
    return t.IsNested ? Format(t.DeclaringType!) + "+" + t.Name : t.Namespace + "." + t.Name;
}

static long SizeOf(Type t)
{
    var m = new DynamicMethod("s", typeof(int), Type.EmptyTypes, typeof(Program).Module, true);
    var il = m.GetILGenerator();
    il.Emit(OpCodes.Sizeof, t);
    il.Emit(OpCodes.Ret);
    return ((Func<int>)m.CreateDelegate(typeof(Func<int>)))();
}

static long OffsetOf(Type t, FieldInfo f)
{
    bool isValue = t.IsValueType;
    var m = new DynamicMethod("o", typeof(nint), isValue ? Type.EmptyTypes : new[] { t }, typeof(Program).Module, true);
    var il = m.GetILGenerator();
    if (isValue)
    {
        var loc = il.DeclareLocal(t);
        il.Emit(OpCodes.Ldloca, loc);
        il.Emit(OpCodes.Initobj, t);
        il.Emit(OpCodes.Ldloca, loc);
        il.Emit(OpCodes.Ldflda, f);
        il.Emit(OpCodes.Ldloca, loc);
        il.Emit(OpCodes.Sub);
        il.Emit(OpCodes.Ret);
        return (nint)((Func<nint>)m.CreateDelegate(typeof(Func<nint>)))();
    }
    il.Emit(OpCodes.Ldarg_0);
    il.Emit(OpCodes.Ldflda, f);
    il.Emit(OpCodes.Ldarg_0);
    il.Emit(OpCodes.Ldflda, typeof(RawData).GetField("Data")!);
    il.Emit(OpCodes.Sub);
    il.Emit(OpCodes.Ldc_I4_8);
    il.Emit(OpCodes.Conv_I);
    il.Emit(OpCodes.Add);
    il.Emit(OpCodes.Ret);
    var d = m.CreateDelegate(typeof(Func<,>).MakeGenericType(t, typeof(nint)));
    return (nint)d.DynamicInvoke(new object?[] { RuntimeHelpers.GetUninitializedObject(t) })!;
}

class RawData { public byte Data; }
