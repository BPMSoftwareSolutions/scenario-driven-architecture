import type { JsonRecord } from "../../model/consumer-workspace-facts.js";

export interface EmittedCsharpExpression {
  readonly expression: string;
  readonly bindings: readonly string[];
}

export const CSHARP_COLLECTION_OPERATORS: readonly string[] = Object.freeze([
  "map", "flat-map", "filter", "find", "some", "every"
]);

function isExpression(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) && typeof (value as JsonRecord).op === "string";
}

function csText(value: string): string {
  return JSON.stringify(value);
}

function literal(value: unknown): string {
  return `Sfx.ParseLiteral(${csText(JSON.stringify(value) ?? "null")})`;
}

function scopeName(depth: number): string {
  return depth === 0 ? "scope" : `s${depth - 1}`;
}

function refuse(op: string): never {
  throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${op}'`);
}

function emit(node: unknown, depth: number, bindings: Set<string>): string {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return literal(node);
  if (!isExpression(node)) refuse(String((node as JsonRecord).op));
  const op = String(node.op);
  const child = (value: unknown): string => emit(value, depth, bindings);
  switch (op) {
    case "literal": return literal(node.value);
    case "path": {
      const from = typeof node.from === "string" && node.from.length > 0 ? node.from : "input";
      if (!bindings.has(from)) bindings.add(from);
      return `Sfx.ValueAt(Sfx.Var(${scopeName(depth)}, ${csText(from)}), ${csText(String(node.path ?? ""))})`;
    }
    case "object": {
      const fields = node.fields;
      if (fields === null || typeof fields !== "object" || Array.isArray(fields)) refuse("object");
      const entries = Object.entries(fields as JsonRecord).map(([key, value]) => `(${csText(key)}, ${child(value)})`);
      return `Sfx.Object(${entries.join(", ")})`;
    }
    case "array": {
      const items = Array.isArray(node.items) ? node.items : [];
      return `Sfx.Array(${items.map((item) => child(item)).join(", ")})`;
    }
    case "merge": {
      const values = Array.isArray(node.values) ? node.values : [];
      return `Sfx.Merge(${values.map((value) => child(value)).join(", ")})`;
    }
    case "map":
    case "flat-map":
    case "filter":
    case "find":
    case "some":
    case "every": {
      const as = String(node.as);
      const body = emit(op === "map" || op === "flat-map" ? node.value : node.where, depth + 1, bindings);
      const helper = op === "map" ? "Map"
        : op === "flat-map" ? "FlatMap"
          : op === "filter" ? "Filter"
            : op === "find" ? "Find"
              : op === "some" ? "Some" : "Every";
      return `Sfx.${helper}(${scopeName(depth)}, ${child(node.from)}, ${csText(as)}, ${scopeName(depth + 1)} => ${body})`;
    }
    case "includes": return `JsonValue.Create(Sfx.Includes(${child(node.in)}, ${child(node.value)}))`;
    case "intersects": return `JsonValue.Create(Sfx.Intersects(${child(node.left)}, ${child(node.right)}))`;
    case "equals": return `JsonValue.Create(Sfx.Equals(${child(node.left)}, ${child(node.right)}))`;
    case "length": return `JsonValue.Create(Sfx.Length(${child(node.value)}))`;
    case "greater-than": return `JsonValue.Create(Sfx.GreaterThan(${child(node.left)}, ${child(node.right)}))`;
    case "if": return `(Sfx.Truthy(${child(node.when)}) ? ${child(node.then)} : ${child(node.else)})`;
    case "unique": return `Sfx.Unique(${child(node.value)})`;
    case "object-values": return `Sfx.ObjectValues(${child(node.value)})`;
    case "join": return `JsonValue.Create(Sfx.Join(${child(node.value)}, ${csText(String(node.separator ?? ""))}))`;
    case "format": {
      const values = node.values;
      if (values === null || typeof values !== "object" || Array.isArray(values)) refuse("format");
      const entries = Object.entries(values as JsonRecord).map(([key, value]) => `(${csText(key)}, ${child(value)})`);
      return `JsonValue.Create(Sfx.Format(${csText(String(node.template ?? ""))}, ${entries.join(", ")}))`;
    }
    case "trim": return `JsonValue.Create(Sfx.Trim(${child(node.value)}))`;
    case "lower-case": return `JsonValue.Create(Sfx.LowerCase(${child(node.value)}))`;
    case "escape-html": return `JsonValue.Create(Sfx.EscapeHtml(${child(node.value)}))`;
    case "sha256": return `JsonValue.Create(Sfx.Sha256(${child(node.value)}))`;
    case "base64-decode-utf8": return `JsonValue.Create(Sfx.Base64DecodeUtf8(${child(node.value)}))`;
    case "json-stringify": return `JsonValue.Create(Sfx.JsonStringify(${child(node.value)}))`;
    case "canonicalize": return `Sfx.Canonicalize(${child(node.value)})`;
    case "directed-graph-closure": return `Sfx.DirectedGraphClosure(${child(node.value)})`;
    case "parse-json": return `Sfx.ParseJson(${child(node.value)})`;
    case "try-parse-json": return `Sfx.TryParseJson(${child(node.value)})`;
    case "let": {
      const declarations = node.bindings;
      if (declarations === null || typeof declarations !== "object" || Array.isArray(declarations)) refuse("let");
      const steps: string[] = [];
      let nextBound = new Set(bindings);
      for (const [name, value] of Object.entries(declarations as JsonRecord)) {
        steps.push(`${scopeName(depth + 1)} = Sfx.Bind(${scopeName(depth + 1)}, ${csText(name)}, ${emit(value, depth + 1, nextBound)});`);
        nextBound.add(name);
        nextBound = new Set(nextBound);
      }
      const value = emit(node.value, depth + 1, nextBound);
      return `((Func<Dictionary<string, JsonNode?>, JsonNode?>)((Dictionary<string, JsonNode?> ${scopeName(depth + 1)}) => { ${steps.join(" ")} return ${value}; }))(${scopeName(depth)})`;
    }
    default:
      return refuse(op);
  }
}

