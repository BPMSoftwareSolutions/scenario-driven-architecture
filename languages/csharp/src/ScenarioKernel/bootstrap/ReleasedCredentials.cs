using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The credentials this kernel process has released (rules C1-C7 of
/// kernel/semantic-authority/execution/observation-credential-redaction.semantic-authority.json).
/// A value is registered when a provider whose registry entry declares
/// <c>credentialPointers</c> returns it at a declared pointer, or when the
/// kernel's own credential boundary releases it; it stays registered for the
/// life of the process. Before a record reaches the observation channel, every
/// string that contains a registered credential, its JSON-escaped form or its
/// base64 form is replaced by the fixed marker. Redaction returns a redacted
/// copy and never touches execution state.
/// </summary>
public sealed class ReleasedCredentials
{
    public const string MarkerMember = "redacted";
    public const string MarkerValue = "vault-credential";

    private static readonly JsonSerializerOptions Minimal = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private readonly object gate = new();
    private readonly HashSet<string> registered = new(StringComparer.Ordinal);
    private string[] needles = [];

    /// <summary>The kernel process's registry; every release and every observation uses it.</summary>
    public static ReleasedCredentials Process { get; } = new();

    public static JsonObject Marker() => new() { [MarkerMember] = MarkerValue };

    public void Register(string? value)
    {
        if (string.IsNullOrEmpty(value)) return;
        lock (gate)
        {
            if (!registered.Add(value)) return;
            var forms = new HashSet<string>(needles, StringComparer.Ordinal)
            {
                value,
                Escaped(value, Minimal),
                Escaped(value, JsonSerializerOptions.Default),
                Convert.ToBase64String(Encoding.UTF8.GetBytes(value))
            };
            Volatile.Write(ref needles, forms.Where(form => form.Length > 0).ToArray());
        }
    }

    /// <summary>
    /// Registers every non-empty string at, or nested under, each declared JSON
    /// Pointer (RFC 6901) of a provider's result. A pointer the result does not
    /// hold registers nothing.
    /// </summary>
    public void RegisterAt(JsonNode? result, IEnumerable<string> pointers)
    {
        foreach (var pointer in pointers)
            foreach (var text in Strings(Resolve(result, pointer)))
                Register(text);
    }

    /// <summary>
    /// An observer that only ever sees redacted records: no record reaches it
    /// while it carries a registered credential (C3).
    /// </summary>
    public Action<JsonObject> Sink(Action<JsonObject> onObservation) =>
        value => onObservation(Redact(value));

    /// <summary>
    /// The record as it may be observed: the same instance when it carries no
    /// registered credential, otherwise a copy in which every string that
    /// carries one is the marker.
    /// </summary>
    public JsonObject Redact(JsonObject record)
    {
        var current = Volatile.Read(ref needles);
        if (current.Length == 0 || !Carries(record, current)) return record;
        return (JsonObject)Replace(record, current)!;
    }

    private static string Escaped(string value, JsonSerializerOptions options)
    {
        var quoted = JsonSerializer.Serialize(value, options);
        return quoted[1..^1];
    }

    private static bool Matches(string text, string[] current)
    {
        foreach (var needle in current)
            if (text.Contains(needle, StringComparison.Ordinal)) return true;
        return false;
    }

    private static bool Carries(JsonNode? node, string[] current) => node switch
    {
        JsonObject members => members.Any(member => Carries(member.Value, current)),
        JsonArray items => items.Any(item => Carries(item, current)),
        JsonValue value => value.GetValueKind() == JsonValueKind.String && Matches(value.GetValue<string>(), current),
        _ => false
    };

    private static JsonNode? Replace(JsonNode? node, string[] current) => node switch
    {
        JsonObject members => new JsonObject(members.Select(member =>
            KeyValuePair.Create(member.Key, Replace(member.Value, current)))),
        JsonArray items => new JsonArray(items.Select(item => Replace(item, current)).ToArray()),
        JsonValue value when value.GetValueKind() == JsonValueKind.String && Matches(value.GetValue<string>(), current)
            => Marker(),
        _ => node?.DeepClone()
    };

    private static JsonNode? Resolve(JsonNode? document, string pointer)
    {
        if (pointer.Length == 0) return document;
        if (pointer[0] != '/') return null;
        var node = document;
        foreach (var raw in pointer[1..].Split('/'))
        {
            var token = raw.Replace("~1", "/").Replace("~0", "~");
            node = node switch
            {
                JsonObject members => members.TryGetPropertyValue(token, out var member) ? member : null,
                JsonArray items => int.TryParse(token, out var index) && index >= 0 && index < items.Count ? items[index] : null,
                _ => null
            };
            if (node is null) return null;
        }
        return node;
    }

    private static IEnumerable<string> Strings(JsonNode? node)
    {
        switch (node)
        {
            case JsonObject members:
                foreach (var member in members)
                    foreach (var text in Strings(member.Value)) yield return text;
                break;
            case JsonArray items:
                foreach (var item in items)
                    foreach (var text in Strings(item)) yield return text;
                break;
            case JsonValue value when value.GetValueKind() == JsonValueKind.String:
                yield return value.GetValue<string>();
                break;
        }
    }
}
