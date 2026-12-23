using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>Closed, bounded, pure execution of existing transformation authority.</summary>
public sealed class SemanticTransformationProgram
{
    private static readonly HashSet<string> Supported = new(("literal path object array let if equals structural-equals greater-than add subtract multiply divide modulo includes lookup " +
        "format join try-parse-json call refuse matches type length unique object-entries object-from-entries json-canonical map filter find some every document-select merge").Split(' '));
    private static readonly Dictionary<string, int> Ceilings = new() { ["steps"] = 200000, ["depth"] = 64, ["nodes"] = 20000, ["stringLength"] = 262144, ["documentBytes"] = 16777216 };
    private readonly Dictionary<string, JsonObject> _expressions = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string[]> _documentInputs = new(StringComparer.Ordinal);
    internal readonly Dictionary<string, int> Limits = new(StringComparer.Ordinal);

    internal static Exception Refuse(string code) => new SemanticTransformationRefusalException(code);
    private static string? ScalarText(JsonNode? value) => value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;
    private static bool Exact(JsonNode? value, IEnumerable<string> required, IEnumerable<string>? optional = null) =>
        value is JsonObject obj && required.All(obj.ContainsKey) && obj.All(field => required.Concat(optional ?? []).Contains(field.Key));
    private static IEnumerable<string> Names(JsonObject spec, string key) => (spec[key] as JsonArray ?? []).Select(node => node!.GetValue<string>());

    // The program contract, admitted by the kernel's own contract admission: its
    // outer shape and its expressions are two contracts because each refuses
    // with its own code. Read once per process, by the first program loaded.
    private const string EnvelopeContract = "envelope", ExpressionContract = "expression";
    private static readonly Lazy<SemanticContractCatalogAdmission> ProgramContract = new(() =>
    {
        static JsonNode Read(string name)
        {
            using var stream = typeof(SemanticTransformationProgram).Assembly.GetManifestResourceStream(name)
                ?? throw new InvalidOperationException($"SEJ_CONTRACT_RESOURCE_MISSING: '{name}'");
            return JsonNode.Parse(stream)!;
        }
        var authority = Read("Sej.Contract.Authority");
        JsonObject Definition(string name) =>
            new() { ["schema"] = new JsonObject { ["$ref"] = $"{ScalarText(authority["$id"])}#/$defs/{name}" } };
        return new(new JsonObject
        {
            ["contracts"] = new JsonObject
            {
                [EnvelopeContract] = Definition("programEnvelope"),
                [ExpressionContract] = Definition("programExpression"),
                ["authority"] = new JsonObject { ["schema"] = authority },
                ["primitives"] = new JsonObject { ["schema"] = Read("Sej.Contract.Primitives") }
            }
        });
    });
    // Inspect has already bounded the nesting by the profile's limit, whose
    // ceiling is the serializer's own default; the contract must not stop first.
    private static readonly JsonSerializerOptions ContractValue = new() { MaxDepth = Ceilings["depth"] * 2 };

    public static SemanticTransformationProgram Load(byte[] authority, byte[] profile, JsonObject bundle)
    {
        static string Digest(byte[] bytes) => "sha256:" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (Digest(authority) != ScalarText(bundle["authorityDigest"]) || Digest(profile) != ScalarText(bundle["profileDigest"]))
            throw Refuse("SEJ_AUTHORITY_DIGEST_MISMATCH");
        return new(JsonNode.Parse(authority)!, JsonNode.Parse(profile)!);
    }

