using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphExecutionProviderTests
{
    [Fact]
    public async Task Carrier_callable_entry_executes_the_declared_graph()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "for-each-parity.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["provider:parity.fold:body"] = (element, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
            {
                ["caseId"] = element!["caseId"]!.DeepClone(),
                ["actual"] = element["actual"]!.DeepClone(),
                ["expected"] = element["expected"]!.DeepClone()
            })),
            ["provider:parity.compare"] = (results, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
            {
                ["passed"] = results!.AsArray().All(item => JsonNode.DeepEquals(item!["actual"], item["expected"])),
                ["cases"] = new JsonArray(results.AsArray().Select(item => JsonValue.Create(item!["caseId"]!.GetValue<string>())).ToArray())
            }))
        };
        var input = new JsonObject
        {
            ["plan"] = fixture["plan"]!.DeepClone(),
            ["input"] = fixture["input"]!.DeepClone()
        };

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            new JsonObject(), input, providers, rootExecutionId: fixture["rootExecutionId"]!.GetValue<string>());

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"passed":true,"cases":["alpha","beta","gamma"]}"""),
            result["outcome"]));
        Assert.Equal(
            "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c",
            result["observedPathDigest"]!.GetValue<string>());
    }
}
