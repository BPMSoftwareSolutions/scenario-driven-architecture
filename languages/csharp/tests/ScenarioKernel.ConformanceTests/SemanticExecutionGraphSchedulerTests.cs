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

    [Fact]
    public async Task Decomposed_recurrence_restores_the_enclosing_join_scope()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "decomposed-recurrence-rejoin.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var scheduler = new SemanticExecutionGraphScheduler(
            fixture["plan"]!.AsObject(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["portable:cell:scope-root"] = (input, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone())),
                ["portable:cell:scope-loop"] = (input, _, _) =>
                {
                    var count = input!["count"]!.GetValue<int>();
                    return ValueTask.FromResult(new GraphProviderOutcome(
                        new JsonObject { ["count"] = count + 1 },
                        count == 0 ? "CONTINUE" : "STOP"));
                },
                ["portable:cell:scope-done"] = (_, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                    {
                        ["findings"] = new JsonArray()
                    })),
                ["portable:cell:scope-review"] = (_, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                    {
                        ["review"] = "AGREE"
                    })),
                ["portable:cell:scope-joined"] = (input, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone()))
            });

        var result = await scheduler.ExecuteAsync(fixture["input"]);

        Assert.True(JsonNode.DeepEquals(fixture["expected"]!["outcome"], result["outcome"]));
        Assert.Equal(
            ["buffered", "admitted"],
            result["edgeTestimony"]!.AsArray()
                .Where(item => item!["edgeId"]!.GetValue<string>().StartsWith("edge:scope-join:", StringComparison.Ordinal))
                .Select(item => item!["admissionDisposition"]!.GetValue<string>()));
    }
}
