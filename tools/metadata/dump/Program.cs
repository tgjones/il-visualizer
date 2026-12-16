// Prints the metadata of an assembly as text, with System.Reflection.Metadata. src/pe/dump.ts prints the same text
// from the TypeScript reader, and tools/metadata/check.ts compares the two.
// usage: dump <file.dll|file.dll.br> <enum library dir>
using System.Collections.Immutable;
using System.Globalization;
using System.IO.Compression;
using System.Reflection.Metadata;
using System.Reflection.Metadata.Ecma335;
using System.Reflection.PortableExecutable;
using System.Security.Cryptography;
using System.Text;

if (args.Length != 2) { Console.Error.WriteLine("usage: dump <file> <pack dir>"); return 2; }

static byte[] ReadLibrary(string path) {
    var bytes = File.ReadAllBytes(path);
    if (!path.EndsWith(".br")) return bytes;
    using var z = new BrotliStream(new MemoryStream(bytes), CompressionMode.Decompress);
    using var o = new MemoryStream();
    z.CopyTo(o);
    return o.ToArray();
}

var enums = new Dictionary<string, PrimitiveTypeCode>();
foreach (var f in Directory.GetFiles(args[1], "*.dll.br")) {
    using var pe0 = new PEReader(new MemoryStream(ReadLibrary(f)));
    if (!pe0.HasMetadata) continue;
    var r0 = pe0.GetMetadataReader();
    foreach (var th in r0.TypeDefinitions) {
        var t = r0.GetTypeDefinition(th);
        if (t.BaseType.IsNil) continue;
        string bn, bns;
        if (t.BaseType.Kind == HandleKind.TypeReference) { var bt = r0.GetTypeReference((TypeReferenceHandle)t.BaseType); bn = r0.GetString(bt.Name); bns = r0.GetString(bt.Namespace); }
        else if (t.BaseType.Kind == HandleKind.TypeDefinition) { var bt = r0.GetTypeDefinition((TypeDefinitionHandle)t.BaseType); bn = r0.GetString(bt.Name); bns = r0.GetString(bt.Namespace); }
        else continue;
        if (bn != "Enum" || bns != "System") continue;
        foreach (var fh in t.GetFields()) {
            var fd = r0.GetFieldDefinition(fh);
            if (r0.GetString(fd.Name) != "value__") continue;
            var s = fd.DecodeSignature(new SigProvider(), null);
            enums[Names.Full(r0, th)] = Enum.Parse<PrimitiveTypeCode>(s);
        }
    }
}

using var pe = new PEReader(new MemoryStream(ReadLibrary(args[0])));
var md = pe.GetMetadataReader();
var sp = new SigProvider();
var ap = new AttrProvider(enums);
var o = new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false), 1 << 16) { NewLine = "\n" };

string Tok(EntityHandle h) => "0x" + (h.IsNil ? 0 : MetadataTokens.GetToken(h)).ToString("x8");
string Hex(int v) => "0x" + v.ToString("x");
string Q(string? s) {
    if (s is null) return "null";
    var b = new StringBuilder("\"");
    foreach (var c in s) {
        if (c >= 0x20 && c <= 0x7e && c != '"' && c != '\\') b.Append(c);
        else b.Append("\\u").Append(((int)c).ToString("x4"));
    }
    return b.Append('"').ToString();
}
string Str(StringHandle h) => md.GetString(h);
string Bytes(BlobHandle h) => Convert.ToHexString(md.GetBlobBytes(h)).ToLowerInvariant();
string Ver(Version v) => $"{v.Major}.{v.Minor}.{v.Build}.{v.Revision}";

void GenericParams(GenericParameterHandleCollection c, string indent) {
    foreach (var gh in c) {
        var g = md.GetGenericParameter(gh);
        var cons = g.GetConstraints().Select(ch => Tok(md.GetGenericParameterConstraint(ch).Type));
        o.WriteLine($"{indent}gparam {g.Index} flags={Hex((int)g.Attributes)} {Q(Str(g.Name))} constraints=[{string.Join(",", cons)}]");
    }
}

