using System.Text.Json;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Adapters.Json;

/// <summary>Materializes canonical Scenario data from its JSON representation.</summary>
public sealed class JsonScenarioDocumentReader
{
    private readonly JsonSerializerOptions _options;

    public JsonScenarioDocumentReader(JsonSerializerOptions? options = null)
    {
        _options = options ?? new JsonSerializerOptions(JsonSerializerDefaults.Web)
        {
            PropertyNameCaseInsensitive = true
        };
    }

    public Scenario Read(string json)
    {
        ArgumentException.ThrowIfNullOrWhiteSpace(json);
        return JsonSerializer.Deserialize<Scenario>(json, _options)
            ?? throw new JsonException("The document did not contain a Scenario value.");
    }
}
