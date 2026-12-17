// Compares each library of the original runtime pack with the trimmed one: every type and method must still exist.
using System.Collections.Immutable;
using System.Reflection.Metadata;
using System.Reflection.PortableExecutable;

if (args.Length != 2) { Console.Error.WriteLine("usage: verify <original dir> <trimmed dir>"); return 2; }
int missingTotal = 0, libs = 0;
foreach (var orig in Directory.GetFiles(args[0], "*.dll").OrderBy(f => f)) {
    var name = Path.GetFileName(orig);
    var trimmed = Path.Combine(args[1], name);
    // Native libraries (no metadata) are not part of the pack.
    HashSet<string> a;
    try { a = Members(orig); } catch (BadImageFormatException) { continue; }
    libs++;
    if (!File.Exists(trimmed)) { Console.Error.WriteLine($"MISSING LIBRARY {name}"); missingTotal++; continue; }
    var b = Members(trimmed);
    var missing = a.Where(m => !b.Contains(m)).ToList();
    if (missing.Count > 0) {
        missingTotal += missing.Count;
        Console.Error.WriteLine($"{name}: {missing.Count} missing, e.g. {string.Join("; ", missing.Take(5))}");
    }
}
Console.WriteLine($"{libs} libraries checked, {missingTotal} missing");
return missingTotal == 0 ? 0 : 1;

static HashSet<string> Members(string path) {
    using var pe = new PEReader(File.OpenRead(path));
    if (!pe.HasMetadata) throw new BadImageFormatException();
    var md = pe.GetMetadataReader();
    var set = new HashSet<string>();
    foreach (var th in md.TypeDefinitions) {
        var t = md.GetTypeDefinition(th);
        var tn = TypeName(md, th);
        set.Add("T " + tn);
        foreach (var mh in t.GetMethods()) {
            var m = md.GetMethodDefinition(mh);
            var sig = m.DecodeSignature(new Sig(), null);
            set.Add($"M {tn}::{md.GetString(m.Name)}({string.Join(",", sig.ParameterTypes)}){sig.ReturnType}");
        }
        foreach (var fh in t.GetFields()) set.Add($"F {tn}::{md.GetString(md.GetFieldDefinition(fh).Name)}");
    }
    return set;
}

static string TypeName(MetadataReader md, TypeDefinitionHandle h) {
    var t = md.GetTypeDefinition(h);
    var n = md.GetString(t.Name);
    var decl = t.GetDeclaringType();
    return decl.IsNil ? $"{md.GetString(t.Namespace)}.{n}" : $"{TypeName(md, decl)}+{n}";
}

sealed class Sig : ISignatureTypeProvider<string, object?> {
    public string GetPrimitiveType(PrimitiveTypeCode c) => c.ToString();
    public string GetTypeFromDefinition(MetadataReader r, TypeDefinitionHandle h, byte k) => "d" + r.GetString(r.GetTypeDefinition(h).Name);
    public string GetTypeFromReference(MetadataReader r, TypeReferenceHandle h, byte k) => "r" + r.GetString(r.GetTypeReference(h).Name);
    public string GetTypeFromSpecification(MetadataReader r, object? c, TypeSpecificationHandle h, byte k) => r.GetTypeSpecification(h).DecodeSignature(this, c);
    public string GetSZArrayType(string e) => e + "[]";
    public string GetArrayType(string e, ArrayShape s) => e + "[" + s.Rank + "]";
    public string GetByReferenceType(string e) => e + "&";
    public string GetPointerType(string e) => e + "*";
    public string GetGenericInstantiation(string g, ImmutableArray<string> a) => g + "<" + string.Join(",", a) + ">";
    public string GetGenericMethodParameter(object? c, int i) => "!!" + i;
    public string GetGenericTypeParameter(object? c, int i) => "!" + i;
    public string GetFunctionPointerType(MethodSignature<string> s) => "fnptr";
    public string GetModifiedType(string m, string u, bool r) => u;
    public string GetPinnedType(string e) => e + " pinned";
}
