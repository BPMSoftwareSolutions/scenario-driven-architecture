using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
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
/// nested work and the capture step already mint. The root boot's admission
/// capture emits the process-ingress admission
/// (execution-ingress-capture.v1) just before the graph-capture observation,
/// with the correlation capture (execution-correlation-capture.v1) beside it
/// only where a trusted context verified; a nested child emits neither.
/// The boot's declared outcome resolution emits the return fact
/// (execution-outcome-returned.v1) once for every instance - root and nested
/// child, each under its own root - carrying only the members the instance
/// genuinely holds; an invocation that never resolved its outcome, the
/// compile-only stop and process exit emit none.
/// Under the SIDEFX_OBSERVE emission path the envelope members reach the
/// emitted JSON when the declared telemetry authority admits them. runId,
/// recordedAt and eventId are the admitting host's stamps and never appear on
/// a producer-stamped fact; admissionRef and authorityRevision are absent
/// because the runtime holds neither.
/// </summary>
public sealed class ExecutionFactEnvelopeConformanceTests
{
    private const string Digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    private const string IngressRecordType = "execution-ingress-capture.v1";
    private const string CorrelationRecordType = "execution-correlation-capture.v1";
    private const string ReturnRecordType = "execution-outcome-returned.v1";
    private const string ChannelKey = "conformance-envelope-channel-key-0001";
    private const string KeyId = "conformance-envelope-channel";
    private const string ContextSession = "session:envelope-capture";
    private static readonly DateTimeOffset ContextNow = DateTimeOffset.Parse("2026-10-14T00:30:00.000Z");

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
    public void Root_admission_capture_emits_the_ingress_fact_with_the_exact_members()
    {
        var observed = new List<JsonObject>();
        Assert.True(InvocationBoot.TryEmitRootAdmissionFacts(Plan(), observed.Add));

        var ingress = Assert.Single(observed);
        Assert.Equal(
            [
                "observationType", "rootExecutionId", "surface", "receiptRef", "authenticatedClientRef",
                "classification", "classificationBasis", "callerSuppliedLabel", "kind", "occurredAt"
            ],
            ingress.Select(member => member.Key));
        Assert.Equal(IngressRecordType, ingress["observationType"]!.GetValue<string>());
        Assert.Equal("execution:graph:envelope", ingress["rootExecutionId"]!.GetValue<string>());
        Assert.Equal("cli:process-delivery", ingress["surface"]!.GetValue<string>());
        // The nulls are emitted explicitly: the capture evidence that no
        // authenticated client, receipt or caller-supplied label exist at the
        // direct process-delivery surface.
        Assert.True(ingress.ContainsKey("receiptRef"));
        Assert.Null(ingress["receiptRef"]);
        Assert.True(ingress.ContainsKey("authenticatedClientRef"));
        Assert.Null(ingress["authenticatedClientRef"]);
        Assert.Equal("UNKNOWN", ingress["classification"]!.GetValue<string>());
        Assert.Equal(
            "direct process delivery: no authenticated client and no caller-supplied label are captured at this surface",
            ingress["classificationBasis"]!.GetValue<string>());
        Assert.True(ingress.ContainsKey("callerSuppliedLabel"));
        Assert.Null(ingress["callerSuppliedLabel"]);
        Assert.Equal(KindFor(IngressRecordType), ingress["kind"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(ingress["occurredAt"]!.GetValue<string>()));
    }

    [Fact]
    public void Nested_child_roots_emit_no_process_ingress_or_correlation_fact()
    {
        var observed = new List<JsonObject>();
        // Even with a verified context in hand, the child seam captures no
        // process-ingress evidence: the child's admission is
        // nested-capability-invocation.v1, emitted at the invoking cell.
        Assert.False(InvocationBoot.TryEmitRootAdmissionFacts(
            Plan(), observed.Add, "nested:execution:graph:parent:cell:invoke:1", VerifiedContextDecision()));
        Assert.Empty(observed);
        Assert.False(InvocationBoot.TryEmitRootAdmissionFacts(
            new JsonObject { ["input"] = "uncompiled" }, observed.Add));
        Assert.Empty(observed);
    }

    [Fact]
    public void A_verified_trusted_context_emits_the_correlation_capture_beside_the_ingress_admission()
    {
        var observed = new List<JsonObject>();
        Assert.True(InvocationBoot.TryEmitRootAdmissionFacts(
            Plan(), observed.Add, trustedDecision: VerifiedContextDecision()));

        Assert.Equal(2, observed.Count);
        Assert.Equal(IngressRecordType, observed[0]["observationType"]!.GetValue<string>());
        var correlation = observed[1];
        Assert.Equal(
            ["observationType", "rootExecutionId", "correlationRef", "kind", "occurredAt"],
            correlation.Select(member => member.Key));
        Assert.Equal(CorrelationRecordType, correlation["observationType"]!.GetValue<string>());
        Assert.Equal("execution:graph:envelope", correlation["rootExecutionId"]!.GetValue<string>());
        Assert.Equal(ContextSession, correlation["correlationRef"]!.GetValue<string>());
        Assert.Equal(KindFor(CorrelationRecordType), correlation["kind"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(correlation["occurredAt"]!.GetValue<string>()));
        // Grouping only: the correlation fact carries no parent facts and no
        // causal edge members.
        Assert.Null(correlation["parentRootExecutionId"]);
        Assert.Null(correlation["invokingCellId"]);
        Assert.Null(correlation["invokingCellExecutionId"]);
    }

    [Fact]
    public void No_correlation_fact_is_emitted_without_a_verified_context()
    {
        var observed = new List<JsonObject>();
        var refused = TrustedInvocationAuthority.VerifyTrustedInvocation(null, new JsonObject(), null, null);
        Assert.Equal(TrustedInvocationAuthority.Deny, refused["disposition"]!.GetValue<string>());

        Assert.True(InvocationBoot.TryEmitRootAdmissionFacts(Plan(), observed.Add, trustedDecision: refused));
        var ingress = Assert.Single(observed);
        Assert.Equal(IngressRecordType, ingress["observationType"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_root_boot_emits_the_ingress_admission_once_before_the_graph_capture()
    {
        var observed = new List<JsonObject>();
        await RunCompileBootAsync(observed);

        var ingress = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == IngressRecordType);
        var capture = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == "execution-graph-captured.v1");
        Assert.True(
            observed.IndexOf(ingress) < observed.IndexOf(capture),
            "the root admission capture is emitted before the graph-capture observation.");
        Assert.Equal(
            "execution:" + capture["graphId"]!.GetValue<string>(),
            ingress["rootExecutionId"]!.GetValue<string>());
        Assert.Equal(KindFor(IngressRecordType), ingress["kind"]!.GetValue<string>());
        Assert.Equal("cli:process-delivery", ingress["surface"]!.GetValue<string>());
        Assert.Equal("UNKNOWN", ingress["classification"]!.GetValue<string>());
        // No trusted context rode the invocation: no correlation fact exists.
        Assert.DoesNotContain(observed, entry =>
            entry["observationType"]?.GetValue<string>() == CorrelationRecordType);
    }

    [Fact]
    public async Task A_nested_child_boot_emits_no_ingress_or_correlation_fact()
    {
        var observed = new List<JsonObject>();
        const string childRoot = "nested:execution:graph:parent:cell:invoke:1";
        await RunCompileBootAsync(observed, rootExecutionId: childRoot);

        var capture = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == "execution-graph-captured.v1");
        Assert.Equal(childRoot, capture["rootExecutionId"]!.GetValue<string>());
        Assert.DoesNotContain(observed, entry =>
            entry["observationType"]?.GetValue<string>() == IngressRecordType);
        Assert.DoesNotContain(observed, entry =>
            entry["observationType"]?.GetValue<string>() == CorrelationRecordType);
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

    // The declared invocation path: the subject's graph source compiles through
    // the real compilation port, and the declared assemble port (the declared
    // authority-transformation mechanic) resolves the scheduler-shaped outcome
    // record the boot returns. The fixture's compiled graph is never executed;
    // the declared read stubs and the real compile and expression mechanics
    // drive the carrier exactly as the estate does, so the boot's real outcome
    // resolution emits the return fact.
    [Fact]
    public async Task A_root_run_emits_exactly_one_return_fact_with_its_exact_members()
    {
        var observed = new List<JsonObject>();
        var result = await RunFullBootAsync(AssembleLiteral(DeclaredOutcome()), observed);

        Assert.Equal("terminated", result["disposition"]!.GetValue<string>());
        var fact = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == ReturnRecordType);
        Assert.Equal(
            ["observationType", "rootExecutionId", "outcomeContractId", "disposition",
                "outcomeVariant", "kind", "occurredAt"],
            fact.Select(member => member.Key));
        Assert.Equal(KindFor(ReturnRecordType), fact["kind"]!.GetValue<string>());
        Assert.Equal("return", fact["kind"]!.GetValue<string>());
        var capture = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == "execution-graph-captured.v1");
        Assert.Equal(
            "execution:" + capture["graphId"]!.GetValue<string>(),
            fact["rootExecutionId"]!.GetValue<string>());
        Assert.Equal("hello-world-greeting.v1", fact["outcomeContractId"]!.GetValue<string>());
        Assert.Equal("completed", fact["disposition"]!.GetValue<string>());
        Assert.Equal("TERMINAL", fact["outcomeVariant"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(fact["occurredAt"]!.GetValue<string>()));
        Assert.Null(fact["runId"]);
        Assert.Null(fact["recordedAt"]);
        Assert.Null(fact["eventId"]);
    }

    [Fact]
    public async Task A_nested_child_run_emits_its_own_return_fact_under_its_nested_root()
    {
        const string childRoot = "nested:execution:graph:host-locator-invariance:cell:invoke:1";
        var observed = new List<JsonObject>();
        await RunFullBootAsync(AssembleLiteral(DeclaredOutcome()), observed, rootExecutionId: childRoot);

        var fact = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == ReturnRecordType);
        Assert.Equal(KindFor(ReturnRecordType), fact["kind"]!.GetValue<string>());
        Assert.Equal(childRoot, fact["rootExecutionId"]!.GetValue<string>());
        Assert.NotEqual(
            "execution:graph:host-locator-invariance", fact["rootExecutionId"]!.GetValue<string>());
        Assert.Equal("hello-world-greeting.v1", fact["outcomeContractId"]!.GetValue<string>());
    }

    [Fact]
    public async Task Return_fact_members_the_outcome_does_not_hold_are_omitted_never_synthesized()
    {
        var observed = new List<JsonObject>();
        await RunFullBootAsync(AssembleLiteral(new JsonObject()), observed);

        var fact = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == ReturnRecordType);
        Assert.Equal(
            ["observationType", "rootExecutionId", "kind", "occurredAt"],
            fact.Select(member => member.Key));
    }

