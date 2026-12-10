using System.Globalization;
using System.Numerics;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>A refusal is a result: a declared ruling does not admit an operand.
/// The code is the neutral cross-target vocabulary; how the language surfaces the
/// error is its own business. Deriving from InvalidOperationException keeps
/// existing fail-closed callers working while the code distinguishes the ruling.</summary>
public sealed class SemanticTransformationRefusalException : InvalidOperationException
{
    public string Code { get; }

    /// <summary>True only for the expression's own refuse operation, as opposed to the
    /// evaluator's operand rulings (conformance/suites/value-graph-cell-outcome.v1.json).</summary>
    public bool Declared { get; }

    public SemanticTransformationRefusalException(string code, bool declared = false) : base(code)
    {
        Code = code;
        Declared = declared;
    }
}

/// <summary>Executes the canonical transformation vocabulary from authority data,
/// against the declared mechanic conformance vectors. The vectors are the
/// authority; no target's runtime is the specification.</summary>
public sealed class SemanticTransformationEngine
{
    private SemanticTransformationProgram.Execution? _execution;
    internal JsonNode? TransformProgram(JsonObject expression, JsonNode? input, SemanticTransformationProgram.Execution execution)
    {
        _execution = execution;
        return Transform(expression, input);
    }
    public JsonNode? Transform(JsonObject expression, JsonNode? input, JsonNode? root = null) =>
        Evaluate(expression, new Dictionary<string, JsonNode?>
        {
            ["input"] = input,
            ["root"] = root ?? input
        });

    /// <summary>
    /// The carrier-callable body for the declared authority-transformation
    /// mechanic. The carrier resolves a declared transformation reference into
    /// the configuration's expression member before the mechanic runs, so this
    /// body is a generic expression evaluator: no capability, scenario,
    /// contract or target is named, and the invocation state threads through
    /// exactly as the declared operation orders it.
    /// </summary>
    public static JsonNode? EvaluateDeclaredExpression(JsonObject configuration, JsonNode? input, JsonObject? context) =>
        configuration["expression"] is JsonObject expression
            ? new SemanticTransformationEngine().Transform(expression, input, context?["rootInput"])
            : throw new InvalidOperationException("AUTHORITY_TRANSFORMATION_EXPRESSION_NOT_RESOLVED");

    /// <summary>
    /// Evaluate against a declared scope, so the carrier can offer the display
    /// transformation its declared bindings (selection, authority, plan,
    /// execution, reading) exactly as the other targets do.
    /// </summary>
    public JsonNode? TransformInScope(JsonObject expression, IReadOnlyDictionary<string, JsonNode?> scope) =>
        Evaluate(expression, new Dictionary<string, JsonNode?>(scope));

    private JsonNode? Evaluate(JsonNode? expression, Dictionary<string, JsonNode?> scope, bool borrowPath = false)
    {
        _execution?.Enter();
        try
        {
            var result = EvaluateCore(expression, scope, borrowPath);
            _execution?.Inspect(result);
            return result;
        }
        finally { _execution?.Leave(); }
    }

