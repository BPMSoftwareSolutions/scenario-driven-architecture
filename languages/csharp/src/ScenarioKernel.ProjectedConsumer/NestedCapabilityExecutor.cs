using System.Text.Json.Nodes;

namespace ScenarioKernel.ProjectedConsumer;

public sealed class NestedCapabilityExecutor
{
    private readonly ProjectedConsumerClient _client;

    public NestedCapabilityExecutor(ProjectedConsumerClient client)
    {
        _client = client;
    }

    public Task<ConsumerExecutionResult> ExecuteAsync(JsonNode input, CancellationToken cancellationToken = default) =>
        _client.ExecuteAsync(input, cancellationToken);

    public ValueTask<JsonNode?> QueryAsync(JsonNode profile, string queryId, JsonObject? parameters = null, CancellationToken cancellationToken = default) =>
        _client.QueryAsync(profile, queryId, parameters, cancellationToken);
}
