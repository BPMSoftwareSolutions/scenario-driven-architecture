using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>Executes the canonical transformation vocabulary from authority data.</summary>
public sealed class SemanticTransformationEngine
{
    public JsonNode? Transform(JsonObject expression, JsonNode? input, JsonNode? root = null) =>
        Evaluate(expression, new Dictionary<string, JsonNode?>
        {
            ["input"] = input,
            ["root"] = root ?? input
        });

    private JsonNode? Evaluate(JsonNode? expression, Dictionary<string, JsonNode?> scope)
    {
        if (expression is not JsonObject authority || authority["op"] is not JsonValue operationValue)
            return expression?.DeepClone();
        var operation = operationValue.GetValue<string>();
        JsonNode? Eval(string property, Dictionary<string, JsonNode?>? next = null) =>
            Evaluate(authority[property], next ?? scope);

        return operation switch
        {
            "literal" => authority["value"]?.DeepClone(),
            "path" => AtPath(scope.GetValueOrDefault(authority["from"]?.GetValue<string>() ?? "input"), authority["path"]?.GetValue<string>())?.DeepClone(),
            "object" => EvaluateObject(authority["fields"] as JsonObject ?? throw new InvalidOperationException("object requires fields"), scope),
            "array" => new JsonArray((authority["items"] as JsonArray ?? throw new InvalidOperationException("array requires items"))
                .Select(item => Evaluate(item, scope)).ToArray()),
            "merge" => EvaluateMerge(authority["values"] as JsonArray ?? throw new InvalidOperationException("merge requires values"), scope),
            "map" => EvaluateSequence(authority, scope, "map"),
            "flat-map" => EvaluateSequence(authority, scope, "flat-map"),
            "filter" => EvaluateSequence(authority, scope, "filter"),
            "find" => EvaluateSequence(authority, scope, "find"),
            "some" => EvaluateSequence(authority, scope, "some"),
            "every" => EvaluateSequence(authority, scope, "every"),
            "includes" => JsonValue.Create(Includes(Eval("in"), Eval("value"))),
            "intersects" => JsonValue.Create(AsArray(Eval("left")).Any(left => AsArray(Eval("right")).Any(right => JsonNode.DeepEquals(left, right)))),
            "equals" => JsonValue.Create(JsonNode.DeepEquals(Eval("left"), Eval("right"))),
            "length" => JsonValue.Create(Length(Eval("value"))),
            "greater-than" => JsonValue.Create(AsDecimal(Eval("left")) > AsDecimal(Eval("right"))),
            "if" => AsBoolean(Eval("when")) ? Eval("then") : Eval("else"),
            "unique" => new JsonArray(AsArray(Eval("value")).GroupBy(item => item?.ToJsonString() ?? "null").Select(group => group.First()?.DeepClone()).ToArray()),
            "object-values" => new JsonArray((Eval("value") as JsonObject ?? throw new InvalidOperationException("object-values value is not an object"))
                .OrderBy(field => field.Key, StringComparer.Ordinal).Select(field => field.Value?.DeepClone()).ToArray()),
            "join" => JsonValue.Create(string.Join(authority["separator"]?.GetValue<string>() ?? "", AsArray(Eval("value")).Select(AsString))),
            "format" => JsonValue.Create(EvaluateFormat(authority, scope)),
            "escape-html" => JsonValue.Create(WebUtility.HtmlEncode(AsString(Eval("value")))),
            "sha256" => JsonValue.Create(Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(AsString(Eval("value"))))).ToLowerInvariant()),
            "base64-decode-utf8" => JsonValue.Create(Encoding.UTF8.GetString(Convert.FromBase64String(AsString(Eval("value"))))),
            "json-stringify" => JsonValue.Create(Eval("value")?.ToJsonString() ?? "null"),
            "parse-json" => JsonNode.Parse(AsString(Eval("value"))),
            "try-parse-json" => TryParseJson(AsString(Eval("value"))),
            "let" => EvaluateLet(authority, scope),
            _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '{operation}'")
        };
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
            var source = Evaluate(value, scope) as JsonObject ?? throw new InvalidOperationException("merge value is not an object");
            foreach (var field in source) result[field.Key] = field.Value?.DeepClone();
        }
        return result;
    }

    private JsonNode? EvaluateSequence(JsonObject authority, Dictionary<string, JsonNode?> scope, string operation)
    {
        var source = AsArray(Evaluate(authority["from"], scope));
        var variable = authority["as"]?.GetValue<string>() ?? throw new InvalidOperationException($"{operation} requires as");
        var result = new JsonArray();
        for (var index = 0; index < source.Count; index++)
        {
            var next = new Dictionary<string, JsonNode?>(scope)
            {
                [variable] = source[index],
                [$"{variable}Index"] = JsonValue.Create(index)
            };
            if (operation == "map") result.Add(Evaluate(authority["value"], next));
            else if (operation == "flat-map")
            {
                foreach (var item in AsArray(Evaluate(authority["value"], next))) result.Add(item?.DeepClone());
            }
            else
            {
                var matches = AsBoolean(Evaluate(authority["where"], next));
                if (operation == "filter" && matches) result.Add(source[index]?.DeepClone());
                if (operation == "find" && matches) return source[index]?.DeepClone();
                if (operation == "some" && matches) return JsonValue.Create(true);
                if (operation == "every" && !matches) return JsonValue.Create(false);
            }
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

    private static JsonObject TryParseJson(string text)
    {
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
            return new JsonObject
            {
                ["disposition"] = "NOT_PARSED",
                ["value"] = null
            };
        }
    }

    private string EvaluateFormat(JsonObject authority, Dictionary<string, JsonNode?> scope)
    {
        var result = authority["template"]?.GetValue<string>() ?? "";
        var values = authority["values"] as JsonObject ?? throw new InvalidOperationException("format requires values");
        foreach (var value in values) result = result.Replace($"{{{value.Key}}}", AsString(Evaluate(value.Value, scope)), StringComparison.Ordinal);
        return result;
    }

    private static JsonNode? AtPath(JsonNode? source, string? path) =>
        (path ?? "").Split('.', StringSplitOptions.RemoveEmptyEntries)
            .Aggregate(source, (current, segment) =>
                current is JsonArray array && int.TryParse(segment, out var index) ? index >= 0 && index < array.Count ? array[index] : null : current?[segment]);

    private static JsonArray AsArray(JsonNode? value) => value as JsonArray ?? throw new InvalidOperationException("transformation value is not an array");
    private static bool AsBoolean(JsonNode? value) => value?.GetValue<bool>() ?? false;
    private static decimal AsDecimal(JsonNode? value)
    {
        // JsonValue instances constructed natively in-process (e.g. JsonValue.Create(int) from
        // Length()) only convert cleanly via their exact CLR backing type; only values parsed
        // from JSON text convert flexibly via GetValue<decimal>(). Try the common numeric
        // backing types explicitly so both sources work.
        if (value is JsonValue scalar)
        {
            if (scalar.TryGetValue<decimal>(out var asDecimal)) return asDecimal;
            if (scalar.TryGetValue<int>(out var asInt)) return asInt;
            if (scalar.TryGetValue<long>(out var asLong)) return asLong;
            if (scalar.TryGetValue<double>(out var asDouble)) return (decimal)asDouble;
        }
        throw new InvalidOperationException("transformation value is not numeric");
    }
    private static string AsString(JsonNode? value) => value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : value?.ToJsonString() ?? "";
    private static bool Includes(JsonNode? container, JsonNode? value) => container switch
    {
        JsonArray array => array.Any(item => JsonNode.DeepEquals(item, value)),
        JsonValue scalar when scalar.TryGetValue<string>(out var text) => text.Contains(AsString(value), StringComparison.Ordinal),
        _ => throw new InvalidOperationException("transformation includes value is not a string or array")
    };
    private static int Length(JsonNode? value) => value switch
    {
        JsonArray array => array.Count,
        JsonValue scalar when scalar.TryGetValue<string>(out var text) => text.Length,
        _ => throw new InvalidOperationException("transformation value has no length")
    };
}