export function emitCsharpExpression(ast: unknown): EmittedCsharpExpression {
  const bindings = new Set<string>();
  const expression = emit(ast, 0, bindings);
  return Object.freeze({ expression, bindings: Object.freeze([...bindings].sort()) });
}

export function csharpExpressionPrelude(visibility: "private" | "public" = "private"): string {
  return `${visibility} static class Sfx
{
    public sealed class Refusal : Exception
    {
        public Refusal(string code) : base(code)
        {
        }
    }

    private static readonly JsonSerializerOptions RelaxedJson = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    private static Refusal NotAdmitted(string code) => new(code);

    public static JsonNode? ParseLiteral(string json) => JsonNode.Parse(json);

    public static JsonNode? Var(Dictionary<string, JsonNode?> scope, string name) =>
        scope.TryGetValue(name, out var value) ? value?.DeepClone() : null;

    public static Dictionary<string, JsonNode?> Bind(Dictionary<string, JsonNode?> scope, string name, JsonNode? value)
    {
        var next = new Dictionary<string, JsonNode?>(scope, StringComparer.Ordinal);
        next[name] = value?.DeepClone();
        return next;
    }

    public static JsonNode? ValueAt(JsonNode? source, string dottedPath)
    {
        var current = source;
        foreach (var segment in dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries))
        {
            if (current is null) return null;
            if (current is JsonObject target)
            {
                current = target[segment];
            }
            else if (current is JsonArray array)
            {
                if (segment == "length") current = JsonValue.Create(array.Count);
                else if (int.TryParse(segment, NumberStyles.None, CultureInfo.InvariantCulture, out var arrayIndex)
                    && arrayIndex >= 0 && arrayIndex < array.Count) current = array[arrayIndex];
                else current = null;
            }
            else if (current is JsonValue scalar && scalar.TryGetValue<string>(out var sourceText))
            {
                if (segment == "length") current = JsonValue.Create(sourceText.Length);
                else if (int.TryParse(segment, NumberStyles.None, CultureInfo.InvariantCulture, out var textIndex)
                    && textIndex >= 0 && textIndex < sourceText.Length) current = JsonValue.Create(sourceText[textIndex].ToString());
                else current = null;
            }
            else current = null;
        }
        return current?.DeepClone();
    }

    public static bool Truthy(JsonNode? value)
    {
        if (value is null) return false;
        if (value is JsonValue scalar)
        {
            if (scalar.TryGetValue<bool>(out var flag)) return flag;
            if (scalar.TryGetValue<string>(out var text)) return text.Length > 0;
            if (TryNumber(scalar, out var number)) return number != 0 && !double.IsNaN(number);
            return true;
        }
        if (value is JsonArray array) return array.Count > 0;
        if (value is JsonObject target) return target.Count > 0;
        return true;
    }

    public static bool IsPrimitive(JsonNode? value) =>
        value is null || (value is JsonValue scalar
            && (scalar.TryGetValue<bool>(out _) || scalar.TryGetValue<string>(out _) || TryNumber(scalar, out _)));

    public static bool Equals(JsonNode? left, JsonNode? right)
    {
        if (!IsPrimitive(left) || !IsPrimitive(right)) throw NotAdmitted("OPERAND_NOT_PRIMITIVE");
        if (left is null || right is null) return left is null && right is null;
        var leftScalar = (JsonValue)left;
        var rightScalar = (JsonValue)right;
        if (leftScalar.TryGetValue<bool>(out var leftFlag) || rightScalar.TryGetValue<bool>(out var rightFlag))
        {
            return leftScalar.TryGetValue<bool>(out leftFlag) && rightScalar.TryGetValue<bool>(out rightFlag) && leftFlag == rightFlag;
        }
        if (leftScalar.TryGetValue<string>(out var leftText) || rightScalar.TryGetValue<string>(out var rightText))
        {
            return leftScalar.TryGetValue<string>(out leftText) && rightScalar.TryGetValue<string>(out rightText)
                && string.Equals(leftText, rightText, StringComparison.Ordinal);
        }
        return TryNumber(leftScalar, out var leftNumber) && TryNumber(rightScalar, out var rightNumber) && leftNumber == rightNumber;
    }

    public static bool GreaterThan(JsonNode? left, JsonNode? right)
    {
        if (TryNumber(left, out var leftNumber) && TryNumber(right, out var rightNumber)) return leftNumber > rightNumber;
        if (IsString(left) && IsString(right)) return string.CompareOrdinal(AsString(left), AsString(right)) > 0;
        throw NotAdmitted("OPERAND_NOT_ORDERED");
    }

    public static int Length(JsonNode? value)
    {
        if (value is JsonArray array) return array.Count;
        if (value is JsonValue scalar && scalar.TryGetValue<string>(out var text)) return text.Length;
        throw NotAdmitted("OPERAND_NOT_MEASURABLE");
    }

    public static JsonNode? Object(params (string Key, JsonNode? Value)[] fields)
    {
        var result = new JsonObject();
        foreach (var (key, value) in fields) result[key] = value?.DeepClone();
        return result;
    }

    public static JsonNode? Array(params JsonNode?[] items)
    {
        var result = new JsonArray();
        foreach (var item in items) result.Add(item?.DeepClone());
        return result;
    }

    public static JsonNode? Merge(params JsonNode?[] values)
    {
        var result = new JsonObject();
        foreach (var value in values)
        {
            if (value is null) continue;
            if (value is JsonObject source)
            {
                foreach (var field in source) result[field.Key] = field.Value?.DeepClone();
                continue;
            }
            if (value is JsonArray array)
            {
                for (var index = 0; index < array.Count; index++)
                    result[index.ToString(CultureInfo.InvariantCulture)] = array[index]?.DeepClone();
                continue;
            }
            throw NotAdmitted("OPERAND_NOT_OBJECT");
        }
        return result;
    }

    public static JsonNode? Map(Dictionary<string, JsonNode?> scope, JsonNode? source, string asName, Func<Dictionary<string, JsonNode?>, JsonNode?> body)
    {
        var array = AsArray(source);
        var result = new JsonArray();
        for (var index = 0; index < array.Count; index++)
        {
            var next = Bind(Bind(scope, asName, array[index]), asName + "Index", JsonValue.Create(index));
            result.Add(body(next)?.DeepClone());
        }
        return result;
    }

    public static JsonNode? FlatMap(Dictionary<string, JsonNode?> scope, JsonNode? source, string asName, Func<Dictionary<string, JsonNode?>, JsonNode?> body)
    {
        var array = AsArray(source);
        var result = new JsonArray();
        for (var index = 0; index < array.Count; index++)
        {
            var next = Bind(Bind(scope, asName, array[index]), asName + "Index", JsonValue.Create(index));
            var mapped = body(next);
            if (mapped is JsonArray mappedArray)
            {
                foreach (var item in mappedArray) result.Add(item?.DeepClone());
            }
            else
            {
                result.Add(mapped?.DeepClone());
            }
        }
        return result;
    }

    public static JsonNode? Filter(Dictionary<string, JsonNode?> scope, JsonNode? source, string asName, Func<Dictionary<string, JsonNode?>, JsonNode?> body)
    {
        var array = AsArray(source);
        var result = new JsonArray();
        for (var index = 0; index < array.Count; index++)
        {
            var next = Bind(Bind(scope, asName, array[index]), asName + "Index", JsonValue.Create(index));
            if (Truthy(body(next))) result.Add(array[index]?.DeepClone());
        }
        return result;
    }

    public static JsonNode? Find(Dictionary<string, JsonNode?> scope, JsonNode? source, string asName, Func<Dictionary<string, JsonNode?>, JsonNode?> body)
    {
        var array = AsArray(source);
        for (var index = 0; index < array.Count; index++)
        {
            var next = Bind(Bind(scope, asName, array[index]), asName + "Index", JsonValue.Create(index));
            if (Truthy(body(next))) return array[index]?.DeepClone();
        }
        return null;
    }

    public static JsonNode? Some(Dictionary<string, JsonNode?> scope, JsonNode? source, string asName, Func<Dictionary<string, JsonNode?>, JsonNode?> body)
    {
        var array = AsArray(source);
        for (var index = 0; index < array.Count; index++)
        {
            var next = Bind(Bind(scope, asName, array[index]), asName + "Index", JsonValue.Create(index));
            if (Truthy(body(next))) return JsonValue.Create(true);
        }
        return JsonValue.Create(false);
    }

    public static JsonNode? Every(Dictionary<string, JsonNode?> scope, JsonNode? source, string asName, Func<Dictionary<string, JsonNode?>, JsonNode?> body)
    {
        var array = AsArray(source);
        for (var index = 0; index < array.Count; index++)
        {
            var next = Bind(Bind(scope, asName, array[index]), asName + "Index", JsonValue.Create(index));
            if (!Truthy(body(next))) return JsonValue.Create(false);
        }
        return JsonValue.Create(true);
    }

    public static bool Includes(JsonNode? container, JsonNode? value)
    {
        if (container is JsonArray array) return array.Any(item => JsonNode.DeepEquals(item, value));
        if (container is JsonValue scalar && scalar.TryGetValue<string>(out var text))
            return text.Contains(CoerceText(value), StringComparison.Ordinal);
        throw NotAdmitted("OPERAND_NOT_ADMITTED");
    }

    public static bool Intersects(JsonNode? left, JsonNode? right)
    {
        var leftArray = AsArray(left);
        var rightArray = AsArray(right);
        return leftArray.Any(leftMember => rightArray.Any(rightMember => JsonNode.DeepEquals(leftMember, rightMember)));
    }

    public static JsonNode? Unique(JsonNode? value)
    {
        var members = AsArray(value);
        var result = new JsonArray();
        foreach (var member in members)
        {
            if (member is JsonArray || member is JsonObject) throw NotAdmitted("OPERAND_NOT_PRIMITIVE");
            var duplicate = false;
            foreach (var prior in result)
            {
                if (Equals(prior, member))
                {
                    duplicate = true;
                    break;
                }
            }
            if (!duplicate) result.Add(member?.DeepClone());
        }
        return result;
    }

    public static JsonNode? ObjectValues(JsonNode? value)
    {
        if (value is not JsonObject target) throw NotAdmitted("OPERAND_NOT_OBJECT");
        var result = new JsonArray();
        foreach (var field in target.OrderBy(field => field.Key, StringComparer.Ordinal))
            result.Add(field.Value?.DeepClone());
        return result;
    }

    public static string Join(JsonNode? value, string separator)
    {
        var members = AsArray(value);
        var rendered = new List<string>();
        foreach (var member in members)
        {
            rendered.Add(member switch
            {
                null => "",
                JsonValue scalar when scalar.TryGetValue<bool>(out var flag) => flag ? "true" : "false",
                JsonValue scalar when TryNumber(scalar, out var number) => NumberText(number),
                JsonValue scalar when scalar.TryGetValue<string>(out var text) => text,
                _ => throw NotAdmitted("OPERAND_NOT_PRIMITIVE")
            });
        }
        return string.Join(separator, rendered);
    }

    public static string Format(string template, params (string Key, JsonNode? Value)[] values)
    {
        var result = template;
        foreach (var (key, value) in values)
        {
            var rendered = value switch
            {
                null => "null",
                JsonValue scalar when scalar.TryGetValue<bool>(out var flag) => flag ? "true" : "false",
                JsonValue scalar when TryNumber(scalar, out var number) => NumberText(number),
                JsonValue scalar when scalar.TryGetValue<string>(out var text) => text,
                _ => throw NotAdmitted("OPERAND_NOT_PRIMITIVE")
            };
            result = result.Replace("{" + key + "}", rendered, StringComparison.Ordinal);
        }
        return result;
    }

    public static string Trim(JsonNode? value) => CoerceText(value).Trim();

    public static string LowerCase(JsonNode? value) => CoerceText(value).ToLowerInvariant();

    public static string EscapeHtml(JsonNode? value) => CoerceText(value)
        .Replace("&", "&amp;", StringComparison.Ordinal)
        .Replace("<", "&lt;", StringComparison.Ordinal)
        .Replace(">", "&gt;", StringComparison.Ordinal)
        .Replace("\\"", "&quot;", StringComparison.Ordinal)
        .Replace("'", "&#39;", StringComparison.Ordinal);

    public static string Sha256(JsonNode? value) =>
        Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(CoerceText(value)))).ToLowerInvariant();

    public static string Base64DecodeUtf8(JsonNode? value) =>
        Encoding.UTF8.GetString(Convert.FromBase64String(CoerceText(value)));

    public static string JsonStringify(JsonNode? value) => value?.ToJsonString(RelaxedJson) ?? "null";

    public static JsonNode? Canonicalize(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(Canonicalize).ToArray());
        if (value is JsonObject target)
        {
            var result = new JsonObject();
            foreach (var field in target.OrderBy(field => field.Key, StringComparer.Ordinal))
                result[field.Key] = Canonicalize(field.Value);
            return result;
        }
        return value?.DeepClone();
    }

    public static JsonNode? ParseJson(JsonNode? value)
    {
        if (value is not JsonValue scalar || !scalar.TryGetValue<string>(out var text)) throw NotAdmitted("OPERAND_NOT_PRIMITIVE");
        try
        {
            return JsonNode.Parse(text);
        }
        catch (JsonException)
        {
            throw NotAdmitted("VALUE_NOT_PARSABLE");
        }
    }

    public static JsonNode? TryParseJson(JsonNode? value)
    {
        if (value is not JsonValue scalar || !scalar.TryGetValue<string>(out var text)) return NotParsed();
        try
        {
            return new JsonObject
            {
                ["disposition"] = "PARSED",
                ["value"] = JsonNode.Parse(text)
            };
        }
        catch (JsonException)
        {
            return NotParsed();
        }
    }

    private static JsonNode? NotParsed() => new JsonObject
    {
        ["disposition"] = "NOT_PARSED",
        ["value"] = null
    };

    public static JsonNode? DirectedGraphClosure(JsonNode? value)
    {
        var graphInputValid = value is JsonObject;
        var graph = value as JsonObject ?? new JsonObject();
        var declaredNodeIds = AsListOrEmpty(graph, "nodeIds");
        var declaredEdges = AsListOrEmpty(graph, "edges");
        var declaredRootNodeIds = AsListOrEmpty(graph, "rootNodeIds");
        var declaredTerminalNodeIds = AsListOrEmpty(graph, "terminalNodeIds");
        var findings = new List<(string Code, string SubjectId)>();
        var findingKeys = new HashSet<string>(StringComparer.Ordinal);
        void AddFinding(string code, string subjectId)
        {
            if (findingKeys.Add(code + "\\u0000" + subjectId)) findings.Add((code, subjectId));
        }

        if (!graphInputValid) AddFinding("GRAPH_INPUT_INVALID", "input");
        if (graph["nodeIds"] is not JsonArray) AddFinding("GRAPH_NODE_IDS_REQUIRED", "nodeIds");
        if (graph["edges"] is not JsonArray) AddFinding("GRAPH_EDGES_REQUIRED", "edges");
        if (graph["rootNodeIds"] is not JsonArray) AddFinding("GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds");
        if (graph["terminalNodeIds"] is not JsonArray) AddFinding("GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds");

        var nodeCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var declared in declaredNodeIds)
        {
            var nodeId = declared is JsonValue nodeValue && nodeValue.TryGetValue<string>(out var nodeText) ? nodeText : null;
            if (string.IsNullOrEmpty(nodeId))
            {
                AddFinding("GRAPH_NODE_ID_INVALID", declared?.ToJsonString() ?? "");
                continue;
            }
            nodeCounts[nodeId] = nodeCounts.GetValueOrDefault(nodeId) + 1;
        }
        foreach (var entry in nodeCounts)
            if (entry.Value > 1) AddFinding("GRAPH_NODE_ID_DUPLICATE", entry.Key);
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
        foreach (var entry in edgeCounts)
            if (entry.Value > 1) AddFinding("GRAPH_EDGE_ID_DUPLICATE", entry.Key);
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
                var nodeId = declared is JsonValue nodeValue && nodeValue.TryGetValue<string>(out var nodeText) ? nodeText : null;
                if (string.IsNullOrEmpty(nodeId)) AddFinding(invalidIdentityCode, declared?.ToJsonString() ?? "");
            }
            var normalized = values.Select(item => item is JsonValue nodeValue && nodeValue.TryGetValue<string>(out var nodeText) ? nodeText : null)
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
                ["nodeIds"] = ToArray(nodeIds),
                ["edgeIds"] = ToArray(edges.Select(edge => edge.EdgeId).Distinct(StringComparer.Ordinal).OrderBy(id => id, StringComparer.Ordinal).ToList()),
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
        foreach (var nodeId in nodeIds)
            adjacency[nodeId] = adjacency[nodeId].OrderBy(edge => edge.To, StringComparer.Ordinal)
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
        cycleComponents = cycleComponents.OrderBy(component => string.Join("\\u0000", component), StringComparer.Ordinal).ToList();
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
        value as JsonArray ?? throw NotAdmitted("OPERAND_NOT_ARRAY");

    private static bool TryNumber(JsonNode? value, out double number)
    {
        if (value is JsonValue scalar) return TryNumber(scalar, out number);
        number = 0;
        return false;
    }

    private static bool TryNumber(JsonValue scalar, out double number)
    {
        number = 0;
        if (scalar.TryGetValue<double>(out var asDouble)) { number = asDouble; return true; }
        if (scalar.TryGetValue<int>(out var asInt)) { number = asInt; return true; }
        if (scalar.TryGetValue<long>(out var asLong)) { number = asLong; return true; }
        if (scalar.TryGetValue<decimal>(out var asDecimal)) { number = (double)asDecimal; return true; }
        return false;
    }

    private static bool IsString(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out _);

    private static string AsString(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : "";

    private static string CoerceText(JsonNode? value)
    {
        if (value is null) return "null";
        if (value is JsonValue scalar)
        {
            if (scalar.TryGetValue<bool>(out var flag)) return flag ? "true" : "false";
            if (TryNumber(scalar, out var number)) return NumberText(number);
            if (scalar.TryGetValue<string>(out var text)) return text;
            return "[object Object]";
        }
        if (value is JsonArray array) return string.Join(",", array.Select(CoerceText));
        return "[object Object]";
    }

    private static string NumberText(double value)
    {
        if (double.IsNaN(value)) return "NaN";
        if (value == 0) return "0";
        if (value == Math.Truncate(value) && Math.Abs(value) < 1e15)
            return ((long)value).ToString(CultureInfo.InvariantCulture);
        return value.ToString("R", CultureInfo.InvariantCulture);
    }
}`;
}
