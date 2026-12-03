using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

public static class ProfileBoundProvider
{
    public static ValueTask<GraphProviderOutcome> Invoke(
        JsonNode? input, GraphExecutionContext context, CancellationToken cancellationToken) =>
        ValueTask.FromResult(input is JsonArray results
            ? new GraphProviderOutcome(new JsonObject
            {
                ["passed"] = results.All(item => JsonNode.DeepEquals(item!["actual"], item["expected"])),
                ["cases"] = new JsonArray(results.Select(item => JsonValue.Create(item!["caseId"]!.GetValue<string>())).ToArray())
            })
            : new GraphProviderOutcome(new JsonObject
            {
                ["caseId"] = input!["caseId"]!.DeepClone(),
                ["actual"] = input["actual"]!.DeepClone(),
                ["expected"] = input["expected"]!.DeepClone()
            }));
}