    [Fact]
    public void A_return_fact_refuses_a_root_the_runtime_does_not_hold()
    {
        Assert.Null(ExecutionFactEnvelope.OutcomeReturnedFact(DeclaredOutcome(), null));
        Assert.Null(ExecutionFactEnvelope.OutcomeReturnedFact(DeclaredOutcome(), ""));
    }

    [Fact]
    public async Task A_failure_path_emits_no_return_fact()
    {
        var observed = new List<JsonObject>();
        var error = await Assert.ThrowsAsync<SemanticTransformationRefusalException>(() =>
            RunFullBootAsync(
                new JsonObject { ["op"] = "refuse", ["code"] = "DECLARED_GRAPH_EXECUTION_FAILED" },
                observed));

        Assert.Equal("DECLARED_GRAPH_EXECUTION_FAILED", error.Message);
        Assert.DoesNotContain(observed, entry =>
            entry["observationType"]?.GetValue<string>() == ReturnRecordType);
        var failure = Assert.Single(observed, entry =>
            entry["observationType"]?.GetValue<string>() == "execution-failure-testimony.v1");
        Assert.Equal("DECLARED_GRAPH_EXECUTION_FAILED", failure["failureCode"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_compile_only_stop_emits_no_return_fact()
    {
        var observed = new List<JsonObject>();
        await RunCompileBootAsync(observed);

        Assert.DoesNotContain(observed, entry =>
            entry["observationType"]?.GetValue<string>() == ReturnRecordType);
    }

    [Fact]
    public async Task Under_SIDEFX_OBSERVE_the_return_fact_rides_the_declared_allowlist_flat()
    {
        var observed = new List<JsonObject>();
        await RunFullBootAsync(AssembleLiteral(DeclaredOutcome()), observed);

        var filter = KernelObservation.CreateObservationFilter(TelemetryAuthority());
        var text = string.Join("\n", observed.Select(entry =>
            "SFX_OBSERVATION " + filter(entry).ToJsonString(new JsonSerializerOptions { WriteIndented = false })));
        Assert.Contains("\"kind\":\"return\"", text);
        Assert.Contains("\"rootExecutionId\":\"execution:graph:host-locator-invariance\"", text);
        Assert.Contains("\"outcomeContractId\":\"hello-world-greeting.v1\"", text);
        Assert.Contains("\"disposition\":\"completed\"", text);
        Assert.Contains("\"outcomeVariant\":\"TERMINAL\"", text);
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
    // for the payload to travel; the installed estate allowlist also admits the
    // return fact's held members); the filter itself is the SIDEFX_OBSERVE seam.
    private static JsonObject TelemetryAuthority() => new()
    {
        ["authorityType"] = "observation-telemetry-authority.v1",
        ["observationFields"] = new JsonArray(
            "observationType", "testimonyType", "observedAt", "rootExecutionId", "kind", "occurredAt",
            "outcomeContractId", "disposition", "outcomeVariant"),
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

    // The declared compile-only boot seam (DeclaredCompileHarness): a real root
    // boot through InvocationBoot with the fixture's declared reads and the real
    // compilation provider. The observations under test are the admission
    // capture and the graph capture; the delivery-phase records also ride the
    // channel and are filtered by observationType.
    private static async Task RunCompileBootAsync(List<JsonObject> observed, string? rootExecutionId = null)
    {
        var sources = CompileFixture.Value["sources"]!.AsObject();
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            sources, DeclaredCompileHarness.RunDeclaredGraphSource());
        await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "compile",
                ["subject"] = DeclaredCompileHarness.CapabilityId(sources)
            },
            new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            new ReadSessionEvidence(),
            dataAccess,
            RepositoryPaths.RepositoryRoot,
            new JsonObject(),
            onObservation: observed.Add,
            stopWhenStateMember: "canonicalGraph",
            rootExecutionId: rootExecutionId);
    }

    private static readonly Lazy<JsonObject> CompileFixture = new(() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
            "graph-compilation-capability-shaped.sources.json")))!.AsObject());

    // The declared full invocation seam: the subject's graph source compiles
    // through the real compilation port, and the declared assemble port (the
    // declared authority-transformation mechanic) resolves the scheduler-shaped
    // record the boot returns. The fixture's compiled graph is never executed;
    // the real compile and expression mechanics and the declared read stubs
    // drive the carrier's own outcome resolution.
    private static JsonObject FullRunDeclaredGraphSource(JsonNode assembleExpression) => new()
    {
        ["capabilityId"] = "run-declared-graph",
        ["rootScenarioId"] = "run-declared-graph",
        ["executionAuthorities"] = new JsonArray(new JsonObject
        {
            ["owningScenarioId"] = "run-declared-graph",
            ["operations"] = new JsonArray(
                new JsonObject { ["kind"] = "invoke-port", ["portId"] = "compile" },
                new JsonObject { ["kind"] = "invoke-port", ["portId"] = "assemble" })
        }),
        ["interfaceAuthority"] = new JsonObject
        {
            ["portBindings"] = new JsonArray(
                new JsonObject
                {
                    ["portId"] = "compile",
                    ["platformCapabilityId"] = "sda-semantic-execution-graph-compilation-port.v1",
                    ["configuration"] = new JsonObject()
                },
                new JsonObject
                {
                    ["portId"] = "assemble",
                    ["platformCapabilityId"] = "sda-authority-transformation-port.v1",
                    ["configuration"] = new JsonObject { ["expression"] = assembleExpression.DeepClone() }
                })
        }
    };

    private static JsonObject AssembleLiteral(JsonNode value) => new()
    {
        ["op"] = "literal",
        ["value"] = value.DeepClone()
    };

    // The declared outcome record: the graph scheduler's record shape, its
    // terminal outcome carrying its own declared contract identity.
    private static JsonObject DeclaredOutcome() => new()
    {
        ["disposition"] = "completed",
        ["outcome"] = new JsonObject
        {
            ["contractId"] = "hello-world-greeting.v1",
            ["payload"] = new JsonObject { ["message"] = "Hello, World!" }
        },
        ["outcomeVariant"] = "TERMINAL",
        ["cellTestimony"] = new JsonArray(),
        ["edgeTestimony"] = new JsonArray()
    };

    private static async Task<JsonObject> RunFullBootAsync(
        JsonNode assembleExpression, List<JsonObject>? observed = null, string? rootExecutionId = null)
    {
        var sources = CompileFixture.Value["sources"]!.AsObject();
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            sources, FullRunDeclaredGraphSource(assembleExpression));
        return await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "invoke",
                ["subject"] = DeclaredCompileHarness.CapabilityId(sources)
            },
            new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            new ReadSessionEvidence(),
            dataAccess,
            RepositoryPaths.RepositoryRoot,
            new JsonObject(),
            onObservation: observed is null ? null : observed.Add,
            rootExecutionId: rootExecutionId);
    }

    // A verified trusted context through the authority's own seal/verify
    // helpers: the decision carries the validated session the correlation
    // capture emits.
    private static JsonObject VerifiedContextDecision()
    {
        var business = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "invoke",
            ["subject"] = "envelope",
            ["input"] = new JsonObject { ["question"] = "correlation" }
        };
        var claim = new JsonObject
        {
            ["contextRef"] = "context:envelope-capture",
            ["version"] = TrustedInvocationAuthority.ContextVersion,
            ["subject"] = "subject:envelope",
            ["session"] = ContextSession,
            ["issuer"] = "https://identity.example.test",
            ["audience"] = "sda-public-api",
            ["issuedAt"] = "2026-10-14T00:00:00.000Z",
            ["expiresAt"] = "2026-10-14T01:00:00.000Z",
            ["scope"] = new JsonObject
            {
                ["namespace"] = null,
                ["capabilityId"] = "envelope",
                ["scenarioId"] = null,
                ["operation"] = "invoke"
            },
            ["authority"] = new JsonObject
            {
                ["generation"] = "generation:envelope",
                ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(business)
            },
            ["budgets"] = new JsonObject { ["effects"] = 1, ["steps"] = 2, ["timeMs"] = 60000 },
            ["policy"] = new JsonObject { ["policyId"] = "policy:envelope", ["revision"] = "1" },
            ["delegation"] = null
        };
        var sealedContext = TrustedInvocationAuthority.SealTrustedInvocationContext(claim, ChannelKey, KeyId);
        var decision = TrustedInvocationAuthority.VerifyTrustedInvocation(
            sealedContext,
            TrustedInvocationAuthority.InvocationFraming("envelope", null, null, "invoke"),
            new JsonObject
            {
                ["generation"] = "generation:envelope",
                ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(business)
            },
            new JsonObject { ["channelKey"] = ChannelKey, ["keyId"] = KeyId },
            ContextNow);
        Assert.Equal(TrustedInvocationAuthority.Allow, decision["disposition"]!.GetValue<string>());
        Assert.Equal(ContextSession, decision["session"]!.GetValue<string>());
        return decision;
    }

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
