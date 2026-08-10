using System.Collections.ObjectModel;
using System.Text.Json.Nodes;

namespace ScenarioKernel.ProjectedConsumer;

public sealed record ConsumerObservation(string Key, JsonNode? Value);

public sealed record ConsumerExecutionResult(
    string Disposition,
    JsonNode? Outcome,
    IReadOnlyList<JsonObject> Executions,
    IReadOnlyList<ConsumerObservation> Observations)
{
    public static ConsumerExecutionResult FromPlatform(global::ScenarioKernel.Adapters.Consumer.AdmittedConsumerPlatform.ConsumerExecutionResult result)
    {
        var executions = result.Executions.Select(node => node?.AsObject() ?? new JsonObject()).ToArray();
        var observations = result.Observations
            .Select(node => node as JsonObject)
            .Where(node => node is not null)
            .Select(node => new ConsumerObservation(
                node!["ExecutionId"]?.GetValue<string>() ?? string.Empty,
                node["Value"]?.DeepClone()))
            .ToArray();
        return new ConsumerExecutionResult(result.Disposition, result.Outcome?.DeepClone(), executions, observations);
    }
}
