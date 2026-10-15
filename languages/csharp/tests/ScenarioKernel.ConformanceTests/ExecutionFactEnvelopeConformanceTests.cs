using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The execution-fact envelope declared at
/// kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json.
/// The one shared kind mapping
/// (conformance/corpus/runtime-facts/execution-fact-kinds.v1.json) is the
/// specification for the C# producer's kind stamping; the producer stamps
/// occurredAt from the fact's own observed-at instant (or the emission instant
/// for a fact that carries none) and preserves the root execution identity the
/// nested work and the capture step already mint. Under the SIDEFX_OBSERVE
/// emission path the envelope members reach the emitted JSON when the declared
/// telemetry authority admits them. runId, recordedAt and eventId are the
/// admitting host's stamps and never appear on a producer-stamped fact;
/// admissionRef and authorityRevision are absent because the runtime holds
/// neither.
/// </summary>
public sealed class ExecutionFactEnvelopeConformanceTests
{
    private const string Digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    private static readonly Lazy<JsonObject> Kinds = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "runtime-facts",
        "execution-fact-kinds.v1.json")))!.AsObject());

    private static string KindFor(string recordType) =>
        Kinds.Value["recordTypes"]!.AsArray()
            .First(item => item!["recordType"]!.GetValue<string>() == recordType)!["kind"]!.GetValue<string>();

    [Fact]
    public void The_runtime_kind_mapping_matches_the_shared_corpus()
    {
        var vocabulary = Kinds.Value["kinds"]!.AsArray()
            .Select(item => item!.GetValue<string>()).ToHashSet(StringComparer.Ordinal);
        foreach (var entry in Kinds.Value["recordTypes"]!.AsArray())
        {
            var recordType = entry!["recordType"]!.GetValue<string>();
            var kind = entry["kind"]!.GetValue<string>();
            Assert.Contains(kind, vocabulary);
            Assert.Equal(kind, ExecutionFactEnvelope.KindOf(recordType));
        }
        // A record type the shared mapping does not name is a mapping gap: the
        // runtime emits it untouched rather than with a guessed kind.
        Assert.Null(ExecutionFactEnvelope.KindOf("delivery-phase"));
        Assert.Null(ExecutionFactEnvelope.KindOf("provider-exchange-shape.v1"));
        Assert.Null(ExecutionFactEnvelope.KindOf(null));
    }

    [Fact]
    public async Task Emitted_cell_testimony_carries_kind_occurredAt_and_the_run_root()
    {
        var observed = new List<JsonObject>();
        var scheduler = Scheduler(TestimonySink(observed));

        var result = await scheduler.ExecuteAsync(new JsonObject { ["question"] = "envelope" });

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var testimony = Assert.Single(observed);
        Assert.Equal("cell-execution-testimony.v1", testimony["testimonyType"]!.GetValue<string>());
        Assert.Equal(KindFor("cell-execution-testimony.v1"), testimony["kind"]!.GetValue<string>());
        Assert.Equal(testimony["observedAt"]!.GetValue<string>(), testimony["occurredAt"]!.GetValue<string>());
        Assert.Equal("execution:graph:envelope", testimony["rootExecutionId"]!.GetValue<string>());
    }

    [Fact]
    public async Task Nested_child_testimony_keeps_its_distinct_child_root()
    {
        var observed = new List<JsonObject>();
        var scheduler = Scheduler(TestimonySink(observed));

        await scheduler.ExecuteAsync(
            new JsonObject { ["question"] = "envelope" },
            "nested:execution:graph:parent:cell:invoke:1");

        var testimony = Assert.Single(observed);
        Assert.Equal("nested:execution:graph:parent:cell:invoke:1", testimony["rootExecutionId"]!.GetValue<string>());
        Assert.StartsWith("nested:execution:graph:parent:cell:invoke:1:", testimony["cellExecutionId"]!.GetValue<string>());
        Assert.Equal(KindFor("cell-execution-testimony.v1"), testimony["kind"]!.GetValue<string>());
    }

    [Fact]
    public void Emitted_graph_capture_carries_kind_occurredAt_and_the_root_it_executes_under()
    {
        var runRoot = new List<JsonObject>();
        Assert.True(InvocationBoot.TryEmitExecutionGraphCaptured(Plan(), runRoot.Add));
        var capture = Assert.Single(runRoot);
        Assert.Equal("execution-graph-captured.v1", capture["observationType"]!.GetValue<string>());
        Assert.Equal(KindFor("execution-graph-captured.v1"), capture["kind"]!.GetValue<string>());
        Assert.Equal("execution:graph:envelope", capture["rootExecutionId"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(capture["occurredAt"]!.GetValue<string>()));

        var nestedRoot = new List<JsonObject>();
        Assert.True(InvocationBoot.TryEmitExecutionGraphCaptured(
            Plan(), nestedRoot.Add, "nested:execution:graph:parent:cell:invoke:1"));
        var childCapture = Assert.Single(nestedRoot);
        Assert.Equal("nested:execution:graph:parent:cell:invoke:1", childCapture["rootExecutionId"]!.GetValue<string>());
        Assert.Equal(KindFor("execution-graph-captured.v1"), childCapture["kind"]!.GetValue<string>());
    }

    [Fact]
    public void Unmapped_record_types_are_emitted_untouched()
    {
        var phase = ExecutionFactEnvelope.Stamp(new JsonObject
        {
            ["observationType"] = "delivery-phase",
            ["phase"] = "readExecutionDelivery",
            ["status"] = "started",
            ["observedAt"] = "2026-10-14T12:00:00.000Z"
        });

        Assert.Null(phase["kind"]);
        Assert.Null(phase["occurredAt"]);
    }

    [Fact]
    public void Emitted_failure_testimony_carries_kind_occurredAt_and_the_run_root()
    {
        var observed = new List<JsonObject>();
        TestimonySink(observed)(GraphObservationFailures.Record(
            "cell-execution", "CELL_EXECUTION_FAILED", "boom",
            new JsonObject { ["rootExecutionId"] = "execution:graph:envelope" }));

        var failure = Assert.Single(observed);
        Assert.Equal("CELL_EXECUTION_FAILED", failure["failureCode"]!.GetValue<string>());
        Assert.Equal(KindFor("execution-failure-testimony.v1"), failure["kind"]!.GetValue<string>());
        Assert.Equal(failure["observedAt"]!.GetValue<string>(), failure["occurredAt"]!.GetValue<string>());
        Assert.Equal("execution:graph:envelope", failure["rootExecutionId"]!.GetValue<string>());
    }

    [Fact]
    public void Emitted_edge_testimony_carries_the_shared_testimony_kind()
    {
        var observed = new List<JsonObject>();
        var sink = KernelObservation.CreateTestimonySink(
            new HashSet<string>(StringComparer.Ordinal) { "scenario" },
            new Dictionary<string, string?>(StringComparer.Ordinal),
            () => true,
            observed.Add);

        sink(new JsonObject
        {
            ["testimonyType"] = "edge-execution-testimony.v1",
            ["edgeId"] = "edge:envelope",
            ["sourceCellExecutionId"] = "execution:graph:envelope:cell:scenario:envelope:1",
            ["destinationCellId"] = "cell:scenario:envelope"
        });

        var edge = Assert.Single(observed);
        Assert.Equal(KindFor("edge-execution-testimony.v1"), edge["kind"]!.GetValue<string>());
        Assert.Equal(edge["observedAt"]!.GetValue<string>(), edge["occurredAt"]!.GetValue<string>());
    }

    [Fact]
    public async Task Under_SIDEFX_OBSERVE_the_emitted_json_keeps_the_envelope_members()
    {
        var writer = new StringWriter();
        var filter = KernelObservation.CreateObservationFilter(TelemetryAuthority());
        var sink = KernelObservation.CreateTestimonySink(
            new HashSet<string>(StringComparer.Ordinal) { "scenario" },
            new Dictionary<string, string?>(StringComparer.Ordinal),
            () => false,
            observed => writer.Write("SFX_OBSERVATION "
                + filter(observed).ToJsonString(new JsonSerializerOptions { WriteIndented = false }) + "\n"));

        await Scheduler(sink).ExecuteAsync(new JsonObject { ["question"] = "envelope" });

        var line = writer.ToString();
        Assert.StartsWith("SFX_OBSERVATION ", line);
        Assert.Contains("\"kind\":\"testimony\"", line);
        Assert.Contains("\"occurredAt\":\"", line);
        Assert.Contains("\"rootExecutionId\":\"execution:graph:envelope\"", line);
        Assert.DoesNotContain("\"runId\"", line);
        Assert.DoesNotContain("\"recordedAt\"", line);
        Assert.DoesNotContain("\"eventId\"", line);
    }

    // The declared telemetry authority the estate admits the envelope members
    // through (execution-fact-kinds.v1 memberName: the allowlist admits `kind`
    // for the payload to travel); the filter itself is the SIDEFX_OBSERVE seam.
    private static JsonObject TelemetryAuthority() => new()
    {
        ["authorityType"] = "observation-telemetry-authority.v1",
        ["observationFields"] = new JsonArray(
            "observationType", "testimonyType", "observedAt", "rootExecutionId", "kind", "occurredAt"),
        ["entryFields"] = new JsonArray("status", "text"),
        ["objectFields"] = new JsonObject
        {
            ["display"] = new JsonArray("entry"),
            ["providerEvidence"] = new JsonArray("reachedStage")
        }
    };

    private static Action<JsonObject> TestimonySink(List<JsonObject> observed) =>
        KernelObservation.CreateTestimonySink(
            new HashSet<string>(StringComparer.Ordinal) { "scenario" },
            new Dictionary<string, string?>(StringComparer.Ordinal),
            () => false,
            observed.Add);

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

    private static JsonObject Plan()
    {
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:envelope",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:scenario:envelope",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "envelope",
                ["authorityDigest"] = Digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(Cell("cell:scenario:envelope", "scenario", "objective-request.v1", "outcome.v1", true)),
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(new JsonObject
            {
                ["slotId"] = "slot:cell:scenario:envelope",
                ["cellId"] = "cell:scenario:envelope",
                ["mechanicId"] = "fixture-provider",
                ["profileConstraints"] = new JsonArray("profile-bound")
            })
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        return new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["canonicalGraph"] = graph,
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:envelope:csharp",
                ["graphId"] = "graph:envelope",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(new JsonObject
                {
                    ["slotId"] = "slot:cell:scenario:envelope",
                    ["cellId"] = "cell:scenario:envelope",
                    ["mechanicId"] = "fixture-provider",
                    ["providerProfileId"] = "provider:cell:scenario:envelope",
                    ["providerProfileDigest"] = Digest,
                    ["implementationRef"] = "fixture-provider"
                }),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
    }

    private static SemanticExecutionGraphScheduler Scheduler(Action<JsonObject>? observationSink) =>
        new(
            Plan(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:scenario:envelope"] = (_, _, _) => ValueTask.FromResult(
                    new GraphProviderOutcome(new JsonObject { ["answer"] = "ok" }, "SUCCESS"))
            },
            observationSink: observationSink);
}