o.WriteLine($"module {Q(Str(md.GetModuleDefinition().Name))}");
var counts = new List<string>();
for (int t = 0; t <= 44; t++) { int n = md.GetTableRowCount((TableIndex)t); if (n > 0) counts.Add($"{t:x2}:{n}"); }
o.WriteLine($"rows {string.Join(" ", counts)}");
var ad = md.GetAssemblyDefinition();
o.WriteLine($"assembly {Q(Str(ad.Name))} {Ver(ad.Version)} flags={Hex((int)ad.Flags)} culture={Q(Str(ad.Culture))} key={Bytes(ad.PublicKey)} hashalg={Hex((int)ad.HashAlgorithm)}");
foreach (var h in md.AssemblyReferences) {
    var a = md.GetAssemblyReference(h);
    o.WriteLine($"asmref 0x{MetadataTokens.GetToken(h):x8} {Q(Str(a.Name))} {Ver(a.Version)} flags={Hex((int)a.Flags)} culture={Q(Str(a.Culture))} key={Bytes(a.PublicKeyOrToken)} hash={Bytes(a.HashValue)}");
}
for (int i = 1; i <= md.GetTableRowCount(TableIndex.ModuleRef); i++) {
    var h = MetadataTokens.ModuleReferenceHandle(i);
    o.WriteLine($"moduleref {Tok(h)} {Q(Str(md.GetModuleReference(h).Name))}");
}
foreach (var h in md.TypeReferences) {
    var t = md.GetTypeReference(h);
    o.WriteLine($"typeref {Tok(h)} scope={Tok(t.ResolutionScope)} {Q(Str(t.Namespace))} {Q(Str(t.Name))}");
}
foreach (var h in md.ExportedTypes) {
    var e = md.GetExportedType(h);
    o.WriteLine($"exported {Tok(h)} flags={Hex((int)e.Attributes)} {Q(Str(e.Namespace))} {Q(Str(e.Name))} impl={Tok(e.Implementation)} id={e.GetTypeDefinitionId()}");
}

foreach (var th in md.TypeDefinitions) {
    var t = md.GetTypeDefinition(th);
    var lay = t.GetLayout();
    var layout = lay.IsDefault ? "-" : $"{lay.PackingSize}/{lay.Size}";
    o.WriteLine($"typedef {Tok(th)} flags={Hex((int)t.Attributes)} {Q(Str(t.Namespace))} {Q(Str(t.Name))} extends={Tok(t.BaseType)} outer={Tok(t.GetDeclaringType())} layout={layout}");
    foreach (var ih in t.GetInterfaceImplementations()) o.WriteLine($"  iface {Tok(md.GetInterfaceImplementation(ih).Interface)}");
    GenericParams(t.GetGenericParameters(), "  ");
    foreach (var mh in t.GetMethodImplementations()) {
        var mi = md.GetMethodImplementation(mh);
        o.WriteLine($"  impl body={Tok(mi.MethodBody)} decl={Tok(mi.MethodDeclaration)}");
    }
    foreach (var fh in t.GetFields()) {
        var f = md.GetFieldDefinition(fh);
        o.WriteLine($"  field {Tok(fh)} flags={Hex((int)f.Attributes)} {Q(Str(f.Name))} sig={f.DecodeSignature(sp, null)} offset={f.GetOffset()} rva={f.GetRelativeVirtualAddress()}");
    }
    foreach (var mh in t.GetMethods()) {
        var m = md.GetMethodDefinition(mh);
        var imp = m.GetImport();
        var impText = imp.Module.IsNil && imp.Name.IsNil ? "-" : $"{Q(Str(imp.Name))},{Hex((int)imp.Attributes)},{Tok(imp.Module)}";
        o.WriteLine($"  method {Tok(mh)} flags={Hex((int)m.Attributes)} impl={Hex((int)m.ImplAttributes)} {Q(Str(m.Name))} rva={m.RelativeVirtualAddress} sig={Sig.Method(m.DecodeSignature(sp, null))} import={impText}");
        GenericParams(m.GetGenericParameters(), "    ");
        foreach (var ph in m.GetParameters()) {
            var p = md.GetParameter(ph);
            o.WriteLine($"    param {Tok(ph)} seq={p.SequenceNumber} flags={Hex((int)p.Attributes)} {Q(Str(p.Name))}");
        }
        if (m.RelativeVirtualAddress != 0) {
            var b = pe.GetMethodBody(m.RelativeVirtualAddress);
            var il = b.GetILBytes()!;
            var locals = b.LocalSignature.IsNil ? ImmutableArray<string>.Empty : md.GetStandaloneSignature(b.LocalSignature).DecodeLocalSignature(sp, null);
            var eh = b.ExceptionRegions.Select(e => {
                var range = $"try={e.TryOffset}+{e.TryLength} handler={e.HandlerOffset}+{e.HandlerLength}";
                return e.Kind switch {
                    ExceptionRegionKind.Catch => $"catch({range} type={Tok(e.CatchType)})",
                    ExceptionRegionKind.Filter => $"filter({range} filter={e.FilterOffset})",
                    ExceptionRegionKind.Finally => $"finally({range})",
                    _ => $"fault({range})",
                };
            });
            var hash = Convert.ToHexString(SHA1.HashData(il)).ToLowerInvariant()[..8];
            o.WriteLine($"    body code={il.Length} stack={b.MaxStack} init={(b.LocalVariablesInitialized ? "true" : "false")} locals=[{string.Join(";", locals)}] hash={hash} eh=[{string.Join(" ", eh)}]");
        }
    }
    foreach (var ph in t.GetProperties()) {
        var p = md.GetPropertyDefinition(ph);
        var a = p.GetAccessors();
        o.WriteLine($"  property {Tok(ph)} flags={Hex((int)p.Attributes)} {Q(Str(p.Name))} sig={Sig.Method(p.DecodeSignature(sp, null))} get={Tok(a.Getter)} set={Tok(a.Setter)} others=[{string.Join(",", a.Others.Select(x => Tok(x)))}]");
    }
    foreach (var eh in t.GetEvents()) {
        var e = md.GetEventDefinition(eh);
        var a = e.GetAccessors();
        o.WriteLine($"  event {Tok(eh)} flags={Hex((int)e.Attributes)} {Q(Str(e.Name))} type={Tok(e.Type)} add={Tok(a.Adder)} remove={Tok(a.Remover)} raise={Tok(a.Raiser)} others=[{string.Join(",", a.Others.Select(x => Tok(x)))}]");
    }
}

