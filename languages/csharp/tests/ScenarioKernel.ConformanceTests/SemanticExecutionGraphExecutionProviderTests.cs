using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphExecutionProviderTests
{

    [Fact]
    public async Task Platform_effect_provider_dispatches_the_declared_effect_port()
    {
        var provider = SemanticExecutionGraphEffectProvider.CreatePlatformEffectProvider(
            (mechanicId, configuration, input, host) => new JsonObject
            {
                ["observed"] = input!.DeepClone(),
                ["mechanicId"] = mechanicId
            });
        var configuration = new JsonObject
        {
            ["kind"] = "invoke-port",
            ["portId"] = "p",
            ["binding"] = new JsonObject { ["platformCapabilityId"] = "sda-governed-http-exchange-port.v1", ["configuration"] = new JsonObject() }
        };

        var outcome = await provider(new JsonObject { ["request"] = 1 }, new GraphExecutionContext("g", "cell:effect", "e", "re", null, configuration, null, null), CancellationToken.None);

        Assert.Equal("sda-governed-http-exchange-port.v1", outcome.OutcomeValue!["mechanicId"]!.GetValue<string>());
        Assert.Equal(1, outcome.OutcomeValue["observed"]!["request"]!.GetValue<int>());
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await SemanticExecutionGraphEffectProvider.CreatePlatformEffectProvider()(
            new JsonObject(), new GraphExecutionContext("g", "cell:unknown", "e", "re", null, configuration, null, null), CancellationToken.None));
    }

    [Fact]
    public async Task Declared_read_provider_executes_a_statement_declared_in_the_cell_binding()
    {
        var provider = SemanticExecutionGraphDeclaredReadProvider.CreateDeclaredReadProvider(
            (statement, _) => new DeclaredReadResult(false, new[]
            {
                (IReadOnlyList<JsonObject>)new[] { new JsonObject { ["graph_source"] = """{"answer":42}""" } }
            }));
        var configuration = new JsonObject
        {
            ["kind"] = "invoke-port",
            ["portId"] = "p",
            ["binding"] = new JsonObject
            {
                ["configuration"] = new JsonObject { ["statement"] = "SELECT graph_source", ["resultColumn"] = "graph_source" }
            }
        };

        var outcome = await provider(
            new JsonObject { ["payload"] = new JsonObject() },
            new GraphExecutionContext("g", "cell:read", "e", "re", null, configuration, null, null),
            CancellationToken.None);

        Assert.Equal(42, outcome.OutcomeValue!["answer"]!.GetValue<int>());
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await provider(
            new JsonObject(), new GraphExecutionContext("g", "cell:empty", "e", "re", null, new JsonObject(), null, null), CancellationToken.None));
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

    [Fact]
    public async Task Carrier_callable_entry_forwards_the_observation_sink()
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
        var observed = new List<JsonObject>();

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            configuration, input, new JsonObject(), observationSink: entry => observed.Add(entry));

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.All(result["cellTestimony"]!.AsArray(), item => Assert.NotNull(item!["cellAltitude"]));
        var ordered = result["cellTestimony"]!.AsArray().Concat(result["edgeTestimony"]!.AsArray())
            .OrderBy(item => item!["logicalOrder"]!.GetValue<int>()).ToList();
        Assert.NotEmpty(ordered);
        Assert.Equal(ordered.Count, observed.Count);
        for (var index = 0; index < ordered.Count; index++)
        {
            // The sink receives the observation copy of the same event: same
            // type and order; the returned testimony carries no shape member.
            Assert.Equal(
                ordered[index]!["testimonyType"]!.GetValue<string>(),
                observed[index]["testimonyType"]!.GetValue<string>());
            Assert.Equal(
                ordered[index]!["logicalOrder"]!.GetValue<int>(),
                observed[index]["logicalOrder"]!.GetValue<int>());
            Assert.NotNull(observed[index]["startedAt"]);
            Assert.NotNull(observed[index]["completedAt"]);
            Assert.NotNull(observed[index]["durationMilliseconds"]);
        }
    }

    [Fact]
    public async Task Carrier_entry_streams_redacted_provider_evidence_from_effect_cells()
    {
        var authorityDigest = "sha256:" + new string('d', 64);
        var effectCell = new JsonObject
        {
            ["cellId"] = "cell:exchange",
            ["semanticAddress"] = "fixture/cell:exchange",
            ["altitude"] = "provider",
            ["parentCellId"] = null,
            ["input"] = new JsonObject { ["portId"] = "cell:exchange:input", ["contractId"] = "exchange-input.v1" },
            ["execution"] = new JsonObject
            {
                ["kind"] = "invoke-port",
                ["authorityId"] = "authority:cell:exchange",
                ["authorityDigest"] = authorityDigest,
                ["protocolRef"] = "cell-execution-protocol.v1",
                ["providerSlotId"] = "slot:cell:exchange",
                ["configuration"] = new JsonObject
                {
                    ["kind"] = "invoke-port",
                    ["portId"] = "exchange",
                    ["binding"] = new JsonObject
                    {
                        ["platformCapabilityId"] = GovernedEffectPorts.GovernedHttpExchangePort,
                        ["configuration"] = new JsonObject()
                    }
                }
            },
            ["outcome"] = new JsonObject
            {
                ["portId"] = "cell:exchange:outcome",
                ["contractId"] = "exchange-evidence.v1",
                ["variants"] = new JsonArray("SUCCESS")
            },
            ["sourcePointers"] = new JsonArray("fixture.json#/cell:exchange"),
            ["sourceAuthorityDigests"] = new JsonArray(authorityDigest),
            ["terminal"] = true
        };
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:governed-exchange",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:exchange",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "governed-exchange",
                ["authorityDigest"] = authorityDigest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(effectCell),
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(new JsonObject
            {
                ["slotId"] = "slot:cell:exchange",
                ["cellId"] = "cell:exchange",
                ["mechanicId"] = GovernedEffectPorts.GovernedHttpExchangePort,
                ["profileConstraints"] = new JsonArray("profile-bound")
            })
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["target"] = "csharp",
            ["canonicalGraph"] = graph,
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:governed-exchange:csharp",
                ["graphId"] = "graph:governed-exchange",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(new JsonObject
                {
                    ["slotId"] = "slot:cell:exchange",
                    ["cellId"] = "cell:exchange",
                    ["mechanicId"] = GovernedEffectPorts.GovernedHttpExchangePort,
                    ["providerProfileId"] = "effect:exchange",
                    ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                    ["implementationRef"] = "conformance-effect-provider"
                }),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var effectProvider = SemanticExecutionGraphEffectProvider.CreatePlatformEffectProvider(
            (_, _, _, _, _, _) => ValueTask.FromResult<JsonNode?>(new JsonObject
            {
                ["reachedStage"] = "response-complete",
                ["exchangeCount"] = 1,
                ["transportDisposition"] = "completed",
                ["redactionVerified"] = true,
                ["httpStatus"] = 429,
                ["allowedResponseHeaders"] = new JsonObject { ["set-cookie"] = "secret-credential" },
                ["responseBodyBytes"] = "c2VjcmV0LWNyZWRlbnRpYWw="
            }));
        var observed = new List<JsonObject>();

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            new JsonObject(),
            new JsonObject { ["plan"] = plan, ["input"] = new JsonObject { ["request"] = 1 } },
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal) { ["effect:exchange"] = effectProvider },
            rootExecutionId: "governed-exchange.execution",
            observationSink: entry => observed.Add(entry));

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.Single(observed);
        Assert.Equal("provider", observed[0]["cellAltitude"]!.GetValue<string>());
        var evidence = observed[0]["providerEvidence"]!.AsObject();
        Assert.Equal(5, evidence.Count);
        Assert.Equal("response-complete", evidence["reachedStage"]!.GetValue<string>());
        Assert.Equal(1, evidence["exchangeCount"]!.GetValue<int>());
        Assert.Equal("completed", evidence["transportDisposition"]!.GetValue<string>());
        Assert.True(evidence["redactionVerified"]!.GetValue<bool>());
        Assert.Equal(429, evidence["httpStatus"]!.GetValue<int>());
        Assert.DoesNotContain("secret-credential", observed[0].ToJsonString(), StringComparison.OrdinalIgnoreCase);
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
