using System.Text.Json;

namespace ScenarioKernel.Adapters.Json;

/// <summary>Reads physical JSON contract documents while preserving their authority data.</summary>
public sealed class JsonContractDocumentReader
{
    public JsonDocument Read(string json)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(json);
        return JsonDocument.Parse(json);
    }

    public async ValueTask<JsonDocument> ReadAsync(
        Stream stream,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(stream);
        return await JsonDocument.ParseAsync(stream, cancellationToken: cancellationToken);
    }
}