for (int i = 1; i <= md.GetTableRowCount(TableIndex.TypeSpec); i++) {
    var h = MetadataTokens.TypeSpecificationHandle(i);
    o.WriteLine($"typespec {Tok(h)} {md.GetTypeSpecification(h).DecodeSignature(sp, null)}");
}
foreach (var h in md.MemberReferences) {
    var m = md.GetMemberReference(h);
    var text = m.GetKind() == MemberReferenceKind.Field ? $"field {m.DecodeFieldSignature(sp, null)}" : $"method {Sig.Method(m.DecodeMethodSignature(sp, null))}";
    o.WriteLine($"memberref {Tok(h)} parent={Tok(m.Parent)} {Q(Str(m.Name))} {text}");
}
for (int i = 1; i <= md.GetTableRowCount(TableIndex.MethodSpec); i++) {
    var h = MetadataTokens.MethodSpecificationHandle(i);
    var ms = md.GetMethodSpecification(h);
    o.WriteLine($"methodspec {Tok(h)} method={Tok(ms.Method)} args=[{string.Join(";", ms.DecodeSignature(sp, null))}]");
}
for (int i = 1; i <= md.GetTableRowCount(TableIndex.StandAloneSig); i++) {
    var h = MetadataTokens.StandaloneSignatureHandle(i);
    var s = md.GetStandaloneSignature(h);
    var text = s.GetKind() == StandaloneSignatureKind.LocalVariables ? $"locals [{string.Join(";", s.DecodeLocalSignature(sp, null))}]" : $"method {Sig.Method(s.DecodeMethodSignature(sp, null))}";
    o.WriteLine($"standalone {Tok(h)} {text}");
}

string V(CustomAttributeTypedArgument<string> a) {
    var v = a.Value;
    if (v is null) return a.Type == "System.Type" ? "type(null)" : "null";
    if (v is ImmutableArray<CustomAttributeTypedArgument<string>> arr) return "[" + string.Join(",", arr.Select(V)) + "]";
    if (a.Type == "System.Type") return $"type({v})";
    return v switch {
        bool b => b ? "true" : "false",
        string s => Q(s),
        char c => $"c'{(int)c:x}'",
        float f => $"f32:{BitConverter.SingleToUInt32Bits(f):x}",
        double d => $"f64:{BitConverter.DoubleToUInt64Bits(d):x}",
        _ => Convert.ToString(v, CultureInfo.InvariantCulture)!,
    };
}
foreach (var h in md.CustomAttributes) {
    var ca = md.GetCustomAttribute(h);
    var head = $"attr {Tok(h)} parent={Tok(ca.Parent)} ctor={Tok(ca.Constructor)}";
    try {
        var val = ca.DecodeValue(ap);
        var named = val.NamedArguments.Select(n => $"{(n.Kind == CustomAttributeNamedArgumentKind.Field ? "F" : "P")}:{n.Name}={V(new CustomAttributeTypedArgument<string>(n.Type, n.Value))}");
        o.WriteLine($"{head} fixed=[{string.Join(",", val.FixedArguments.Select(V))}] named=[{string.Join(",", named)}]");
    } catch (Exception) {
        o.WriteLine($"{head} ERROR");
    }
}
o.Flush();
return 0;

