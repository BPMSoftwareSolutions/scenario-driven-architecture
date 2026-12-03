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
