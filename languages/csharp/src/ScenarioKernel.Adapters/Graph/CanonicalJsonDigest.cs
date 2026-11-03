using System.Buffers;
using System.Security.Cryptography;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The SHA-256 of a value's canonical JSON: object members in ordinal key
/// order, arrays in their order, no whitespace, relaxed escaping. The canonical
/// bytes are written straight to the hash buffer, never built as a second tree;
/// they are the bytes Node's canonical-json and Python's canonical serializer
/// hash for the same value.
/// </summary>
internal static class CanonicalJsonDigest
{
    private static readonly JsonSerializerOptions Serializer = new() { WriteIndented = false, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };
    private static readonly JsonWriterOptions Writer = new() { Indented = false, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static string Sha256(JsonNode? value)
    {
        var buffer = new ArrayBufferWriter<byte>();
        using (var writer = new Utf8JsonWriter(buffer, Writer)) Write(writer, value);
        return $"sha256:{Convert.ToHexString(SHA256.HashData(buffer.WrittenSpan)).ToLowerInvariant()}";
    }

    private static void Write(Utf8JsonWriter writer, JsonNode? value)
    {
        switch (value)
        {
            case null:
                writer.WriteNullValue();
                break;
            case JsonArray array:
                writer.WriteStartArray();
                foreach (var item in array) Write(writer, item);
                writer.WriteEndArray();
                break;
            case JsonObject source:
                writer.WriteStartObject();
                foreach (var item in source.OrderBy(item => item.Key, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(item.Key);
                    Write(writer, item.Value);
                }
                writer.WriteEndObject();
                break;
            default:
                value.WriteTo(writer, Serializer);
                break;
        }
    }
}