    public SemanticTransformationProgram(JsonNode authorityNode, JsonNode profileNode)
    {
        var authority = authorityNode.DeepClone();
        var profile = profileNode.DeepClone();
        if (!Exact(profile, ["profileType", "profileId", "limits", "operations"])
            || ScalarText(profile["profileType"]) != "semantic-transformation-profile.v1"
            || ScalarText(profile["profileId"]) is not { Length: > 0 }
            || !Exact(profile["limits"], Ceilings.Keys) || profile["operations"] is not JsonObject operations)
            throw Refuse("SEJ_PROFILE_REJECTED");
        foreach (var (key, ceiling) in Ceilings)
        {
            if (profile["limits"]![key] is not JsonValue limit || !limit.TryGetValue<int>(out var number) || number < 1 || number > ceiling)
                throw Refuse("SEJ_PROFILE_REJECTED");
            Limits[key] = number;
        }
        foreach (var (name, specNode) in operations)
        {
            if (!Supported.Contains(name) || !Exact(specNode, ["required"], ["optional", "expressions", "maps", "lists", "strings", "booleans"])
                || specNode!.AsObject().Any(field => field.Value is not JsonArray array || array.Any(item => ScalarText(item) is null)))
                throw Refuse("SEJ_PROFILE_REJECTED");
        }
        Inspect(authority);
        var program = JsonSerializer.SerializeToElement(authority, ContractValue);
        if (!ProgramContract.Value.Admits(EnvelopeContract, program)) throw Refuse("SEJ_AUTHORITY_REJECTED");
        var graph = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var entry in authority["transformations"]!.AsArray())
        {
            var id = ScalarText(entry!["id"])!;
            if (!_expressions.TryAdd(id, entry["expression"]!.AsObject())) throw Refuse("SEJ_AUTHORITY_REJECTED");
            _documentInputs[id] = (entry["documentInputs"] as JsonArray ?? []).Select(name => ScalarText(name)!).ToArray();
            graph[id] = [];
        }
        foreach (var entry in program.GetProperty("transformations").EnumerateArray())
            if (!ProgramContract.Value.Admits(ExpressionContract, entry.GetProperty("expression"))) throw Refuse("SEJ_EXPRESSION_REJECTED");
        // The contract has judged every operand. What is left is what it cannot
        // state: the profile's operators, the limits and the references.
        var nodes = 0;
        void Admit(JsonNode? node, List<string> references, int depth = 0)
        {
            if (++nodes > Limits["nodes"] || depth > Limits["depth"]) throw Refuse("SEJ_LIMIT_EXCEEDED");
            if (node is not JsonObject expression || ScalarText(expression["op"]) is not { } op || operations[op] is not JsonObject spec)
                throw Refuse("SEJ_EXPRESSION_REJECTED");
            foreach (var key in Names(spec, "expressions")) Admit(expression[key], references, depth + 1);
            foreach (var key in Names(spec, "maps"))
                foreach (var field in expression[key]!.AsObject()) Admit(field.Value, references, depth + 1);
            foreach (var key in Names(spec, "lists"))
                foreach (var child in expression[key]!.AsArray()) Admit(child, references, depth + 1);
            if (op == "call") references.Add(ScalarText(expression["target"])!);
            if (op == "document-select" && !_documentInputs.Values.Any(names => names.Contains(ScalarText(expression["document"]))))
                throw Refuse("SEJ_REFERENCE_REJECTED");
            if (op == "literal") Inspect(expression["value"]);
        }
        foreach (var (id, expression) in _expressions) Admit(expression, graph[id]);
        var visited = new HashSet<string>(); var active = new HashSet<string>();
        var heights = new Dictionary<string, int>();
        void Visit(string id, int depth = 0)
        {
            if (depth > Limits["depth"]) throw Refuse("SEJ_LIMIT_EXCEEDED");
            if (!graph.ContainsKey(id)) throw Refuse("SEJ_REFERENCE_REJECTED");
            if (active.Contains(id)) throw Refuse("SEJ_REFERENCE_CYCLE");
            if (visited.Contains(id)) return;
            active.Add(id); foreach (var next in graph[id]) Visit(next, depth + 1); active.Remove(id);
            heights[id] = graph[id].Select(next => heights[next] + 1).DefaultIfEmpty(0).Max();
            if (heights[id] > Limits["depth"]) throw Refuse("SEJ_LIMIT_EXCEEDED");
            visited.Add(id);
        }
        foreach (var id in graph.Keys) Visit(id);
    }

    internal int Inspect(JsonNode? value)
    {
        var nodes = 0; long textUnits = 0;
        void Visit(JsonNode? item, int depth)
        {
            if (++nodes > Limits["nodes"] || depth > Limits["depth"]) throw Refuse("SEJ_LIMIT_EXCEEDED");
            if (item is JsonObject obj)
                foreach (var field in obj) { Visit(JsonValue.Create(field.Key), depth + 1); Visit(field.Value, depth + 1); }
            else if (item is JsonArray array) foreach (var child in array) Visit(child, depth + 1);
            else if (item is JsonValue scalar)
            {
                if (scalar.TryGetValue<string>(out var text) && (textUnits += text.Length) > Limits["stringLength"]) throw Refuse("SEJ_LIMIT_EXCEEDED");
                if (text is not null)
                    for (var index = 0; index < text.Length; index++)
                        if (char.IsSurrogate(text[index]) && (!char.IsHighSurrogate(text[index]) || ++index >= text.Length || !char.IsLowSurrogate(text[index])))
                            throw Refuse("SEJ_VALUE_REJECTED");
                var numeric = scalar.TryGetValue<double>(out var number);
                if (!numeric && scalar.TryGetValue<long>(out var integer)) { numeric = true; number = integer; }
                if (!numeric && scalar.TryGetValue<decimal>(out var dec)) { numeric = true; number = (double)dec; }
                if (numeric && (!double.IsFinite(number) || (number == Math.Truncate(number) && Math.Abs(number) > 9007199254740991)))
                    throw Refuse("SEJ_VALUE_REJECTED");
            }
        }
        Visit(value, 0); return nodes;
    }

    public JsonNode? Execute(string id, JsonNode? input)
    {
        var documents = new Dictionary<string, string>(StringComparer.Ordinal);
        long byteCount = 0;
        foreach (var name in _documentInputs.GetValueOrDefault(id) ?? [])
        {
            if (input is not JsonObject obj || ScalarText(obj[name]) is not { } source) throw Refuse("SEJ_DOCUMENT_REJECTED");
            byteCount += Encoding.UTF8.GetByteCount(source);
            if (byteCount > Limits["documentBytes"]) throw Refuse("SEJ_DOCUMENT_LIMIT_EXCEEDED");
            documents[name] = source;
        }
        if (documents.Count > 0)
        {
            var values = new JsonObject();
            foreach (var field in input!.AsObject()) values[field.Key] = documents.ContainsKey(field.Key) ? null : field.Value?.DeepClone();
            input = values;
        }
        Inspect(input);
        using var execution = new Execution(this, documents);
        return execution.Call(id, input?.DeepClone());
    }

    internal sealed class Execution(SemanticTransformationProgram program, Dictionary<string, string> documents) : IDisposable
    {
        private int _steps, _depth;
        private readonly SemanticTransformationEngine _engine = new();
        private readonly Dictionary<(string, bool), JsonDocument?> _parsed = new();
        public void Dispose() { foreach (var document in _parsed.Values) document?.Dispose(); }
        public JsonNode? Select(string name, JsonNode? selections, bool stripBom)
        {
            if (!documents.TryGetValue(name, out var source)) throw Refuse("SEJ_DOCUMENT_REJECTED");
            if (selections is not JsonArray list || list.Any(s => !Exact(s, ["key", "path", "mode"])
                || ScalarText(s!["key"]) is null || ScalarText(s["path"]) is null || ScalarText(s["mode"]) is not ("value" or "type"))
                || list.Select(s => ScalarText(s!["key"])).Distinct(StringComparer.Ordinal).Count() != list.Count)
                throw Refuse("SEJ_SELECTION_REJECTED");
            var cacheKey = (name, stripBom);
            if (!_parsed.TryGetValue(cacheKey, out var document))
            {
                if (stripBom && source.StartsWith('\uFEFF')) source = source[1..];
                var nesting = 0; var quoted = false; var escaped = false;
                foreach (var ch in source)
                {
                    if (quoted) { if (escaped) escaped = false; else if (ch == '\\') escaped = true; else if (ch == '"') quoted = false; }
                    else if (ch == '"') quoted = true;
                    else if (ch is '{' or '[') { if (++nesting > program.Limits["depth"]) throw Refuse("SEJ_DOCUMENT_LIMIT_EXCEEDED"); }
                    else if (ch is '}' or ']') nesting--;
                }
                try { document = JsonDocument.Parse(source, new JsonDocumentOptions { MaxDepth = program.Limits["depth"] }); }
                catch (JsonException) { document = null; }
                _parsed[cacheKey] = document;
            }
            if (document is null) return null;
            var result = new JsonObject();
            foreach (var selection in list)
            {
                var value = document.RootElement;
                var path = ScalarText(selection!["path"])!;
                foreach (var part in path.Length == 0 ? [] : path.Split('.'))
                    value = DocumentField(value, part);
                JsonNode? selected;
                if (ScalarText(selection["mode"]) == "type")
                    selected = JsonValue.Create(value.ValueKind switch { JsonValueKind.Undefined or JsonValueKind.Null => "null", JsonValueKind.True or JsonValueKind.False => "boolean", var kind => kind.ToString().ToLowerInvariant() });
                else
                {
                    selected = value.ValueKind == JsonValueKind.Undefined ? null : JsonNode.Parse(value.GetRawText());
                    try { program.Inspect(selected); }
                    catch (InvalidOperationException error) when (error is not SemanticTransformationRefusalException) { throw Refuse("SEJ_VALUE_REJECTED"); }
                }
                result[ScalarText(selection["key"])!] = selected;
                Inspect(result);
            }
            return result;
        }
        private static JsonElement DocumentField(JsonElement value, string name)
        {
            if (value.ValueKind != JsonValueKind.Object) return default;
            try { return value.TryGetProperty(name, out var child) ? child : default; }
            catch (InvalidOperationException)
            {
                // An unselected invalid surrogate key cannot alias a valid path.
                JsonElement selected = default;
                foreach (var property in value.EnumerateObject())
                    try { if (property.NameEquals(name)) selected = property.Value; }
                    catch (InvalidOperationException) { /* This key is outside the scalar-string domain. */ }
                return selected;
            }
        }
        public void Enter() { if (++_steps > program.Limits["steps"] || ++_depth > program.Limits["depth"]) throw Refuse("SEJ_LIMIT_EXCEEDED"); }
        public void Leave() => _depth--;
        public void Text(long length) { if (length > program.Limits["stringLength"]) throw Refuse("SEJ_LIMIT_EXCEEDED"); }
        public void Inspect(JsonNode? value) { _steps += program.Inspect(value); if (_steps > program.Limits["steps"]) throw Refuse("SEJ_LIMIT_EXCEEDED"); }
        public JsonNode? Call(string target, JsonNode? input)
        {
            if (!program._expressions.TryGetValue(target, out var expression)) throw Refuse("SEJ_REFERENCE_REJECTED");
            return _engine.TransformProgram(expression, input, this);
        }
    }
}
