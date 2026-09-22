using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class ObservationFailureAndModelResponseTests
{
    private const string Digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    private static JsonObject Authority(int payloadByteBound = 4096) => new()
    {
        ["authorityType"] = "observation-telemetry-authority.v1",
        ["observationFields"] = new JsonArray(
            "observationType", "testimonyType", "phase", "status", "observedAt", "cellId", "cellAltitude",
            "edgeId", "cellExecutionId", "rootExecutionId", "semanticAddress", "disposition", "outcomeVariant",
            "failureCode", "failureMessage", "providerProfileId"),
        ["entryFields"] = new JsonArray("status", "text"),
        ["objectFields"] = new JsonObject
        {
            ["display"] = new JsonArray("entry"),
            ["providerEvidence"] = new JsonArray("reachedStage", "exchangeCount"),
            ["deniedMembers"] = new JsonArray("authorization", "credential", "password", "secret", "token"),
            ["shapes"] = new JsonObject
            {
                ["inputShape"] = new JsonArray("contractId", "payload", "payloadRef"),
                ["outcomeShape"] = new JsonArray("contractId", "payload", "payloadRef"),
                ["modelResponse"] = new JsonArray("contractId", "payload", "payloadRef", "providerProfileId", "lineageId", "effectLineage")
            },
            ["payloadByteBound"] = payloadByteBound
        }
    };

    private static JsonObject Cell(string cellId, string altitude, string inputContract, string outcomeContract, bool terminal) => new()
    {
        ["cellId"] = cellId,
        ["semanticAddress"] = $"fixture/{cellId}",
        ["altitude"] = altitude,
        ["parentCellId"] = null,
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
            ["variants"] = new JsonArray("SUCCESS", "FAILURE")
        },
        ["sourcePointers"] = new JsonArray("fixture.json"),
        ["sourceAuthorityDigests"] = new JsonArray(Digest),
        ["terminal"] = terminal
    };

    private static SemanticExecutionGraphScheduler FailingScheduler(List<JsonObject> observed, GraphProvider provider)
    {
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:failure",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:scenario:failure",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "failure",
                ["authorityDigest"] = Digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(Cell("cell:scenario:failure", "scenario", "objective-request.v1", "route.v1", true)),
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(new JsonObject
            {
                ["slotId"] = "slot:cell:scenario:failure",
                ["cellId"] = "cell:scenario:failure",
                ["mechanicId"] = "fixture-provider",
                ["profileConstraints"] = new JsonArray("profile-bound")
            })
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["canonicalGraph"] = graph,
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:failure:csharp",
                ["graphId"] = "graph:failure",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(new JsonObject
                {
                    ["slotId"] = "slot:cell:scenario:failure",
                    ["cellId"] = "cell:scenario:failure",
                    ["mechanicId"] = "fixture-provider",
                    ["providerProfileId"] = "provider:cell:scenario:failure",
                    ["providerProfileDigest"] = Digest,
                    ["implementationRef"] = "fixture-provider"
                }),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        return new SemanticExecutionGraphScheduler(
            plan,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:scenario:failure"] = provider
            },
            observationSink: entry => observed.Add(entry));
    }

    [Fact]
    public async Task Failed_cell_execution_publishes_failure_testimony_with_code_message_and_identity()
    {
        var observed = new List<JsonObject>();
        var scheduler = FailingScheduler(observed, (_, _, _) =>
            throw new InvalidOperationException("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING"));

        var result = await scheduler.ExecuteAsync(new JsonObject { ["objective"] = "author" });

        Assert.Equal("failed", result["disposition"]!.GetValue<string>());
        var failure = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == GraphObservationFailures.ObservationType);
        Assert.Equal("CELL_EXECUTION_FAILED", failure["failureCode"]!.GetValue<string>());
        Assert.Equal("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING", failure["failureMessage"]!.GetValue<string>());
        Assert.Equal("cell-execution", failure["phase"]!.GetValue<string>());
        Assert.Equal("failed", failure["disposition"]!.GetValue<string>());
        Assert.Equal("FAILURE", failure["outcomeVariant"]!.GetValue<string>());
        Assert.Equal("cell:scenario:failure", failure["cellId"]!.GetValue<string>());
        Assert.Equal("scenario", failure["cellAltitude"]!.GetValue<string>());
        Assert.StartsWith("execution:graph:failure", failure["cellExecutionId"]!.GetValue<string>());
        Assert.Equal("execution:graph:failure", failure["rootExecutionId"]!.GetValue<string>());
        Assert.NotNull(failure["observedAt"]);

        var safe = KernelObservation.CreateObservationFilter(Authority())(failure);
        Assert.Equal("CELL_EXECUTION_FAILED", safe["failureCode"]!.GetValue<string>());
        Assert.Equal("PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING", safe["failureMessage"]!.GetValue<string>());
        Assert.Equal("cell:scenario:failure", safe["cellId"]!.GetValue<string>());
    }

    [Fact]
    public void Engine_failure_codes_are_classified_from_the_observed_messages()
    {
        Assert.Equal("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING",
            GraphObservationFailures.CodeFrom(
                "SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: 'sda-canonical-capability-feature-resolution-port.v1'"));
        Assert.Equal("GRAPH_COMPILER_INVALID_SCENARIO_EVENT",
            GraphObservationFailures.CodeFrom("GRAPH_COMPILER_INVALID_SCENARIO_EVENT"));

        var record = GraphObservationFailures.Record(
            "executeDeclaredGraph",
            "GRAPH_COMPILER_INVALID_SCENARIO_EVENT",
            new string('x', GraphObservationFailures.FailureMessageCharacterBound + 100));
        Assert.Equal(GraphObservationFailures.ObservationType, record["observationType"]!.GetValue<string>());
        Assert.EndsWith("\u2026", record["failureMessage"]!.GetValue<string>());
        Assert.Equal(GraphObservationFailures.FailureMessageCharacterBound,
            record["failureMessage"]!.GetValue<string>().Length);
    }

    [Fact]
    public void Failure_message_is_clipped_to_the_declared_payload_bound_by_the_filter()
    {
        var safe = KernelObservation.CreateObservationFilter(Authority(payloadByteBound: 32))(new JsonObject
        {
            ["observationType"] = GraphObservationFailures.ObservationType,
            ["failureCode"] = "GRAPH_COMPILER_INVALID_SCENARIO_EVENT",
            ["failureMessage"] = new string('y', 512),
            ["cellId"] = "cell:scenario:root",
            ["credential"] = "secret-credential"
        });

        Assert.Equal("GRAPH_COMPILER_INVALID_SCENARIO_EVENT", safe["failureCode"]!.GetValue<string>());
        var message = safe["failureMessage"]!.GetValue<string>();
        Assert.True(Encoding.UTF8.GetByteCount(message) <= 32, message);
        Assert.EndsWith("\u2026", message);
        Assert.Null(safe["credential"]);
    }

    [Fact]
    public void Testimony_sink_admits_failure_testimony_at_any_selected_altitude()
    {
        var observed = new List<JsonObject>();
        var sink = KernelObservation.CreateTestimonySink(
            new HashSet<string>(StringComparer.Ordinal) { "scenario" },
            new Dictionary<string, string?>(StringComparer.Ordinal),
            () => false,
            entry => observed.Add(entry));

        sink(GraphObservationFailures.Record(
            "executeDeclaredGraph",
            "SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING",
            "SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: 'sda-canonical-capability-feature-resolution-port.v1'"));

        var failure = Assert.Single(observed);
        Assert.Equal(GraphObservationFailures.ObservationType, failure["observationType"]!.GetValue<string>());
        Assert.NotNull(failure["observedAt"]);
    }

    [Fact]
    public void Model_response_is_promoted_to_its_own_bounded_observation_event()
    {
        var payload = new JsonObject { ["exchangeKind"] = "model-provider", ["lineageId"] = "lineage:model" };
        var context = new GraphExecutionContext(
            "graph:model", "cell:provider:model", "execution:root:cell:provider:model:1", "execution:root",
            "provider:gemini", null, null, null);

        var observation = GovernedEffectPorts.ModelResponseObservation(
            payload, context, Encoding.UTF8.GetBytes("""{"content":"a proposal","authorization":"Bearer secret-credential"}"""));

        Assert.NotNull(observation);
        Assert.Equal("model-response-shape.v1", observation!["observationType"]!.GetValue<string>());
        Assert.Equal("cell:provider:model", observation["cellId"]!.GetValue<string>());
        Assert.Equal("provider:gemini", observation["providerProfileId"]!.GetValue<string>());
        var shape = observation["modelResponse"]!.AsObject();
        Assert.Equal("model-response.v1", shape["contractId"]!.GetValue<string>());
        Assert.Equal("a proposal", shape["payload"]!["content"]!.GetValue<string>());
        Assert.Equal("provider:gemini", shape["providerProfileId"]!.GetValue<string>());
        Assert.Equal("lineage:model", shape["lineageId"]!.GetValue<string>());
        Assert.Contains("execution:root", shape["effectLineage"]!.AsArray().Select(item => item!.GetValue<string>()));

        var safe = KernelObservation.CreateObservationFilter(Authority())(observation);
        var safeShape = safe["modelResponse"]!.AsObject();
        Assert.Equal("a proposal", safeShape["payload"]!["content"]!.GetValue<string>());
        Assert.Null(safeShape["payload"]!["authorization"]);
        Assert.DoesNotContain("secret-credential", safe.ToJsonString(), StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public void Over_bound_model_response_becomes_a_ref_and_non_model_exchanges_stay_exchange_events()
    {
        var context = new GraphExecutionContext(
            "graph:model", "cell:provider:model", "execution:root:cell:provider:model:1", "execution:root",
            "provider:gemini", null, null, null);
        var oversized = Encoding.UTF8.GetBytes(
            new JsonObject { ["content"] = new string('m', SemanticExecutionGraphScheduler.ObservedPayloadByteBound * 2) }.ToJsonString());

        var observation = GovernedEffectPorts.ModelResponseObservation(
            new JsonObject { ["exchangeKind"] = "model-provider" }, context, oversized);

        var shape = observation!["modelResponse"]!.AsObject();
        Assert.Null(shape["payload"]);
        Assert.True(shape["payloadRef"]!["byteLength"]!.GetValue<int>() > SemanticExecutionGraphScheduler.ObservedPayloadByteBound);
        Assert.StartsWith("sha256:", shape["payloadRef"]!["digest"]!.GetValue<string>());

        // The provider-exchange event still owns non-model exchanges; only a
        // declared model-provider exchange mints the modelResponse event.
        Assert.Null(GovernedEffectPorts.ModelResponseObservation(
            new JsonObject { ["exchangeKind"] = "live-provider-input" }, context, oversized));
    }
}
