using System.Text.Json;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Adapters.Json;

/// <summary>Writes canonical Scenario data without adding scenario meaning.</summary>
public sealed class JsonScenarioDocumentWriter
{
    private readonly JsonSerializerOptions _options;

    public JsonScenarioDocumentWriter(JsonSerializerOptions? options = null)
    {
        _options = options ?? new JsonSerializerOptions(JsonSerializerDefaults.Web);
    }

    public string Write(Scenario scenario)
    {
        ArgumentNullException.ThrowIfNull(scenario);
        return JsonSerializer.Serialize(scenario, _options);
    }
}
