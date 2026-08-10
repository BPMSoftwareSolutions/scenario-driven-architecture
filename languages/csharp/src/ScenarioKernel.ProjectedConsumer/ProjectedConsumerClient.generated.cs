// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
#nullable enable
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.ProjectedConsumer;

public sealed class ProjectedConsumerClient
{
    private readonly string _bindingPath;

    public ProjectedConsumerClient(string bindingPath)
    {
        _bindingPath = bindingPath;
    }

    public static ProjectedConsumerClient CreateDefault() =>
        new(Path.Combine(AppContext.BaseDirectory, "authority", "application-binding.csharp.json"));

    public async Task<ConsumerExecutionResult> ExecuteAsync(JsonNode input, CancellationToken cancellationToken = default)
    {
        var result = await global::ScenarioKernel.Adapters.Consumer.AdmittedConsumerPlatform.ExecuteAsync(_bindingPath, input, cancellationToken);
        return ConsumerExecutionResult.FromPlatform(result);
    }

    public ValueTask<JsonNode?> QueryAsync(
        JsonNode profile,
        string queryId,
        JsonObject? parameters = null,
        CancellationToken cancellationToken = default) =>
        global::ScenarioKernel.Adapters.Consumer.AdmittedConsumerPlatform.QueryAsync(_bindingPath, profile, queryId, parameters, cancellationToken);
}
