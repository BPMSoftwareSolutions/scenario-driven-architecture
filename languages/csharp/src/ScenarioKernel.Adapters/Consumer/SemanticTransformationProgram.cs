using System.Security.Cryptography;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>Closed, bounded, pure execution of existing transformation authority.</summary>
public sealed class SemanticTransformationProgram
{
    private static readonly HashSet<string> Supported = new(("literal path object array let if equals structural-equals greater-than includes lookup " +
        "format join try-parse-json call refuse matches type length unique object-entries object-from-entries json-canonical map filter find some every").Split(' '));
    private static readonly Dictionary<string, int> Ceilings = new() { ["steps"] = 200000, ["depth"] = 64, ["nodes"] = 20000, ["stringLength"] = 262144 };
    private readonly Dictionary<string, JsonObject> _expressions = new(StringComparer.Ordinal);
    internal readonly Dictionary<string, int> Limits = new(StringComparer.Ordinal);

    internal static Exception Refuse(string code) => new SemanticTransformationRefusalException(code);
    private static string? Text(JsonNode? value) => value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;
    private static bool Exact(JsonNode? value, IEnumerable<string> required, IEnumerable<string>? optional = null) =>
        value is JsonObject obj && required.All(obj.ContainsKey) && obj.All(field => required.Concat(optional ?? []).Contains(field.Key));
    private static IEnumerable<string> Names(JsonObject spec, string key) => (spec[key] as JsonArray ?? []).Select(node => node!.GetValue<string>());

    public static SemanticTransformationProgram Load(byte[] authority, byte[] profile, JsonObject bundle)
    {
        static string Digest(byte[] bytes) => "sha256:" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        if (Digest(authority) != Text(bundle["authorityDigest"]) || Digest(profile) != Text(bundle["profileDigest"]))
            throw Refuse("SEJ_AUTHORITY_DIGEST_MISMATCH");
        return new(JsonNode.Parse(authority)!, JsonNode.Parse(profile)!);
    }

    public SemanticTransformationProgram(JsonNode authorityNode, JsonNode profileNode)
    {
        var authority = authorityNode.DeepClone();
        var profile = profileNode.DeepClone();
        if (!Exact(profile, ["profileType", "profileId", "limits", "operations"])
            || Text(profile["profileType"]) != "semantic-transformation-profile.v1"
            || Text(profile["profileId"]) is not { Length: > 0 }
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
                || specNode!.AsObject().Any(field => field.Value is not JsonArray array || array.Any(item => Text(item) is null)))
                throw Refuse("SEJ_PROFILE_REJECTED");
        }
        Inspect(authority);
        if (!Exact(authority, ["authorityType", "transformations"]) || Text(authority["authorityType"]) != "semantic-transformation-authority.v1"
            || authority["transformations"] is not JsonArray definitions || definitions.Count == 0)
            throw Refuse("SEJ_AUTHORITY_REJECTED");
        var graph = new Dictionary<string, List<string>>(StringComparer.Ordinal);
        foreach (var entry in definitions)
        {
            if (!Exact(entry, ["id", "expression"]) || Text(entry!["id"]) is not { Length: > 0 } id || _expressions.ContainsKey(id)
                || entry["expression"] is not JsonObject expression) throw Refuse("SEJ_AUTHORITY_REJECTED");
            _expressions[id] = expression; graph[id] = [];
        }
        var nodes = 0;
        void Admit(JsonNode? node, List<string> references, int depth = 0)
        {
            if (++nodes > Limits["nodes"] || depth > Limits["depth"]) throw Refuse("SEJ_LIMIT_EXCEEDED");
            if (node is not JsonObject expression || Text(expression["op"]) is not { } op || operations[op] is not JsonObject spec
                || !Exact(expression, new[] { "op" }.Concat(Names(spec, "required")), Names(spec, "optional")))
                throw Refuse("SEJ_EXPRESSION_REJECTED");
            foreach (var key in Names(spec, "strings"))
                if (expression.ContainsKey(key) && Text(expression[key]) is null) throw Refuse("SEJ_EXPRESSION_REJECTED");
            foreach (var key in Names(spec, "booleans"))
                if (expression.ContainsKey(key) && (expression[key] is not JsonValue scalar || !scalar.TryGetValue<bool>(out _))) throw Refuse("SEJ_EXPRESSION_REJECTED");
            foreach (var key in Names(spec, "expressions")) Admit(expression[key], references, depth + 1);
            foreach (var key in Names(spec, "maps"))
            {
                if (expression[key] is not JsonObject map) throw Refuse("SEJ_EXPRESSION_REJECTED");
                foreach (var field in map) Admit(field.Value, references, depth + 1);
            }
            foreach (var key in Names(spec, "lists"))
            {
                if (expression[key] is not JsonArray list) throw Refuse("SEJ_EXPRESSION_REJECTED");
                foreach (var child in list) Admit(child, references, depth + 1);
            }
            if (op == "call") references.Add(Text(expression["target"])!);
            if (op == "matches" && (Text(expression["pattern"])!.Length > 128 || !System.Text.RegularExpressions.Regex.IsMatch(
                Text(expression["pattern"])!, @"\A\^\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\]\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\]\*\$\z")))
                throw Refuse("SEJ_EXPRESSION_REJECTED");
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
        Inspect(input);
        return new Execution(this).Call(id, input?.DeepClone());
    }

    internal sealed class Execution(SemanticTransformationProgram program)
    {
        private int _steps, _depth;
        private readonly SemanticTransformationEngine _engine = new();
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
