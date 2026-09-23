using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphShapeObservationTests
{
    private const string Digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    private static JsonObject Cell(string cellId, string altitude, string inputContract, string outcomeContract, string? parentCellId, bool terminal) => new()
    {
        ["cellId"] = cellId,
        ["semanticAddress"] = $"fixture/{cellId}",
        ["altitude"] = altitude,
        ["parentCellId"] = parentCellId,
        ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = inputContract },
        ["execution"] = new JsonObject
        {
            ["kind"] = altitude,
            ["authorityId"] = $"authority:{cellId}",
            ["authorityDigest"] = Digest,
            ["protocolRef"] = "cell-execution-protocol.v1",
            ["providerSlotId"] = $"slot:{cellId}"
        },
        ["outcome"] = new JsonObject
        {
            ["portId"] = $"{cellId}:outcome",
            ["contractId"] = outcomeContract,
            ["variants"] = new JsonArray("SUCCESS")
        },
        ["sourcePointers"] = new JsonArray("fixture.json"),
        ["sourceAuthorityDigests"] = new JsonArray(Digest),
        ["terminal"] = terminal
    };

    private static (SemanticExecutionGraphScheduler Scheduler, List<JsonObject> Observed) Build(
        IReadOnlyDictionary<string, GraphProvider> providers)
    {
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:shapes",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:scenario:root",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "shapes",
                ["authorityDigest"] = Digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(
                Cell("cell:scenario:root", "scenario", "objective-request.v1", "route.v1", null, false),
                Cell("cell:provider:model", "provider", "model-request.v1", "model-response.v1", "cell:scenario:root", false),
                Cell("cell:physical:exchange", "physical", "exchange-request.v1", "exchange-evidence.v1", "cell:provider:model", true)),
            ["edges"] = new JsonArray(
                new JsonObject
                {
                    ["edgeId"] = "edge:root-model",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:scenario:root" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:provider:model" }
                },
                new JsonObject
                {
                    ["edgeId"] = "edge:model-exchange",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:provider:model" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:physical:exchange" }
                }),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray()
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        JsonObject Binding(string cellId) => new()
        {
            ["slotId"] = $"slot:{cellId}",
            ["cellId"] = cellId,
            ["mechanicId"] = "fixture-provider",
            ["providerProfileId"] = $"provider:{cellId}",
            ["providerProfileDigest"] = Digest,
            ["implementationRef"] = "fixture-provider"
        };
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["canonicalGraph"] = graph,
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:shapes:csharp",
                ["graphId"] = "graph:shapes",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(
                    Binding("cell:scenario:root"), Binding("cell:provider:model"), Binding("cell:physical:exchange")),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var observed = new List<JsonObject>();
        var scheduler = new SemanticExecutionGraphScheduler(
            plan, providers, observationSink: entry => observed.Add(entry));
        return (scheduler, observed);
    }

    [Fact]
    public async Task Cell_observation_carries_the_admitted_input_and_outcome_shapes_for_every_altitude()
    {
        var exchangeEvidence = new JsonObject
        {
            ["contractId"] = "governed-http-exchange-evidence.v1",
            ["disposition"] = "completed",
            ["reachedStage"] = "response-complete",
            ["exchangeCount"] = 1,
            ["transportDisposition"] = "completed",
            ["redactionVerified"] = true,
            ["httpStatus"] = 200,
            ["lineageId"] = "lineage:model"
        };
        var (scheduler, observed) = Build(new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["provider:cell:scenario:root"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                new JsonObject { ["model"] = "fixture", ["content"] = "a proposal" })),
            ["provider:cell:provider:model"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(exchangeEvidence.DeepClone())),
            ["provider:cell:physical:exchange"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(exchangeEvidence.DeepClone()))
        });

        var result = await scheduler.ExecuteAsync(new JsonObject { ["objective"] = "What is Broadcom's current market price?" });

        Assert.Equal(3, result["cellTestimony"]!.AsArray().Count);
        // The bounded testimony is schema-conformant and carries no undeclared
        // shape member; the shapes travel the observation channel only.
        Assert.All(result["cellTestimony"]!.AsArray(), item => Assert.Null(item!["inputShape"]));
        Assert.All(result["cellTestimony"]!.AsArray(), item => Assert.Null(item!["outcomeShape"]));
        var byCell = observed
            .Where(entry => entry["testimonyType"]?.GetValue<string>() == "cell-execution-testimony.v1")
            .ToDictionary(entry => entry["cellId"]!.GetValue<string>(), entry => entry);

        var scenario = byCell["cell:scenario:root"];
        Assert.Equal("objective-request.v1", scenario["inputShape"]!["contractId"]!.GetValue<string>());
        Assert.Equal("What is Broadcom's current market price?", scenario["inputShape"]!["payload"]!["objective"]!.GetValue<string>());
        Assert.Equal("route.v1", scenario["outcomeShape"]!["contractId"]!.GetValue<string>());
        Assert.Equal("a proposal", scenario["outcomeShape"]!["payload"]!["content"]!.GetValue<string>());

        var provider = byCell["cell:provider:model"];
        Assert.Equal("model-request.v1", provider["inputShape"]!["contractId"]!.GetValue<string>());
        Assert.Equal("model-response.v1", provider["outcomeShape"]!["contractId"]!.GetValue<string>());
        Assert.Equal("completed", provider["outcomeShape"]!["payload"]!["disposition"]!.GetValue<string>());

        var physical = byCell["cell:physical:exchange"];
        Assert.Equal("exchange-request.v1", physical["inputShape"]!["contractId"]!.GetValue<string>());
        Assert.Equal("exchange-evidence.v1", physical["outcomeShape"]!["contractId"]!.GetValue<string>());
        Assert.Equal("completed", physical["outcomeShape"]!["payload"]!["disposition"]!.GetValue<string>());

        // The physical outcome shape carries the admitted evidence scalars and
        // never a raw request/response body; the redacted exchange shapes are
        // their own observation event at the governed port.
        Assert.Equal("response-complete", physical["outcomeShape"]!["payload"]!["reachedStage"]!.GetValue<string>());
        Assert.Equal(200, physical["outcomeShape"]!["payload"]!["httpStatus"]!.GetValue<int>());
        Assert.Equal(3, observed.Count(entry => entry["testimonyType"]?.GetValue<string>() == "cell-execution-testimony.v1"));
    }

    [Fact]
    public async Task Admitted_input_over_the_observation_bound_is_referenced_by_digest()
    {
        var (scheduler, observed) = Build(new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["provider:cell:scenario:root"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone())),
            ["provider:cell:provider:model"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone())),
            ["provider:cell:physical:exchange"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone()))
        });

        var oversized = new JsonObject { ["objective"] = new string('x', SemanticExecutionGraphScheduler.ObservedPayloadByteBound * 2) };
        await scheduler.ExecuteAsync(oversized);

        var scenario = observed.First(entry => entry["cellId"]?.GetValue<string>() == "cell:scenario:root");
        var shape = scenario["inputShape"]!.AsObject();
        Assert.Null(shape["payload"]);
        Assert.StartsWith("sha256:", shape["payloadRef"]!["digest"]!.GetValue<string>());
        Assert.True(shape["payloadRef"]!["byteLength"]!.GetValue<int>() > SemanticExecutionGraphScheduler.ObservedPayloadByteBound);
    }

    [Fact]
    public void Observed_shape_of_a_small_payload_keeps_the_payload()
    {
        var shape = SemanticExecutionGraphScheduler.ObservedShape(
            JsonValue.Create("model-response.v1"), new JsonObject { ["ok"] = true });
        Assert.Equal("model-response.v1", shape["contractId"]!.GetValue<string>());
        Assert.True(shape["payload"]!["ok"]!.GetValue<bool>());
        Assert.Null(shape["payloadRef"]);
    }

    [Fact]
    public async Task Observed_shapes_survive_the_declared_observation_filter_and_drop_undeclared_material()
    {
        var (scheduler, observed) = Build(new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["provider:cell:scenario:root"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                new JsonObject { ["route"] = "model", ["authorization"] = "Bearer secret-credential" })),
            ["provider:cell:provider:model"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                new JsonObject { ["model"] = "fixture" })),
            ["provider:cell:physical:exchange"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                new JsonObject { ["disposition"] = "completed" }))
        });
        await scheduler.ExecuteAsync(new JsonObject { ["objective"] = "object" });

        var filter = KernelObservation.CreateObservationFilter(new JsonObject
        {
            ["observationFields"] = new JsonArray("testimonyType", "cellId", "cellAltitude", "observedAt"),
            ["entryFields"] = new JsonArray("status", "text"),
            ["objectFields"] = new JsonObject
            {
                ["display"] = new JsonArray("entry"),
                ["providerEvidence"] = new JsonArray("reachedStage"),
                ["deniedMembers"] = new JsonArray("authorization", "credential", "secret"),
                ["shapes"] = new JsonObject
                {
                    ["inputShape"] = new JsonArray("contractId", "payload", "payloadRef"),
                    ["outcomeShape"] = new JsonArray("contractId", "payload", "payloadRef")
                },
                ["payloadByteBound"] = 4096
            }
        });
        var safe = observed
            .Where(entry => entry["testimonyType"]?.GetValue<string>() == "cell-execution-testimony.v1")
            .Select(filter).ToList();

        Assert.All(safe, entry => Assert.NotNull(entry["inputShape"]));
        Assert.All(safe, entry => Assert.NotNull(entry["outcomeShape"]));
        var scenario = safe.First(entry => entry["cellId"]!.GetValue<string>() == "cell:scenario:root");
        Assert.Equal("model", scenario["outcomeShape"]!["payload"]!["route"]!.GetValue<string>());
        Assert.Null(scenario["outcomeShape"]!["payload"]!["authorization"]);
        var serialized = new JsonArray(safe.Select(entry => (JsonNode)entry.DeepClone()).ToArray()).ToJsonString();
        Assert.DoesNotContain("secret-credential", serialized, StringComparison.OrdinalIgnoreCase);
    }
}
