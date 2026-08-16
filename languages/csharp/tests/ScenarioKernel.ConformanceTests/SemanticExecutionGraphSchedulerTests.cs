using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphSchedulerTests
{
    [Fact]
    public async Task Plan_v3_executes_the_shared_canonical_path()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "cross-target-selection.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var scheduler = new SemanticExecutionGraphScheduler(
            fixture["plan"]!.AsObject(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["portable:cell:choose"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    input?.DeepClone(),
                    input!["route"]!.GetValue<string>())),
                ["portable:cell:left"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                {
                    ["selected"] = "LEFT",
                    ["requestId"] = input!["requestId"]!.GetValue<string>()
                })),
                ["portable:cell:right"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                {
                    ["selected"] = "RIGHT",
                    ["requestId"] = input!["requestId"]!.GetValue<string>()
                }))
            });

        var result = await scheduler.ExecuteAsync(
            fixture["input"],
            fixture["rootExecutionId"]!.GetValue<string>());

        Assert.True(JsonNode.DeepEquals(fixture["expected"]!["outcome"], result["outcome"]));
        Assert.Equal(
            fixture["expected"]!["observedPathDigest"]!.GetValue<string>(),
            result["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(
            fixture["expected"]!["selectedCellIds"]!.AsArray().Select(item => item!.GetValue<string>()),
            result["cellTestimony"]!.AsArray().Select(item => item!["cellId"]!.GetValue<string>()));
        Assert.Equal(
            fixture["expected"]!["selectedEdgeIds"]!.AsArray().Select(item => item!.GetValue<string>()),
            result["edgeTestimony"]!.AsArray().Select(item => item!["edgeId"]!.GetValue<string>()));
    }
}