    private JsonNode? EvaluateCore(JsonNode? expression, Dictionary<string, JsonNode?> scope, bool borrowPath)
    {
        if (expression is not JsonObject authority || authority["op"] is not JsonValue operationValue)
            return expression?.DeepClone();
        var operation = operationValue.GetValue<string>();
        JsonNode? Eval(string property, Dictionary<string, JsonNode?>? next = null) =>
            Evaluate(authority[property], next ?? scope);

        return operation switch
        {
            "document-select" => (_execution ?? throw Refuse("SEJ_PROGRAM_REQUIRED")).Select(authority["document"]!.GetValue<string>(), Eval("selections"), authority["stripBom"]?.GetValue<bool>() == true),
            "call" => (_execution ?? throw Refuse("SEJ_PROGRAM_REQUIRED")).Call(authority["target"]!.GetValue<string>(), Eval("value")),
            "refuse" => throw new SemanticTransformationRefusalException(authority["code"]!.GetValue<string>(), declared: true),
            "type" => JsonValue.Create(Eval("value")?.GetValueKind().ToString().ToLowerInvariant() switch { "true" or "false" => "boolean", null => "null", var kind => kind }),
            "lookup" => Lookup(Eval("value"), Eval("path")),
            "bind-path" => BindPath(authority, scope),
            "object-entries" => ObjectEntries(Eval("value")),
            "object-from-entries" => ObjectFromEntries(Eval("value")),
            "structural-equals" => JsonValue.Create(CanonicalJson(Eval("left")) == CanonicalJson(Eval("right"))),
            "json-canonical" => JsonValue.Create(CanonicalJson(Eval("value"))),
            "matches" => JsonValue.Create(Matches(Eval("value"), authority["pattern"]!.GetValue<string>())),
            "literal" => authority["value"]?.DeepClone(),
            "path" => ReadPath(authority, scope, borrowPath),
            "object" => EvaluateObject(authority["fields"] as JsonObject ?? throw Refuse("OPERAND_NOT_OBJECT"), scope),
            "array" => new JsonArray((authority["items"] as JsonArray ?? throw Refuse("OPERAND_NOT_ARRAY"))
                .Select(item => Evaluate(item, scope)).ToArray()),
            "merge" => EvaluateMerge(authority["values"] as JsonArray ?? throw Refuse("OPERAND_NOT_ARRAY"), scope),
            "map" => EvaluateSequence(authority, scope, "map"),
            "flat-map" => EvaluateSequence(authority, scope, "flat-map"),
            "filter" => EvaluateSequence(authority, scope, "filter"),
            "find" => EvaluateSequence(authority, scope, "find"),
            "some" => EvaluateSequence(authority, scope, "some"),
            "every" => EvaluateSequence(authority, scope, "every"),
            "includes" => JsonValue.Create(Includes(Eval("in"), Eval("value"))),
            "intersects" => JsonValue.Create(Intersects(Eval("left"), Eval("right"))),
            "equals" => JsonValue.Create(StrictEquals(Eval("left"), Eval("right"))),
            "length" => JsonValue.Create(Length(Eval("value"))),
            "greater-than" => JsonValue.Create(GreaterThan(Eval("left"), Eval("right"))),
            "add" or "subtract" or "multiply" or "divide" or "modulo" =>
                IntegerArithmetic(Eval("left"), Eval("right"), operation),
            "if" => Truthy(Eval("when")) ? Eval("then") : Eval("else"),
            "unique" => EvaluateUnique(Eval("value")),
            "object-values" => EvaluateObjectValues(Eval("value")),
            "join" => JsonValue.Create(EvaluateJoin(Eval("value"), authority["separator"]?.GetValue<string>() ?? "")),
            "format" => JsonValue.Create(EvaluateFormat(authority, scope)),
            "trim" => JsonValue.Create(CoerceText(Eval("value")).Trim()),
            "lower-case" => JsonValue.Create(CoerceText(Eval("value")).ToLowerInvariant()),
            "escape-html" => JsonValue.Create(CoerceText(Eval("value"))
                .Replace("&", "&amp;", StringComparison.Ordinal)
                .Replace("<", "&lt;", StringComparison.Ordinal)
                .Replace(">", "&gt;", StringComparison.Ordinal)
                .Replace("\"", "&quot;", StringComparison.Ordinal)
                .Replace("'", "&#39;", StringComparison.Ordinal)),
            "sha256" => JsonValue.Create(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(CoerceText(Eval("value"))))).ToLowerInvariant()),
            "base64-decode-utf8" => JsonValue.Create(Encoding.UTF8.GetString(Convert.FromBase64String(CoerceText(Eval("value"))))),
            "json-stringify" => JsonValue.Create(Eval("value")?.ToJsonString(JsonSerializerOptionsJson) ?? "null"),
            "canonicalize" => Canonicalize(Eval("value")),
            "directed-graph-closure" => DirectedGraphClosure(Eval("value")),
            "parse-json" => ParseJson(Eval("value")),
            "try-parse-json" => TryParseJson(authority["stripBom"]?.GetValue<bool>() == true ? StripBom(Eval("value")) : Eval("value")),
            "let" => EvaluateLet(authority, scope),
            _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '{operation}'")
        };
    }

    private static SemanticTransformationRefusalException Refuse(string code) => new(code);

    private static JsonNode? StripBom(JsonNode? value) => IsString(value) && AsString(value).StartsWith('\uFEFF')
        ? JsonValue.Create(AsString(value)[1..]) : value;

    private static bool Matches(JsonNode? value, string pattern)
    {
        if (!IsString(value)) throw Refuse("OPERAND_NOT_TEXT");
        var text = AsString(value);
        var match = System.Text.RegularExpressions.Regex.Match(text, pattern,
            System.Text.RegularExpressions.RegexOptions.CultureInvariant, TimeSpan.FromMilliseconds(100));
        return match.Success && match.Index == 0 && match.Length == text.Length;
    }

    private static JsonNode? Lookup(JsonNode? value, JsonNode? path)
    {
        if (!IsString(path)) throw Refuse("OPERAND_NOT_TEXT");
        var text = AsString(path);
        if (text.Length > 0) foreach (var part in text.Split('.'))
        {
            if (value is not JsonObject obj || !obj.TryGetPropertyValue(part, out value)) return null;
        }
        return value?.DeepClone();
    }

    /// <summary>Bind a value at a dotted path within a clone of the named carrier.
    /// Prototype-pollution segments, empty paths/segments, and non-object carriers
    /// are refusals, not values. A non-object intermediate is replaced by a fresh
    /// object so a declared mapping always materializes its shape, and the source
    /// carrier is never mutated.</summary>
    private JsonNode BindPath(JsonObject authority, Dictionary<string, JsonNode?> scope)
    {
        var carrier = scope.GetValueOrDefault(authority["from"]?.GetValue<string>() ?? "input");
        if (carrier is not JsonObject carrierObject) throw Refuse("OPERAND_NOT_OBJECT");
        if (authority["path"] is not JsonValue pathValue || !pathValue.TryGetValue<string>(out var path))
            throw Refuse("OPERAND_NOT_TEXT");
        var segments = path.Split('.');
        if (path.Length == 0 || segments.Any(segment => segment.Length == 0)) throw Refuse("PATH_NOT_DECLARED");
        if (segments.Any(segment => segment is "__proto__" or "prototype" or "constructor"))
            throw Refuse("PROTOTYPE_SEGMENT_REJECTED");
        var result = (JsonObject)carrierObject.DeepClone();
        var current = result;
        for (var index = 0; index < segments.Length - 1; index++)
        {
            if (current[segments[index]] is not JsonObject next)
            {
                next = new JsonObject();
                current[segments[index]] = next;
            }
            current = next;
        }
        current[segments[^1]] = Evaluate(authority["value"], scope)?.DeepClone();
        return result;
    }

    private static JsonArray ObjectEntries(JsonNode? value)
    {
        if (value is not JsonObject obj) throw Refuse("OPERAND_NOT_OBJECT");
        return new JsonArray(obj.OrderBy(field => field.Key, StringComparer.Ordinal)
            .Select(field => (JsonNode)new JsonObject { ["key"] = field.Key, ["value"] = field.Value?.DeepClone() }).ToArray());
    }

    private static JsonObject ObjectFromEntries(JsonNode? value)
    {
        if (value is not JsonArray array) throw Refuse("OPERAND_NOT_ARRAY");
        var result = new JsonObject();
        foreach (var item in array)
        {
            if (item is not JsonObject entry || !IsString(entry["key"]) || !entry.ContainsKey("value")) throw Refuse("OPERAND_NOT_ENTRY");
            var key = AsString(entry["key"]);
            if (result.ContainsKey(key)) throw Refuse("DUPLICATE_OBJECT_KEY");
            result[key] = entry["value"]?.DeepClone();
        }
        return result;
    }

    public static string CanonicalJson(JsonNode? value)
    {
        static string Quote(string text)
        {
            var result = new StringBuilder("\"");
            foreach (var ch in text) result.Append(ch switch
            {
                '"' => "\\\"", '\\' => "\\\\", '\b' => "\\b", '\f' => "\\f", '\n' => "\\n", '\r' => "\\r", '\t' => "\\t",
                < ' ' => "\\u" + ((int)ch).ToString("x4"), _ => ch.ToString()
            });
            return result.Append('"').ToString();
        }
        if (value is null) return "null";
        if (value is JsonObject obj) return "{" + string.Join(",", obj.OrderBy(field => field.Key, StringComparer.Ordinal)
            .Select(field => Quote(field.Key) + ":" + CanonicalJson(field.Value))) + "}";
        if (value is JsonArray array) return "[" + string.Join(",", array.Select(CanonicalJson)) + "]";
        if (IsString(value)) return Quote(AsString(value));
        if (value is JsonValue boolean && boolean.TryGetValue<bool>(out var flag)) return flag ? "true" : "false";
        if (!TryGetNumber(value, out var number) || !double.IsFinite(number)) throw Refuse("SEJ_VALUE_REJECTED");
        if (number == 0) return "0";
        var parts = Math.Abs(number).ToString("R", CultureInfo.InvariantCulture).ToLowerInvariant().Split('e');
        var mantissa = parts[0];
        var position = (mantissa.Contains('.') ? mantissa.IndexOf('.') : mantissa.Length) + (parts.Length == 2 ? int.Parse(parts[1], CultureInfo.InvariantCulture) : 0);
        var digits = mantissa.Replace(".", ""); var trimmed = digits.TrimStart('0');
        position -= digits.Length - trimmed.Length; digits = trimmed.TrimEnd('0');
        var magnitude = position - 1;
        string text;
        if (magnitude >= -6 && magnitude < 21)
            text = position <= 0 ? "0." + new string('0', -position) + digits : position >= digits.Length ? digits + new string('0', position - digits.Length) : digits.Insert(position, ".");
        else text = digits[0] + (digits.Length > 1 ? "." + digits[1..] : "") + "e" + (magnitude >= 0 ? "+" : "") + magnitude.ToString(CultureInfo.InvariantCulture);
        return (number < 0 ? "-" : "") + text;
    }

    private JsonObject EvaluateObject(JsonObject fields, Dictionary<string, JsonNode?> scope)
    {
        var result = new JsonObject();
        foreach (var field in fields) result[field.Key] = Evaluate(field.Value, scope);
        return result;
    }

    private JsonObject EvaluateMerge(JsonArray values, Dictionary<string, JsonNode?> scope)
    {
        var result = new JsonObject();
        foreach (var value in values)
        {
            var source = Evaluate(value, scope);
            if (source is null) continue;
            if (source is not JsonObject target) throw Refuse("OPERAND_NOT_OBJECT");
            foreach (var field in target) result[field.Key] = field.Value?.DeepClone();
        }
        return result;
    }

    private JsonNode? EvaluateSequence(JsonObject authority, Dictionary<string, JsonNode?> scope, string operation)
    {
        // Sequence operators only read their source. Borrow a path's array
        // while iterating; retain the normal work/value checks and clone every
        // value that escapes into an output. Repeated joins must not copy the
        // entire testimony array for every predicate evaluation.
        var source = AsArray(Evaluate(authority["from"], scope, borrowPath: true));
        var variable = authority["as"]?.GetValue<string>() ?? throw new InvalidOperationException($"{operation} requires as");
        var result = new JsonArray();
        for (var index = 0; index < source.Count; index++)
        {
            var next = new Dictionary<string, JsonNode?>(scope)
            {
                [variable] = source[index],
                [$"{variable}Index"] = JsonValue.Create(index)
            };
            if (operation == "map")
            {
                result.Add(Evaluate(authority["value"], next));
                continue;
            }
            if (operation == "flat-map")
            {
                var mapped = Evaluate(authority["value"], next);
                if (mapped is JsonArray mappedArray)
                    foreach (var item in mappedArray) result.Add(item?.DeepClone());
                else
                    result.Add(mapped?.DeepClone());
                continue;
            }
            var matches = Truthy(Evaluate(authority["where"], next));
            if (operation == "filter" && matches) result.Add(source[index]?.DeepClone());
            if (operation == "find" && matches) return source[index]?.DeepClone();
            if (operation == "some" && matches) return JsonValue.Create(true);
            if (operation == "every" && !matches) return JsonValue.Create(false);
        }
        return operation switch
        {
            "some" => JsonValue.Create(false),
            "every" => JsonValue.Create(true),
            "find" => null,
            _ => result
        };
    }

    private JsonNode? EvaluateLet(JsonObject authority, Dictionary<string, JsonNode?> scope)
    {
        var bindings = authority["bindings"] as JsonObject ?? throw new InvalidOperationException("let requires bindings");
        var next = new Dictionary<string, JsonNode?>(scope);
        foreach (var binding in bindings) next[binding.Key] = Evaluate(binding.Value, next);
        return Evaluate(authority["value"], next);
    }

    private JsonNode TryParseJson(JsonNode? value)
    {
        if (value is null) return NotParsed();
        try
        {
            var parsed = JsonNode.Parse(AsString(value));
            try { _execution?.Inspect(parsed); }
            catch (SemanticTransformationRefusalException error) when (error.Code == "SEJ_VALUE_REJECTED") { return NotParsed(); }
            return new JsonObject
            {
                ["disposition"] = "PARSED",
                ["value"] = parsed
            };
        }
        catch (JsonException)
        {
            return NotParsed();
        }
        catch (InvalidOperationException error) when (_execution is not null && error is not SemanticTransformationRefusalException)
        { return NotParsed(); }
    }

    private static JsonObject NotParsed() => new()
    {
        ["disposition"] = "NOT_PARSED",
        ["value"] = null
    };

    private JsonNode? ParseJson(JsonNode? value)
    {
        if (value is null || !IsString(value)) throw Refuse("OPERAND_NOT_PRIMITIVE");
        try
        {
            return JsonNode.Parse(AsString(value));
        }
        catch (JsonException)
        {
            throw Refuse("VALUE_NOT_PARSABLE");
        }
    }

    private string EvaluateFormat(JsonObject authority, Dictionary<string, JsonNode?> scope)
    {
        var result = authority["template"]?.GetValue<string>() ?? "";
        var values = authority["values"] as JsonObject ?? throw new InvalidOperationException("format requires values");
        foreach (var value in values)
        {
            var evaluated = Evaluate(value.Value, scope);
            var rendered = evaluated switch
            {
                null => "null",
                JsonValue scalar when scalar.TryGetValue<bool>(out var boolean) => boolean ? "true" : "false",
                JsonValue scalar when TryGetNumber(scalar, out var number) => NumberText(number),
                JsonValue scalar when scalar.TryGetValue<string>(out var text) => text,
                _ => throw Refuse("OPERAND_NOT_PRIMITIVE")
            };
            var token = $"{{{value.Key}}}";
            _execution?.Text(result.Length + (long)(result.Split(token, StringSplitOptions.None).Length - 1) * (rendered.Length - token.Length));
            result = result.Replace(token, rendered, StringComparison.Ordinal);
        }
        return result;
    }

    private string EvaluateJoin(JsonNode? value, string separator)
    {
        var members = AsArray(value);
        var rendered = new string[members.Count];
        for (var index = 0; index < members.Count; index++)
        {
            rendered[index] = members[index] switch
            {
                null => "",
                JsonValue scalar when scalar.TryGetValue<bool>(out var boolean) => boolean ? "true" : "false",
                JsonValue scalar when TryGetNumber(scalar, out var number) => NumberText(number),
                JsonValue scalar when scalar.TryGetValue<string>(out var text) => text,
                _ => throw Refuse("OPERAND_NOT_PRIMITIVE")
            };
        }
        _execution?.Text(rendered.Sum(text => (long)text.Length) + (long)Math.Max(0, rendered.Length - 1) * separator.Length);
        return string.Join(separator, rendered);
    }

    private JsonArray EvaluateUnique(JsonNode? value)
    {
        var members = AsArray(value);
        var result = new JsonArray();
        foreach (var member in members)
        {
            if (member is not null && (member is JsonArray || member is JsonObject))
                throw Refuse("OPERAND_NOT_PRIMITIVE");
            var seen = false;
            foreach (var prior in result)
            {
                if (StrictEquals(prior, member))
                {
                    seen = true;
                    break;
                }
            }
            if (!seen) result.Add(member?.DeepClone());
        }
        return result;
    }

    private JsonArray EvaluateObjectValues(JsonNode? value)
    {
        if (value is not JsonObject target) throw Refuse("OPERAND_NOT_OBJECT");
        return new JsonArray(target.OrderBy(field => field.Key, StringComparer.Ordinal)
            .Select(field => field.Value?.DeepClone()).ToArray());
    }

    private JsonNode? Canonicalize(JsonNode? value)
    {
        return value switch
        {
            JsonArray array => new JsonArray(array.Select(Canonicalize).ToArray()),
            JsonObject target => new JsonObject(target.OrderBy(field => field.Key, StringComparer.Ordinal)
                .Select(field => KeyValuePair.Create(field.Key, Canonicalize(field.Value)))),
            _ => value?.DeepClone()
        };
    }

    private JsonObject DirectedGraphClosure(JsonNode? value)
    {
        var graphInputValid = value is JsonObject;
        var graph = value as JsonObject ?? new JsonObject();
        var declaredNodeIds = AsListOrEmpty(graph, "nodeIds");
        var declaredEdges = AsListOrEmpty(graph, "edges");
        var declaredRootNodeIds = AsListOrEmpty(graph, "rootNodeIds");
        var declaredTerminalNodeIds = AsListOrEmpty(graph, "terminalNodeIds");
        var findings = new List<(string Code, string SubjectId)>();
        var findingKeys = new HashSet<string>();
        void AddFinding(string code, string subjectId)
        {
            if (findingKeys.Add($"{code}\u0000{subjectId}")) findings.Add((code, subjectId));
        }

        if (!graphInputValid) AddFinding("GRAPH_INPUT_INVALID", "input");
        if (graph["nodeIds"] is not JsonArray) AddFinding("GRAPH_NODE_IDS_REQUIRED", "nodeIds");
        if (graph["edges"] is not JsonArray) AddFinding("GRAPH_EDGES_REQUIRED", "edges");
        if (graph["rootNodeIds"] is not JsonArray) AddFinding("GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds");
        if (graph["terminalNodeIds"] is not JsonArray) AddFinding("GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds");

        var nodeCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var declared in declaredNodeIds)
        {
            var nodeId = declared is JsonValue scalar && scalar.TryGetValue<string>(out var nodeText) ? nodeText : null;
            if (string.IsNullOrEmpty(nodeId))
            {
                AddFinding("GRAPH_NODE_ID_INVALID", declared?.ToJsonString() ?? "");
                continue;
            }
            nodeCounts[nodeId] = nodeCounts.GetValueOrDefault(nodeId) + 1;
        }
        foreach (var (nodeId, count) in nodeCounts)
            if (count > 1) AddFinding("GRAPH_NODE_ID_DUPLICATE", nodeId);
        var nodeIds = nodeCounts.Keys.OrderBy(id => id, StringComparer.Ordinal).ToList();
        var nodeSet = nodeIds.ToHashSet(StringComparer.Ordinal);

        var edgeCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        var edges = new List<(string EdgeId, string From, string To)>();
        foreach (var declared in declaredEdges)
        {
            var declaredEdge = declared as JsonObject;
            var edgeId = declaredEdge?["edgeId"] is JsonValue edgeIdValue && edgeIdValue.TryGetValue<string>(out var edgeIdText) ? edgeIdText : null;
            var from = declaredEdge?["from"] is JsonValue fromValue && fromValue.TryGetValue<string>(out var fromText) ? fromText : null;
            var to = declaredEdge?["to"] is JsonValue toValue && toValue.TryGetValue<string>(out var toText) ? toText : null;
            if (string.IsNullOrEmpty(edgeId) || string.IsNullOrEmpty(from) || string.IsNullOrEmpty(to))
            {
                AddFinding("GRAPH_EDGE_INVALID", edgeId ?? "");
                continue;
            }
            edgeCounts[edgeId] = edgeCounts.GetValueOrDefault(edgeId) + 1;
            edges.Add((edgeId, from, to));
        }
        foreach (var (edgeId, count) in edgeCounts)
            if (count > 1) AddFinding("GRAPH_EDGE_ID_DUPLICATE", edgeId);
        edges = edges.OrderBy(edge => edge.EdgeId, StringComparer.Ordinal)
            .ThenBy(edge => edge.From, StringComparer.Ordinal)
            .ThenBy(edge => edge.To, StringComparer.Ordinal).ToList();
        foreach (var edge in edges)
        {
            if (!nodeSet.Contains(edge.From)) AddFinding("GRAPH_EDGE_SOURCE_UNRESOLVED", edge.EdgeId);
            if (!nodeSet.Contains(edge.To)) AddFinding("GRAPH_EDGE_TARGET_UNRESOLVED", edge.EdgeId);
        }

        List<string> NormalizeDeclaredNodes(JsonArray values, string invalidCode, string invalidIdentityCode)
        {
            foreach (var declared in values)
            {
                var nodeId = declared is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;
                if (string.IsNullOrEmpty(nodeId)) AddFinding(invalidIdentityCode, declared?.ToJsonString() ?? "");
            }
            var normalized = values.Select(item => item is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null)
                .Where(id => !string.IsNullOrEmpty(id))
                .Distinct(StringComparer.Ordinal)
                .OrderBy(id => id, StringComparer.Ordinal).Cast<string>().ToList();
            foreach (var nodeId in normalized)
                if (!nodeSet.Contains(nodeId)) AddFinding(invalidCode, nodeId);
            return normalized.Where(nodeSet.Contains).ToList();
        }

        var rootNodeIds = NormalizeDeclaredNodes(declaredRootNodeIds, "GRAPH_ROOT_NODE_UNRESOLVED", "GRAPH_ROOT_NODE_ID_INVALID");
        var terminalNodeIds = NormalizeDeclaredNodes(declaredTerminalNodeIds, "GRAPH_TERMINAL_NODE_UNRESOLVED", "GRAPH_TERMINAL_NODE_ID_INVALID");
        var terminalNodeSet = terminalNodeIds.ToHashSet(StringComparer.Ordinal);

        findings = findings.OrderBy(finding => finding.Code, StringComparer.Ordinal)
            .ThenBy(finding => finding.SubjectId, StringComparer.Ordinal).ToList();
        if (findings.Count > 0)
        {
            return new JsonObject
            {
                ["disposition"] = "REJECTED",
                ["nodeIds"] = new JsonArray(nodeIds.Select(id => JsonValue.Create(id)).ToArray()),
                ["edgeIds"] = new JsonArray(edges.Select(edge => edge.EdgeId).Distinct(StringComparer.Ordinal)
                    .OrderBy(id => id, StringComparer.Ordinal).Select(id => JsonValue.Create(id)).ToArray()),
                ["rootNodeIds"] = ToArray(rootNodeIds),
                ["terminalNodeIds"] = ToArray(terminalNodeIds),
                ["reachableNodeIds"] = new JsonArray(),
                ["unreachableNodeIds"] = ToArray(nodeIds),
                ["traversalNodeIds"] = new JsonArray(),
                ["traversalEdgeIds"] = new JsonArray(),
                ["reachablePairs"] = new JsonArray(),
                ["terminalReachability"] = new JsonArray(),
                ["cycleComponents"] = new JsonArray(),
                ["cycleEdgeIds"] = new JsonArray(),
                ["fixedPointPasses"] = 0,
                ["findings"] = new JsonArray(findings.Select(finding => (JsonNode?)new JsonObject
                {
                    ["code"] = finding.Code,
                    ["subjectId"] = finding.SubjectId
                }).ToArray())
            };
        }

        var adjacency = nodeIds.ToDictionary(id => id, _ => new List<(string EdgeId, string From, string To)>(), StringComparer.Ordinal);
        foreach (var edge in edges) adjacency[edge.From].Add(edge);
        foreach (var (nodeId, outgoing) in adjacency)
            adjacency[nodeId] = outgoing.OrderBy(edge => edge.To, StringComparer.Ordinal)
                .ThenBy(edge => edge.EdgeId, StringComparer.Ordinal).ToList();

        (List<string> Reached, int Passes) ClosureFrom(string startNodeId)
        {
            var reached = new HashSet<string>(StringComparer.Ordinal) { startNodeId };
            var frontier = new List<string> { startNodeId };
            var passes = 0;
            while (frontier.Count > 0)
            {
                var next = new HashSet<string>(StringComparer.Ordinal);
                foreach (var nodeId in frontier.OrderBy(id => id, StringComparer.Ordinal))
                    foreach (var edge in adjacency[nodeId])
                        if (reached.Add(edge.To)) next.Add(edge.To);
                frontier = next.ToList();
                passes++;
            }
            return (reached.OrderBy(id => id, StringComparer.Ordinal).ToList(), passes);
        }

        var closures = nodeIds.ToDictionary(id => id, ClosureFrom, StringComparer.Ordinal);
        var reachablePairs = nodeIds.SelectMany(from => closures[from].Reached
            .Select(to => (JsonNode?)new JsonObject { ["from"] = from, ["to"] = to })).ToArray();
        var reachableNodeSet = new HashSet<string>(rootNodeIds.SelectMany(root => closures[root].Reached), StringComparer.Ordinal);
        var reachableNodeIds = reachableNodeSet.OrderBy(id => id, StringComparer.Ordinal).ToList();
        var unreachableNodeIds = nodeIds.Where(id => !reachableNodeSet.Contains(id)).ToList();

        var traversalNodeIds = new List<string>();
        var traversalEdgeIds = new List<string>();
        var traversedNodes = new HashSet<string>(StringComparer.Ordinal);
        var traversedEdges = new HashSet<string>(StringComparer.Ordinal);
        var frontierNodes = rootNodeIds.ToList();
        while (frontierNodes.Count > 0)
        {
            var nodeId = frontierNodes[0];
            frontierNodes.RemoveAt(0);
            if (!traversedNodes.Add(nodeId)) continue;
            traversalNodeIds.Add(nodeId);
            foreach (var edge in adjacency[nodeId])
            {
                if (traversedEdges.Add(edge.EdgeId)) traversalEdgeIds.Add(edge.EdgeId);
                if (!traversedNodes.Contains(edge.To)) frontierNodes.Add(edge.To);
            }
            frontierNodes.Sort(StringComparer.Ordinal);
        }

        var terminalReachability = nodeIds.Select(nodeId => (JsonNode?)new JsonObject
        {
            ["nodeId"] = nodeId,
            ["terminalNodeIds"] = new JsonArray(closures[nodeId].Reached
                .Where(terminalNodeSet.Contains).Select(id => JsonValue.Create(id)).ToArray())
        }).ToArray();

        var assignedCycleNodes = new HashSet<string>(StringComparer.Ordinal);
        var cycleComponents = new List<List<string>>();
        foreach (var nodeId in nodeIds)
        {
            if (assignedCycleNodes.Contains(nodeId)) continue;
            var mutuallyReachable = nodeIds.Where(peerNodeId =>
                closures[nodeId].Reached.Contains(peerNodeId) && closures[peerNodeId].Reached.Contains(nodeId)).ToList();
            var hasSelfLoop = edges.Any(edge => edge.From == nodeId && edge.To == nodeId);
            if (mutuallyReachable.Count > 1 || hasSelfLoop)
            {
                foreach (var member in mutuallyReachable) assignedCycleNodes.Add(member);
                cycleComponents.Add(mutuallyReachable);
            }
        }
        cycleComponents = cycleComponents.OrderBy(component => string.Join("\u0000", component), StringComparer.Ordinal).ToList();
        var cycleComponentByNode = new Dictionary<string, int>(StringComparer.Ordinal);
        for (var index = 0; index < cycleComponents.Count; index++)
            foreach (var member in cycleComponents[index]) cycleComponentByNode[member] = index;
        var cycleEdgeIds = edges
            .Where(edge => cycleComponentByNode.ContainsKey(edge.From)
                && cycleComponentByNode[edge.From] == cycleComponentByNode.GetValueOrDefault(edge.To, -1))
            .Select(edge => edge.EdgeId).OrderBy(id => id, StringComparer.Ordinal).ToList();

        return new JsonObject
        {
            ["disposition"] = "CLOSED",
            ["nodeIds"] = ToArray(nodeIds),
            ["edgeIds"] = new JsonArray(edges.Select(edge => JsonValue.Create(edge.EdgeId)).ToArray()),
            ["rootNodeIds"] = ToArray(rootNodeIds),
            ["terminalNodeIds"] = ToArray(terminalNodeIds),
            ["reachableNodeIds"] = ToArray(reachableNodeIds),
            ["unreachableNodeIds"] = ToArray(unreachableNodeIds),
            ["traversalNodeIds"] = ToArray(traversalNodeIds),
            ["traversalEdgeIds"] = ToArray(traversalEdgeIds),
            ["reachablePairs"] = new JsonArray(reachablePairs),
            ["terminalReachability"] = new JsonArray(terminalReachability),
            ["cycleComponents"] = new JsonArray(cycleComponents.Select(component =>
                (JsonNode?)new JsonArray(component.Select(id => JsonValue.Create(id)).ToArray())).ToArray()),
            ["cycleEdgeIds"] = ToArray(cycleEdgeIds),
            ["fixedPointPasses"] = Math.Max(0, closures.Values.Select(closure => closure.Passes).DefaultIfEmpty(0).Max()),
            ["findings"] = new JsonArray()
        };
    }

    private static JsonArray AsListOrEmpty(JsonObject graph, string key) => graph[key] as JsonArray ?? new JsonArray();

    private static JsonArray ToArray(IEnumerable<string> values) =>
        new(values.Select(value => JsonValue.Create(value)).ToArray());

    private static JsonArray AsArray(JsonNode? value) =>
        value as JsonArray ?? throw new SemanticTransformationRefusalException("OPERAND_NOT_ARRAY");

    private static readonly JsonSerializerOptions JsonSerializerOptionsJson = new()
    {
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static JsonNode? AtPath(JsonNode? source, string path)
    {
        var current = source;
        foreach (var segment in path.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            current = current switch
            {
                JsonArray array when int.TryParse(segment, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
                    && index >= 0 && index < array.Count => array[index],
                JsonArray => null,
                JsonObject target => target[segment],
                JsonValue scalar when scalar.TryGetValue<string>(out var text)
                    && int.TryParse(segment, NumberStyles.None, CultureInfo.InvariantCulture, out var index)
                    && index >= 0 && index < text.Length => JsonValue.Create(text[index].ToString()),
                _ => null
            };
            if (current is null) return null;
        }
        return current;
    }

    private static JsonNode? ReadPath(JsonObject authority, Dictionary<string, JsonNode?> scope, bool borrow)
    {
        var value = AtPath(scope.GetValueOrDefault(authority["from"]?.GetValue<string>() ?? "input"),
            authority["path"]?.GetValue<string>() ?? "");
        return borrow ? value : value?.DeepClone();
    }

    private static bool Truthy(JsonNode? value) => value switch
    {
        null => false,
        JsonValue scalar when scalar.TryGetValue<bool>(out var boolean) => boolean,
        JsonValue scalar when scalar.TryGetValue<string>(out var text) => text.Length > 0,
        JsonValue scalar when TryGetNumber(scalar, out var number) => number != 0 && !double.IsNaN(number),
        JsonArray array => array.Count > 0,
        JsonObject target => target.Count > 0,
        _ => true
    };

    private static bool StrictEquals(JsonNode? left, JsonNode? right)
    {
        if (!IsPrimitiveOperand(left) || !IsPrimitiveOperand(right))
            throw new SemanticTransformationRefusalException("OPERAND_NOT_PRIMITIVE");
        if (left is null && right is null) return true;
        if (left is null || right is null || left is not JsonValue leftValue || right is not JsonValue rightValue)
            return false;
        if (leftValue.TryGetValue<bool>(out var leftBoolean) || rightValue.TryGetValue<bool>(out var rightBoolean))
            return leftValue.TryGetValue<bool>(out var leftBool) && rightValue.TryGetValue<bool>(out var rightBool) && leftBool == rightBool;
        if (leftValue.TryGetValue<string>(out var leftText) || rightValue.TryGetValue<string>(out var rightText))
            return leftValue.TryGetValue<string>(out var leftString) && rightValue.TryGetValue<string>(out var rightString)
                && string.Equals(leftString, rightString, StringComparison.Ordinal);
        if (TryGetNumber(leftValue, out var leftNumber) || TryGetNumber(rightValue, out var rightNumber))
            return TryGetNumber(leftValue, out var leftNum) && TryGetNumber(rightValue, out var rightNum) && leftNum == rightNum;
        return false;
    }

    private static bool GreaterThan(JsonNode? left, JsonNode? right)
    {
        if (TryGetNumber(left, out var leftNumber) && TryGetNumber(right, out var rightNumber))
            return leftNumber > rightNumber;
        if (IsString(left) && IsString(right))
            return string.Compare(AsString(left), AsString(right), StringComparison.Ordinal) > 0;
        throw new SemanticTransformationRefusalException("OPERAND_NOT_ORDERED");
    }

    private const double SafeIntegerMaxDouble = 9007199254740991d;
    private static readonly BigInteger SafeIntegerMinInteger = new(-9007199254740991L);
    private static readonly BigInteger SafeIntegerMaxInteger = new(9007199254740991L);

    private static JsonNode IntegerArithmetic(JsonNode? left, JsonNode? right, string operation)
    {
        var a = IntegerOperand(left);
        var b = IntegerOperand(right);
        BigInteger result;
        switch (operation)
        {
            case "add": result = a + b; break;
            case "subtract": result = a - b; break;
            case "multiply": result = a * b; break;
            case "divide":
                if (b.IsZero) throw Refuse("DIVISION_BY_ZERO");
                result = a / b;
                break;
            case "modulo":
                if (b.IsZero) throw Refuse("MODULO_BY_ZERO");
                result = a % b;
                break;
            default:
                throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '{operation}'");
        }
        if (result < SafeIntegerMinInteger || result > SafeIntegerMaxInteger) throw Refuse("INTEGER_OVERFLOW");
        return JsonValue.Create((long)result)!;
    }

    private static BigInteger IntegerOperand(JsonNode? value)
    {
        if (!TryGetNumber(value, out var number) || !double.IsFinite(number) || number != Math.Truncate(number))
            throw Refuse("OPERAND_NOT_INTEGER");
        if (Math.Abs(number) > SafeIntegerMaxDouble) throw Refuse("OPERAND_NOT_SAFE_INTEGER");
        return new BigInteger(number);
    }

    private static int Length(JsonNode? value) => value switch
    {
        JsonArray array => array.Count,
        JsonValue scalar when scalar.TryGetValue<string>(out var text) => text.Length,
        _ => throw new SemanticTransformationRefusalException("OPERAND_NOT_MEASURABLE")
    };

    private static bool Includes(JsonNode? container, JsonNode? value) => container switch
    {
        JsonArray array => array.Any(item => JsonNode.DeepEquals(item, value)),
        JsonValue scalar when scalar.TryGetValue<string>(out var text) =>
            text.Contains(AsString(value), StringComparison.Ordinal),
        _ => throw new SemanticTransformationRefusalException("OPERAND_NOT_ADMITTED")
    };

    private static bool Intersects(JsonNode? left, JsonNode? right)
    {
        var leftArray = AsArray(left);
        var rightArray = AsArray(right);
        return leftArray.Any(leftMember => rightArray.Any(rightMember => JsonNode.DeepEquals(leftMember, rightMember)));
    }

    private static bool TryGetNumber(JsonNode? value, out double number)
    {
        if (value is JsonValue scalar) return TryGetNumber(scalar, out number);
        number = 0;
        return false;
    }

    private static bool TryGetNumber(JsonValue scalar, out double value)
    {
        value = 0;
        if (scalar.TryGetValue<double>(out var asDouble)) { value = asDouble; return true; }
        if (scalar.TryGetValue<int>(out var asInt)) { value = asInt; return true; }
        if (scalar.TryGetValue<long>(out var asLong)) { value = asLong; return true; }
        if (scalar.TryGetValue<decimal>(out var asDecimal)) { value = (double)asDecimal; return true; }
        return false;
    }

    private static bool IsPrimitiveOperand(JsonNode? value)
    {
        if (value is null) return true;
        if (value is not JsonValue scalar) return false;
        return scalar.TryGetValue<bool>(out _) || scalar.TryGetValue<string>(out _) || TryGetNumber(scalar, out _);
    }

    private static bool IsString(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out _);

    private static string AsString(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : "";

    private static string NumberText(double value)
    {
        if (double.IsNaN(value)) return "NaN";
        if (value == 0) return "0";
        if (value == Math.Truncate(value) && Math.Abs(value) < 1e15)
            return ((long)value).ToString(CultureInfo.InvariantCulture);
        return value.ToString("R", CultureInfo.InvariantCulture);
    }

    private static string CoerceText(JsonNode? value) => value switch
    {
        null => "null",
        JsonValue scalar when scalar.TryGetValue<bool>(out var boolean) => boolean ? "true" : "false",
        JsonValue scalar when TryGetNumber(scalar, out var number) => NumberText(number),
        JsonValue scalar when scalar.TryGetValue<string>(out var text) => text,
        JsonArray array => string.Join(",", array.Select(CoerceText)),
        JsonObject => "[object Object]",
        _ => throw new SemanticTransformationRefusalException("OPERAND_NOT_PRIMITIVE")
    };
}