static class Names {
    public static string Full(MetadataReader r, TypeDefinitionHandle h) {
        var t = r.GetTypeDefinition(h);
        var n = r.GetString(t.Name);
        var d = t.GetDeclaringType();
        if (!d.IsNil) return Full(r, d) + "+" + n;
        var ns = r.GetString(t.Namespace);
        return ns.Length == 0 ? n : ns + "." + n;
    }
    public static string Full(MetadataReader r, TypeReferenceHandle h) {
        var t = r.GetTypeReference(h);
        var n = r.GetString(t.Name);
        if (t.ResolutionScope.Kind == HandleKind.TypeReference) return Full(r, (TypeReferenceHandle)t.ResolutionScope) + "+" + n;
        var ns = r.GetString(t.Namespace);
        return ns.Length == 0 ? n : ns + "." + n;
    }
}

static class Sig {
    public static string Method(MethodSignature<string> s) {
        var ps = s.ParameterTypes.ToList();
        if (s.RequiredParameterCount < ps.Count) ps.Insert(s.RequiredParameterCount, "...");
        var h = s.Header;
        var hdr = $"cc={(int)h.CallingConvention}{(h.IsInstance ? " this" : "")}{(h.HasExplicitThis ? " explicit" : "")}{(s.GenericParameterCount > 0 ? $" generic={s.GenericParameterCount}" : "")}";
        return $"[{hdr}] {s.ReturnType}({string.Join(",", ps)})";
    }
}

sealed class SigProvider : ISignatureTypeProvider<string, object?> {
    static string Kind(byte k) => k == 0x11 ? "valuetype" : k == 0x12 ? "class" : "type";
    public string GetPrimitiveType(PrimitiveTypeCode c) => c.ToString();
    public string GetTypeFromDefinition(MetadataReader r, TypeDefinitionHandle h, byte k) => $"{Kind(k)}:0x{MetadataTokens.GetToken(h):x8}";
    public string GetTypeFromReference(MetadataReader r, TypeReferenceHandle h, byte k) => $"{Kind(k)}:0x{MetadataTokens.GetToken(h):x8}";
    public string GetTypeFromSpecification(MetadataReader r, object? c, TypeSpecificationHandle h, byte k) => $"{Kind(k)}:0x{MetadataTokens.GetToken(h):x8}";
    public string GetSZArrayType(string e) => e + "[]";
    public string GetArrayType(string e, ArrayShape s) => $"{e}[{s.Rank};{string.Join(",", s.Sizes)};{string.Join(",", s.LowerBounds)}]";
    public string GetByReferenceType(string e) => e + "&";
    public string GetPointerType(string e) => e + "*";
    public string GetGenericInstantiation(string g, ImmutableArray<string> a) => $"{g}<{string.Join(",", a)}>";
    public string GetGenericMethodParameter(object? c, int i) => "!!" + i;
    public string GetGenericTypeParameter(object? c, int i) => "!" + i;
    public string GetFunctionPointerType(MethodSignature<string> s) => $"fnptr({Sig.Method(s)})";
    public string GetModifiedType(string m, string u, bool required) => $"{(required ? "modreq" : "modopt")}({m[(m.IndexOf(':') + 1)..]}) {u}";
    public string GetPinnedType(string e) => "pinned " + e;
}

sealed class AttrProvider : ICustomAttributeTypeProvider<string> {
    readonly Dictionary<string, PrimitiveTypeCode> enums;
    public AttrProvider(Dictionary<string, PrimitiveTypeCode> e) { enums = e; }
    static string Strip(string name) {
        int depth = 0;
        for (int i = 0; i < name.Length; i++) {
            var c = name[i];
            if (c == '[') depth++;
            else if (c == ']') depth--;
            else if (c == ',' && depth == 0) return name[..i];
        }
        return name;
    }
    public string GetPrimitiveType(PrimitiveTypeCode c) => c.ToString();
    public string GetSystemType() => "System.Type";
    public string GetSZArrayType(string e) => e + "[]";
    public string GetTypeFromDefinition(MetadataReader r, TypeDefinitionHandle h, byte k) => Names.Full(r, h);
    public string GetTypeFromReference(MetadataReader r, TypeReferenceHandle h, byte k) => Names.Full(r, h);
    public string GetTypeFromSerializedName(string name) => Strip(name);
    public PrimitiveTypeCode GetUnderlyingEnumType(string type) => enums[type];
    public bool IsSystemType(string type) => type == "System.Type";
}
