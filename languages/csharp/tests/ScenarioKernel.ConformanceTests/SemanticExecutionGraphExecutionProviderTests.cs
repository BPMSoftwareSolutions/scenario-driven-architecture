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

    [Fact]
    public async Task Execute_entry_backfills_a_missing_overlay_digest()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "for-each-parity.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var plan = (JsonObject)fixture["plan"]!.DeepClone();
        plan["realizationOverlay"]!.AsObject().Remove("canonicalGraphDigest");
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
        var input = new JsonObject { ["plan"] = plan, ["input"] = fixture["input"]!.DeepClone() };

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            new JsonObject(), input, providers, rootExecutionId: fixture["rootExecutionId"]!.GetValue<string>());

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.Equal(
            "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c",
            result["observedPathDigest"]!.GetValue<string>());
    }

    [Fact]
    public async Task Pure_mechanic_provider_evaluates_scheduler_shaped_cells()
    {
        var provider = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider();
        var readContext = new GraphExecutionContext(
            "g", "cell:path", "e", "re", null,
            new JsonObject { ["op"] = "path", ["from"] = "input", ["path"] = "carrier.value" }, null, null);
        var read = await provider(new JsonObject { ["carrier"] = new JsonObject { ["value"] = 7 } }, readContext, CancellationToken.None);
        Assert.Equal(7, read.OutcomeValue!.GetValue<int>());

        var builtContext = new GraphExecutionContext(
            "g", "cell:object", "e", "re", null,
            new JsonObject
            {
                ["op"] = "object",
                ["fields"] = new JsonObject { ["doubled"] = new JsonObject { ["op"] = "path", ["from"] = "input", ["path"] = "value" } }
            },
            null, new JsonObject { ["value"] = 2 }, null, new JsonObject { ["value"] = 2 });
        var built = await provider(new JsonObject { ["value"] = 2 }, builtContext, CancellationToken.None);
        Assert.Equal("""{"doubled":2}""", built.OutcomeValue!.ToJsonString());

        var identity = await provider(new JsonObject { ["kept"] = true },
            new GraphExecutionContext("g", "cell:identity", "e", "re", null, null, null, null), CancellationToken.None);
        Assert.Equal("""{"kept":true}""", identity.OutcomeValue!.ToJsonString());
    }

    [Fact]
    public async Task Carrier_callable_entry_resolves_providers_declared_in_the_configuration()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "for-each-parity.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var configuration = new JsonObject
        {
            ["rootExecutionId"] = fixture["rootExecutionId"]!.DeepClone(),
            ["providers"] = new JsonArray
            {
                new JsonObject { ["providerProfileId"] = "provider:parity.fold:body", ["type"] = typeof(ParityGraphProviders).FullName!, ["method"] = nameof(ParityGraphProviders.FoldBody) },
                new JsonObject { ["providerProfileId"] = "provider:parity.compare", ["type"] = typeof(ParityGraphProviders).FullName!, ["method"] = nameof(ParityGraphProviders.Compare) }
            }
        };
        var input = new JsonObject
        {
            ["plan"] = fixture["plan"]!.DeepClone(),
            ["input"] = fixture["input"]!.DeepClone()
        };

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            configuration, input, new JsonObject());

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            JsonNode.Parse("""{"passed":true,"cases":["alpha","beta","gamma"]}"""),
            result["outcome"]));
        Assert.Equal(
            "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c",
            result["observedPathDigest"]!.GetValue<string>());
    }
}

public static class ParityGraphProviders
{
    public static ValueTask<GraphProviderOutcome> FoldBody(JsonNode? element, GraphExecutionContext context, CancellationToken cancellationToken) =>
        ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
        {
            ["caseId"] = element!["caseId"]!.DeepClone(),
            ["actual"] = element["actual"]!.DeepClone(),
            ["expected"] = element["expected"]!.DeepClone()
        }));

    public static ValueTask<GraphProviderOutcome> Compare(JsonNode? results, GraphExecutionContext context, CancellationToken cancellationToken) =>
        ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
        {
            ["passed"] = results!.AsArray().All(item => JsonNode.DeepEquals(item!["actual"], item["expected"])),
            ["cases"] = new JsonArray(results.AsArray().Select(item => JsonValue.Create(item!["caseId"]!.GetValue<string>())).ToArray())
        }));
}
