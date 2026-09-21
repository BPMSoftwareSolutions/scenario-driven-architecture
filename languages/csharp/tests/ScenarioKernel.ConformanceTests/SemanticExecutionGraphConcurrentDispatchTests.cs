using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Native bounded concurrent dispatch for graph-v2: declared broadcast legs
/// start before any leg settles, every start and branch scope is admitted by
/// the shared plan-dispatch entry, failed branches settle their join slot
/// without cancelling siblings, and deadline expiry stops new starts while
/// draining what already started.
/// </summary>
public sealed class SemanticExecutionGraphConcurrentDispatchTests
{
    private const string FixtureDigest = "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
    private static readonly TimeSpan WaitTimeout = TimeSpan.FromSeconds(10);

    [Fact]
    public async Task ConcurrentBroadcastStartsBothBranchesBeforeEitherCompletes()
    {
        var harness = new DispatchHarness(["a", "p"]);
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "p"], mode: "concurrent", capacity: 2, effectPermits: 2),
            harness.Providers());
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 2, "both branches to start");
        Assert.False(execute.IsCompleted);
        Assert.Equal(["a", "p"], harness.StartsSnapshot());

        harness.Released["a"].TrySetResult(true);
        await harness.Settled["a"].Task.WaitAsync(WaitTimeout);
        Assert.False(execute.IsCompleted);
        Assert.False(harness.Settled["p"].Task.IsCompleted);

        harness.Released["p"].TrySetResult(true);
        var result = await execute.WaitAsync(WaitTimeout);

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var settlements = result["outcome"]!.AsArray();
        Assert.Equal(["a", "p"], settlements.Select(item => item!["slotId"]!.GetValue<string>()));
        Assert.All(settlements, item => Assert.Equal("completed", item!["settlement"]!["disposition"]!.GetValue<string>()));
        Assert.All(settlements, item => Assert.True(item!["settlement"]!["terminal"]!.GetValue<bool>()));

        var calls = 0;
        var v3Refusal = Assert.Throws<InvalidOperationException>(() => new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "p"], mode: "concurrent", capacity: 2, effectPermits: 2, planType: "consumer-execution-embodiment-plan.v3"),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:root"] = (_, _, _) => { calls++; return ValueTask.FromResult(new GraphProviderOutcome(null)); }
            }));
        Assert.Equal("GRAPH_SCHEDULER_REQUIRES_PLAN_V4", v3Refusal.Message);
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task SerialAuthorityStartsNextLegOnlyAfterSettlement()
    {
        var concurrent = new DispatchHarness(["a", "p"]);
        var concurrentScheduler = new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "p"], mode: "concurrent", capacity: 2, effectPermits: 2),
            concurrent.Providers());
        var concurrentExecution = concurrentScheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();
        await WaitForAsync(() => concurrent.StartCount == 2, "the concurrent pair to start");
        concurrent.Released["a"].TrySetResult(true);
        concurrent.Released["p"].TrySetResult(true);
        var concurrentResult = await concurrentExecution.WaitAsync(WaitTimeout);

        var harness = new DispatchHarness(["a", "p"]);
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "p"], mode: "serial", capacity: 1, effectPermits: 2),
            harness.Providers());
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 1, "the first serial leg to start");
        Assert.Equal(["a"], harness.StartsSnapshot());
        Assert.False(execute.IsCompleted);

        harness.Released["a"].TrySetResult(true);
        await WaitForAsync(() => harness.StartCount == 2, "the next serial leg after settlement");
        Assert.Equal(["a", "p"], harness.StartsSnapshot());
        harness.Released["p"].TrySetResult(true);
        var serialResult = await execute.WaitAsync(WaitTimeout);

        Assert.True(JsonNode.DeepEquals(concurrentResult["outcome"], serialResult["outcome"]));
    }

    [Fact]
    public async Task ConcurrentDispatchNeverExceedsDeclaredBounds()
    {
        var harness = new DispatchHarness(["a", "b", "c"]);
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "b", "c"], mode: "concurrent", capacity: 2, effectPermits: 2),
            harness.Providers());
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 2, "the declared branch capacity to fill");
        Assert.Equal(["a", "b"], harness.StartsSnapshot());
        Assert.False(harness.Started["c"].Task.IsCompleted);
        Assert.False(execute.IsCompleted);
        Assert.Equal(2, harness.MaxObserved);

        harness.Released["a"].TrySetResult(true);
        await WaitForAsync(() => harness.StartCount == 3, "the third leg after a release");
        Assert.Equal(["a", "b", "c"], harness.StartsSnapshot());
        Assert.True(harness.MaxObserved <= 2);

        harness.Released["b"].TrySetResult(true);
        harness.Released["c"].TrySetResult(true);
        var result = await execute.WaitAsync(WaitTimeout);

        Assert.Equal(2, harness.MaxObserved);
        Assert.Equal(["a", "b", "c"], result["outcome"]!.AsArray().Select(item => item!["slotId"]!.GetValue<string>()));
    }

    [Fact]
    public async Task FailedBranchSettlesCollectWithoutCancellingSibling()
    {
        var harness = new DispatchHarness(["a", "p"]);
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "p"], mode: "concurrent", capacity: 2, effectPermits: 2),
            harness.Providers(failing: "a"));
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 2, "both branches to start");
        harness.Released["p"].TrySetResult(true);
        var result = await execute.WaitAsync(WaitTimeout);

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var settlements = result["outcome"]!.AsArray();
        Assert.Equal(["a", "p"], settlements.Select(item => item!["slotId"]!.GetValue<string>()));
        Assert.Equal("failed", settlements[0]!["settlement"]!["disposition"]!.GetValue<string>());
        Assert.True(settlements[0]!["settlement"]!["terminal"]!.GetValue<bool>());
        Assert.Equal("completed", settlements[1]!["settlement"]!["disposition"]!.GetValue<string>());
        Assert.True(harness.Settled["p"].Task.IsCompleted);
        Assert.False(execute.IsCanceled);
    }

    [Fact]
    public async Task DeadlineStopsNewStartsAndDrainsStarted()
    {
        var harness = new DispatchHarness(["a", "b", "c"]);
        long clock = 0;
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildPlan(["a", "b", "c"], mode: "concurrent", capacity: 2, effectPermits: 2, deadlineMs: 1),
            harness.Providers(),
            monotonicClock: () => Interlocked.Read(ref clock));
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 2, "the first two legs to start");
        Interlocked.Exchange(ref clock, Stopwatch.Frequency * 2);
        harness.Released["a"].TrySetResult(true);
        harness.Released["b"].TrySetResult(true);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await execute.WaitAsync(WaitTimeout));
        Assert.Equal("GRAPH_DISPATCH_DEADLINE_EXPIRED", error.Message);
        Assert.Equal(["a", "b"], harness.StartsSnapshot());
        Assert.False(harness.Started["c"].Task.IsCompleted);
        Assert.True(harness.Settled["a"].Task.IsCompleted);
        Assert.True(harness.Settled["b"].Task.IsCompleted);
    }

    [Fact]
    public async Task SerialAuthorityGatesDecomposedScenarioLegs()
    {
        var harness = new DispatchHarness(["a", "p"]);
        var settlements = new List<string>();
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildDecomposedPlan(["a", "p"], mode: "serial", capacity: 1, effectPermits: 2),
            harness.Providers(),
            observationSink: entry => ObserveJoinSettlement(entry, settlements));
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 1, "the first decomposed serial leg to start");
        Assert.Equal(["a"], harness.StartsSnapshot());
        // Leg P must stay ungated from the plan: give a rogue start time to
        // appear, then assert the serial scope is still held by leg A alone.
        await Task.Delay(250);
        Assert.False(harness.Started["p"].Task.IsCompleted);
        Assert.Equal(["a"], harness.StartsSnapshot());
        Assert.False(execute.IsCompleted);

        harness.Released["a"].TrySetResult(true);
        await WaitForAsync(() => harness.StartCount == 2, "the next decomposed leg after settlement");
        // Leg P's provider starts only after leg A's settlement contribution
        // committed at the join boundary, not when A's provider returned.
        Assert.Equal(["a", "p"], harness.StartsSnapshot());
        Assert.Contains("settle-a", settlements);
        Assert.DoesNotContain("settle-p", settlements);
        harness.Released["p"].TrySetResult(true);
        var result = await execute.WaitAsync(WaitTimeout);

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var outcomes = result["outcome"]!.AsArray();
        Assert.Equal(["a", "p"], outcomes.Select(item => item!["slotId"]!.GetValue<string>()));
        Assert.All(outcomes, item => Assert.Equal("completed", item!["settlement"]!["disposition"]!.GetValue<string>()));
        Assert.Equal(["settle-a", "settle-p"], settlements);
    }

    [Fact]
    public async Task ConcurrentAuthorityOverlapsDecomposedScenarioLegs()
    {
        var harness = new DispatchHarness(["a", "p"]);
        var settlements = new List<string>();
        var settlePCommitted = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var scheduler = new SemanticExecutionGraphScheduler(
            BuildDecomposedPlan(["a", "p"], mode: "concurrent", capacity: 2, effectPermits: 2),
            harness.Providers(),
            observationSink: entry =>
            {
                if (ObserveJoinSettlement(entry, settlements) == "settle-p")
                    settlePCommitted.TrySetResult(true);
            });
        var execute = scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 }, "test:root").AsTask();

        await WaitForAsync(() => harness.StartCount == 2, "both decomposed branches to start");
        Assert.Equal(["a", "p"], harness.StartsSnapshot());
        Assert.False(execute.IsCompleted);

        harness.Released["p"].TrySetResult(true);
        await settlePCommitted.Task.WaitAsync(WaitTimeout);
        // P's commit lands while A is still pending, and A's provider is not
        // released until after that commit is observed.
        Assert.False(harness.Settled["a"].Task.IsCompleted);
        Assert.DoesNotContain("settle-a", settlements);
        Assert.False(execute.IsCompleted);

        harness.Released["a"].TrySetResult(true);
        var result = await execute.WaitAsync(WaitTimeout);

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        var outcomes = result["outcome"]!.AsArray();
        Assert.Equal(["a", "p"], outcomes.Select(item => item!["slotId"]!.GetValue<string>()));
        Assert.All(outcomes, item => Assert.Equal("completed", item!["settlement"]!["disposition"]!.GetValue<string>()));
        Assert.Equal(["settle-p", "settle-a"], settlements);
    }

    private static string? ObserveJoinSettlement(JsonObject entry, List<string> settlements)
    {
        if (entry["testimonyType"]?.GetValue<string>() != "edge-execution-testimony.v1") return null;
        if (entry["edgeId"]?.GetValue<string>() is not { } edgeId
            || edgeId is not ("settle-a" or "settle-p")) return null;
        lock (settlements) settlements.Add(edgeId);
        return edgeId;
    }

    // ---- fixtures ----

    private static JsonObject BuildPlan(
        IReadOnlyList<string> legs,
        string mode,
        int capacity,
        int effectPermits,
        int deadlineMs = 0,
        string planType = "consumer-execution-embodiment-plan.v4")
    {
        var cells = new JsonArray { Cell("cell:root") };
        var edges = new JsonArray();
        var broadcastEdges = new JsonArray();
        var joinEdges = new JsonArray();
        foreach (var leg in legs)
        {
            cells.Add(Cell($"cell:{leg}"));
            broadcastEdges.Add($"enter-{leg}");
            joinEdges.Add($"settle-{leg}");
            edges.Add(Edge($"enter-{leg}", "broadcast", "cell:root", $"cell:{leg}", "dispatch-pair", null));
            edges.Add(Edge($"settle-{leg}", "join", $"cell:{leg}", "cell:join", "collect-pair", leg));
            edges.Add(Edge($"fail-{leg}", "failure", $"cell:{leg}", "cell:join", "collect-pair", leg));
        }
        cells.Add(Cell("cell:join"));
        var budget = new JsonObject { ["maximumInFlightEffects"] = effectPermits };
        if (deadlineMs > 0) budget["deadlineMs"] = deadlineMs;
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v2",
            ["graphId"] = "graph:concurrent-dispatch",
            ["graphVersion"] = "2.0.0",
            ["rootCellId"] = "cell:root",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "concurrent-dispatch",
                ["authorityDigest"] = FixtureDigest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["requiredExecutionFeatures"] = new JsonArray("declared-concurrent-dispatch.v1"),
            ["readyArbitration"] = "causal-activation-order.v1",
            ["executionBudget"] = budget,
            ["dispatchAuthorities"] = new JsonArray(new JsonObject
            {
                ["dispatchAuthorityId"] = "dispatch-pair.v1",
                ["mode"] = mode,
                ["legCount"] = legs.Count,
                ["maximumActiveBranches"] = capacity,
                ["maximumInFlightEffects"] = effectPermits,
                ["readyOrder"] = "declared-edge-order",
                ["branchFailure"] = "collect",
                ["ownership"] = "join-before-return"
            }),
            ["edgeGroups"] = new JsonArray(
                new JsonObject
                {
                    ["groupId"] = "dispatch-pair",
                    ["kind"] = "broadcast",
                    ["policy"] = "all",
                    ["edgeIds"] = broadcastEdges,
                    ["dispatchAuthorityId"] = "dispatch-pair.v1",
                    ["completionJoinGroupId"] = "collect-pair"
                },
                new JsonObject
                {
                    ["groupId"] = "collect-pair",
                    ["kind"] = "join",
                    ["policy"] = "all-required",
                    ["edgeIds"] = joinEdges,
                    ["joinCellId"] = "cell:join",
                    ["requiredSlotIds"] = new JsonArray(legs.Select(leg => (JsonNode)JsonValue.Create(leg)).ToArray())
                }),
            ["cells"] = cells,
            ["edges"] = edges,
            ["decompositions"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(cells.OfType<JsonObject>()
                .Select(cell => (JsonNode)new JsonObject
                {
                    ["slotId"] = cell["execution"]!["providerSlotId"]!.DeepClone(),
                    ["cellId"] = cell["cellId"]!.DeepClone(),
                    ["mechanicId"] = "fixture-provider",
                    ["profileConstraints"] = new JsonArray("profile-bound")
                }).ToArray())
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        return new JsonObject
        {
            ["executionEmbodimentPlanType"] = planType,
            ["target"] = "csharp",
            ["canonicalGraph"] = graph,
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:concurrent-dispatch:csharp",
                ["graphId"] = "graph:concurrent-dispatch",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(cells.OfType<JsonObject>()
                    .Select(cell => (JsonNode)new JsonObject
                    {
                        ["slotId"] = cell["execution"]!["providerSlotId"]!.DeepClone(),
                        ["cellId"] = cell["cellId"]!.DeepClone(),
                        ["mechanicId"] = "fixture-provider",
                        ["providerProfileId"] = $"provider:{cell["cellId"]!.GetValue<string>()}",
                        ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                        ["implementationRef"] = "fixture-provider"
                    }).ToArray()),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
    }

    // A graph-v2 broadcast whose legs are scenario cells: each leg decomposes
    // into a provider entry plus a descendant junction, and the leg scenario
    // itself routes its declared join settlement after the descendant return.
    // The provider therefore starts inside a decomposition, not on the direct
    // broadcast leg token.
    private static JsonObject BuildDecomposedPlan(
        IReadOnlyList<string> legs,
        string mode,
        int capacity,
        int effectPermits)
    {
        var cells = new JsonArray { Cell("cell:root") };
        var edges = new JsonArray();
        var broadcastEdges = new JsonArray();
        var joinEdges = new JsonArray();
        var decompositions = new JsonArray();
        foreach (var leg in legs)
        {
            cells.Add(ScenarioCell($"cell:scenario:{leg}"));
            cells.Add(WorkCell($"cell:{leg}", $"cell:scenario:{leg}"));
            cells.Add(JunctionCell($"cell:tail:{leg}", $"cell:scenario:{leg}"));
            broadcastEdges.Add($"enter-{leg}");
            joinEdges.Add($"settle-{leg}");
            decompositions.Add(new JsonObject
            {
                ["parentCellId"] = $"cell:scenario:{leg}",
                ["entryCellIds"] = new JsonArray($"cell:{leg}"),
                ["exitCellIds"] = new JsonArray($"cell:tail:{leg}"),
                ["returnBindingAuthorityId"] = $"binding:return:cell:scenario:{leg}"
            });
            edges.Add(Edge($"enter-{leg}", "broadcast", "cell:root", $"cell:scenario:{leg}", "dispatch-pair", null));
            edges.Add(Edge($"work-{leg}", "sequence", $"cell:{leg}", $"cell:tail:{leg}", null, null));
            edges.Add(Edge($"return-{leg}", "return", $"cell:tail:{leg}", $"cell:scenario:{leg}", null, null));
            edges.Add(Edge($"settle-{leg}", "join", $"cell:scenario:{leg}", "cell:join", "collect-pair", leg));
            edges.Add(Edge($"fail-{leg}", "failure", $"cell:{leg}", "cell:join", "collect-pair", leg));
        }
        cells.Add(Cell("cell:join"));
        var providerCells = cells.OfType<JsonObject>()
            .Where(cell => cell["execution"]?["providerSlotId"] is not null).ToList();
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v2",
            ["graphId"] = "graph:decomposed-dispatch",
            ["graphVersion"] = "2.0.0",
            ["rootCellId"] = "cell:root",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "decomposed-dispatch",
                ["authorityDigest"] = FixtureDigest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["requiredExecutionFeatures"] = new JsonArray("declared-concurrent-dispatch.v1"),
            ["readyArbitration"] = "causal-activation-order.v1",
            ["executionBudget"] = new JsonObject { ["maximumInFlightEffects"] = effectPermits },
            ["dispatchAuthorities"] = new JsonArray(new JsonObject
            {
                ["dispatchAuthorityId"] = "dispatch-pair.v1",
                ["mode"] = mode,
                ["legCount"] = legs.Count,
                ["maximumActiveBranches"] = capacity,
                ["maximumInFlightEffects"] = effectPermits,
                ["readyOrder"] = "declared-edge-order",
                ["branchFailure"] = "collect",
                ["ownership"] = "join-before-return"
            }),
            ["edgeGroups"] = new JsonArray(
                new JsonObject
                {
                    ["groupId"] = "dispatch-pair",
                    ["kind"] = "broadcast",
                    ["policy"] = "all",
                    ["edgeIds"] = broadcastEdges,
                    ["dispatchAuthorityId"] = "dispatch-pair.v1",
                    ["completionJoinGroupId"] = "collect-pair"
                },
                new JsonObject
                {
                    ["groupId"] = "collect-pair",
                    ["kind"] = "join",
                    ["policy"] = "all-required",
                    ["edgeIds"] = joinEdges,
                    ["joinCellId"] = "cell:join",
                    ["requiredSlotIds"] = new JsonArray(legs.Select(leg => (JsonNode)JsonValue.Create(leg)).ToArray())
                }),
            ["cells"] = cells,
            ["edges"] = edges,
            ["decompositions"] = decompositions,
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(providerCells
                .Select(cell => (JsonNode)new JsonObject
                {
                    ["slotId"] = cell["execution"]!["providerSlotId"]!.DeepClone(),
                    ["cellId"] = cell["cellId"]!.DeepClone(),
                    ["mechanicId"] = "fixture-provider",
                    ["profileConstraints"] = new JsonArray("profile-bound")
                }).ToArray())
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        return new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v4",
            ["target"] = "csharp",
            ["canonicalGraph"] = graph,
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:decomposed-dispatch:csharp",
                ["graphId"] = "graph:decomposed-dispatch",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(providerCells
                    .Select(cell => (JsonNode)new JsonObject
                    {
                        ["slotId"] = cell["execution"]!["providerSlotId"]!.DeepClone(),
                        ["cellId"] = cell["cellId"]!.DeepClone(),
                        ["mechanicId"] = "fixture-provider",
                        ["providerProfileId"] = $"provider:{cell["cellId"]!.GetValue<string>()}",
                        ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                        ["implementationRef"] = "fixture-provider"
                    }).ToArray()),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
    }

    private static JsonObject Cell(string cellId) => new()
    {
        ["cellId"] = cellId,
        ["semanticAddress"] = $"fixture/{cellId}",
        ["altitude"] = "mechanic",
        ["parentCellId"] = null,
        ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "semantic-value.v1" },
        ["execution"] = new JsonObject
        {
            ["kind"] = "mechanic",
            ["authorityId"] = $"operation:{cellId}",
            ["authorityDigest"] = FixtureDigest,
            ["protocolRef"] = "cell-execution-protocol.v1",
            ["providerSlotId"] = $"slot:{cellId}"
        },
        ["outcome"] = new JsonObject
        {
            ["portId"] = $"{cellId}:outcome",
            ["contractId"] = "semantic-value.v1",
            ["variants"] = new JsonArray("SUCCESS", "FAILURE")
        },
        ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
        ["sourceAuthorityDigests"] = new JsonArray(FixtureDigest)
    };

    private static JsonObject ScenarioCell(string cellId) => new()
    {
        ["cellId"] = cellId,
        ["semanticAddress"] = $"fixture/{cellId}",
        ["altitude"] = "scenario",
        ["parentCellId"] = null,
        ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "semantic-value.v1" },
        ["execution"] = new JsonObject
        {
            ["kind"] = "scenario",
            ["authorityId"] = $"operation:{cellId}",
            ["authorityDigest"] = FixtureDigest,
            ["protocolRef"] = "cell-execution-protocol.v1"
        },
        ["outcome"] = new JsonObject
        {
            ["portId"] = $"{cellId}:outcome",
            ["contractId"] = "semantic-value.v1",
            ["variants"] = new JsonArray("SUCCESS", "FAILURE")
        },
        ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
        ["sourceAuthorityDigests"] = new JsonArray(FixtureDigest)
    };

    private static JsonObject WorkCell(string cellId, string parentCellId) => new()
    {
        ["cellId"] = cellId,
        ["semanticAddress"] = $"fixture/{cellId}",
        ["altitude"] = "mechanic",
        ["parentCellId"] = parentCellId,
        ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "semantic-value.v1" },
        ["execution"] = new JsonObject
        {
            ["kind"] = "mechanic",
            ["authorityId"] = $"operation:{cellId}",
            ["authorityDigest"] = FixtureDigest,
            ["protocolRef"] = "cell-execution-protocol.v1",
            ["providerSlotId"] = $"slot:{cellId}"
        },
        ["outcome"] = new JsonObject
        {
            ["portId"] = $"{cellId}:outcome",
            ["contractId"] = "semantic-value.v1",
            ["variants"] = new JsonArray("SUCCESS", "FAILURE")
        },
        ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
        ["sourceAuthorityDigests"] = new JsonArray(FixtureDigest)
    };

    private static JsonObject JunctionCell(string cellId, string parentCellId) => new()
    {
        ["cellId"] = cellId,
        ["semanticAddress"] = $"fixture/{cellId}",
        ["altitude"] = "mechanic",
        ["parentCellId"] = parentCellId,
        ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "semantic-value.v1" },
        ["execution"] = new JsonObject
        {
            ["kind"] = "junction",
            ["authorityId"] = "junction:single-route.v1",
            ["authorityDigest"] = FixtureDigest,
            ["protocolRef"] = "cell-execution-protocol.v1"
        },
        ["outcome"] = new JsonObject
        {
            ["portId"] = $"{cellId}:outcome",
            ["contractId"] = "semantic-value.v1",
            ["variants"] = new JsonArray("SUCCESS", "FAILURE")
        },
        ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
        ["sourceAuthorityDigests"] = new JsonArray(FixtureDigest)
    };

    private static JsonObject Edge(string edgeId, string kind, string from, string to, string? groupId, string? joinSlotId)
    {
        var edge = new JsonObject
        {
            ["edgeId"] = edgeId,
            ["kind"] = kind,
            ["from"] = new JsonObject { ["cellId"] = from, ["portId"] = $"{from}:outcome" },
            ["to"] = new JsonObject { ["cellId"] = to, ["portId"] = $"{to}:input" },
            ["edgeContractId"] = "semantic-value.v1",
            ["authorityDigest"] = FixtureDigest,
            ["sourcePointers"] = new JsonArray($"fixture.json#/{edgeId}"),
            ["groupId"] = groupId
        };
        if (joinSlotId is not null) edge["joinSlotId"] = joinSlotId;
        return edge;
    }

    private static async Task WaitForAsync(Func<bool> condition, string what)
    {
        var deadline = DateTime.UtcNow + WaitTimeout;
        while (!condition())
        {
            if (DateTime.UtcNow > deadline) throw new TimeoutException($"Timed out waiting for {what}.");
            await Task.Delay(10);
        }
    }

    private sealed class DispatchHarness
    {
        private readonly object gate = new();
        private readonly List<string> starts = [];

        public DispatchHarness(IReadOnlyList<string> legs)
        {
            Legs = legs;
            foreach (var leg in legs)
            {
                Started[leg] = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                Released[leg] = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
                Settled[leg] = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
            }
        }

        public IReadOnlyList<string> Legs { get; }
        public Dictionary<string, TaskCompletionSource<bool>> Started { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, TaskCompletionSource<bool>> Released { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, TaskCompletionSource<bool>> Settled { get; } = new(StringComparer.Ordinal);
        private int Live { get; set; }
        public int MaxObserved { get; private set; }

        public int StartCount
        {
            get { lock (gate) return starts.Count; }
        }

        public IReadOnlyList<string> StartsSnapshot()
        {
            lock (gate) return starts.ToArray();
        }

        public Dictionary<string, GraphProvider> Providers(string? failing = null)
        {
            var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:root"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject { ["branch"] = "root" }, "SUCCESS")),
                ["provider:cell:join"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone(), "SUCCESS"))
            };
            foreach (var leg in Legs)
                providers[$"provider:cell:{leg}"] = leg == failing ? Failing(leg) : Gated(leg);
            return providers;
        }

        private GraphProvider Gated(string leg) => async (_, _, _) =>
        {
            lock (gate)
            {
                starts.Add(leg);
                Live++;
                MaxObserved = Math.Max(MaxObserved, Live);
            }
            Started[leg].TrySetResult(true);
            try
            {
                await Released[leg].Task.WaitAsync(WaitTimeout);
            }
            finally
            {
                lock (gate)
                {
                    Live--;
                    Settled[leg].TrySetResult(true);
                }
            }
            return new GraphProviderOutcome(new JsonObject { ["branch"] = leg }, "SUCCESS");
        };

        private GraphProvider Failing(string leg) => (_, _, _) =>
        {
            lock (gate) starts.Add(leg);
            Started[leg].TrySetResult(true);
            Settled[leg].TrySetResult(true);
            throw new InvalidOperationException($"declared failure from {leg}");
        };
    }
}
