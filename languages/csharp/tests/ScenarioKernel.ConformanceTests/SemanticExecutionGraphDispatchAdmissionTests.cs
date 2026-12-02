using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Graph-v2 declared dispatch admission: the shared SEJ authority rules on host
/// facts before any provider can run, and graph-v1 stays on its existing path.
/// </summary>
public sealed class SemanticExecutionGraphDispatchAdmissionTests
{
    private const string FixtureDigest = "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";

    // ---- shared SEJ authoring boundary ----

    [Theory]
    [InlineData("admits-concurrent-pair")]
    [InlineData("admits-serial-single")]
    public void Admission_matches_the_shared_admission_vectors(string vectorId)
    {
        var vector = Vector(vectorId);

        var admitted = GraphDispatchPolicy.Admit(AuthorityInput(vector), FeatureInput(vector));

        Assert.True(JsonNode.DeepEquals(vector["expected"], admitted), admitted.ToJsonString());
    }

    [Theory]
    [InlineData("refuses-unknown-mode", "DISPATCH_MODE_UNSUPPORTED")]
    [InlineData("refuses-concurrent-capacity-below-two", "DISPATCH_CAPACITY_INSUFFICIENT")]
    [InlineData("refuses-serial-capacity-not-one", "DISPATCH_BOUNDS_INVALID")]
    [InlineData("refuses-ready-order-not-declared", "DISPATCH_READY_ORDER_UNSUPPORTED")]
    [InlineData("refuses-branch-failure-not-collect", "DISPATCH_BRANCH_FAILURE_UNSUPPORTED")]
    [InlineData("refuses-ownership-not-join-before-return", "DISPATCH_OWNERSHIP_UNSUPPORTED")]
    public void Shared_dispatch_refusals_propagate_their_exact_codes(string vectorId, string expectedCode)
    {
        var vector = Vector(vectorId);

        var refusal = Assert.Throws<SemanticTransformationRefusalException>(() =>
            GraphDispatchPolicy.Admit(AuthorityInput(vector), FeatureInput(vector)));

        Assert.Equal(vector["refused"]!.GetValue<string>(), refusal.Code);
        Assert.Equal(expectedCode, refusal.Code);
    }

    [Fact]
    public void An_authority_above_the_declared_host_ceiling_refuses()
    {
        var authority = (JsonObject)ConcurrentPairAuthorities()[0]!.DeepClone();
        authority["maximumActiveBranches"] = GraphDispatchPolicy.HostMaximumActiveBranches + 1;
        authority["maximumInFlightEffects"] = GraphDispatchPolicy.HostMaximumInFlightEffects + 1;

        var refusal = Assert.Throws<SemanticTransformationRefusalException>(() =>
            GraphDispatchPolicy.Admit(new JsonArray(authority), new JsonArray("declared-concurrent-dispatch.v1")));

        Assert.Equal("DISPATCH_CAPACITY_INSUFFICIENT", refusal.Code);
    }

    [Fact]
    public void An_unadmitted_execution_feature_refuses_with_the_shared_code()
    {
        var refusal = Assert.Throws<SemanticTransformationRefusalException>(() =>
            GraphDispatchPolicy.Admit(ConcurrentPairAuthorities(), new JsonArray("undeclared-feature.v1")));

        Assert.Equal("DISPATCH_FEATURE_UNSUPPORTED", refusal.Code);
    }

    [Fact]
    public void Plan_reduce_and_join_execute_the_shared_reducer()
    {
        var planned = Vector("plans-concurrent-up-to-capacity");
        Assert.True(JsonNode.DeepEquals(planned["expected"], GraphDispatchPolicy.Plan(
            planned["input"]!["dispatchAuthority"]!.AsObject(),
            planned["input"]!["ready"]!.AsArray(),
            planned["input"]!["activeCount"]!.GetValue<int>(),
            planned["input"]!["availableBranchPermits"]!.GetValue<int>(),
            planned["input"]!["availableEffectPermits"]!.GetValue<int>(),
            planned["input"]!["cancelled"]!.GetValue<bool>(),
            planned["input"]!["deadlineExpired"]!.GetValue<bool>())));

        var reduced = Vector("settles-last-required-admits");
        Assert.True(JsonNode.DeepEquals(reduced["expected"], GraphDispatchPolicy.Reduce(
            reduced["input"]!["dispatchAuthority"]!.AsObject(),
            reduced["input"]!["joinAuthority"]!.AsObject(),
            reduced["input"]!["completion"]!.AsObject(),
            reduced["input"]!["state"]!.AsObject())));

        var joined = Vector("join-admits-when-all-present");
        Assert.True(JsonNode.DeepEquals(joined["expected"], GraphDispatchPolicy.Join(
            joined["input"]!["joinAuthority"]!.AsObject(),
            joined["input"]!["slots"]!.AsObject())));
    }

    // ---- native admission before providers ----

    [Fact]
    public void Graph_v2_admission_is_stored_before_a_provider_can_run()
    {
        var expected = Vector("admits-concurrent-pair")["expected"]!.AsObject();
        var calls = 0;
        var scheduler = new SemanticExecutionGraphScheduler(
            Plan(V2Graph(dispatchAuthorities: ConcurrentPairAuthorities()), "consumer-execution-embodiment-plan.v4"),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:never"] = (_, _, _) => { calls++; return ValueTask.FromResult(new GraphProviderOutcome(null)); }
            });

        Assert.Equal(0, calls);
        Assert.True(JsonNode.DeepEquals(expected, scheduler.DispatchAdmission), scheduler.DispatchAdmission?.ToJsonString());
    }

    [Fact]
    public async Task Compiled_graph_v2_executes_the_unchanged_serial_loop_after_admission()
    {
        var sources = V2Sources();
        var graph = new SemanticExecutionGraphCompiler().Compile(sources)["graph"]!.AsObject();
        var calls = 0;
        var scheduler = new SemanticExecutionGraphScheduler(
            Plan(graph, "consumer-execution-embodiment-plan.v4"),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:dispatch-v2"] = (input, _, _) =>
                {
                    calls++;
                    return ValueTask.FromResult(new GraphProviderOutcome(
                        new JsonObject { ["echo"] = input?.DeepClone() }, "SUCCESS"));
                }
            });

        Assert.Equal(0, calls);
        Assert.Equal("ADMITTED", scheduler.DispatchAdmission!["status"]!.GetValue<string>());

        var result = await scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 });

        Assert.Equal(1, calls);
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            new JsonObject { ["echo"] = new JsonObject { ["request"] = 1 } }, result["outcome"]));
    }

    [Fact]
    public void Graph_v2_without_a_declared_broadcast_dispatch_authority_refuses_before_execution()
    {
        var calls = 0;
        var refusal = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(V2Graph(
                    dispatchAuthorities: ConcurrentPairAuthorities(),
                    edgeGroups: BroadcastGroup(null)), "consumer-execution-embodiment-plan.v4"),
                new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
                {
                    ["provider:never"] = (_, _, _) => { calls++; return ValueTask.FromResult(new GraphProviderOutcome(null)); }
                }));

        Assert.Equal("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED", refusal.Message);
        Assert.Equal(0, calls);
    }

    [Fact]
    public void Graph_v2_with_an_unknown_broadcast_dispatch_authority_refuses_before_execution()
    {
        var calls = 0;
        var refusal = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(V2Graph(
                    dispatchAuthorities: ConcurrentPairAuthorities(),
                    edgeGroups: BroadcastGroup("dispatch-other.v1")), "consumer-execution-embodiment-plan.v4"),
                new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
                {
                    ["provider:never"] = (_, _, _) => { calls++; return ValueTask.FromResult(new GraphProviderOutcome(null)); }
                }));

        Assert.Equal("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED", refusal.Message);
        Assert.Equal(0, calls);
    }

    [Fact]
    public void Graph_v2_refuses_missing_and_unknown_required_execution_features()
    {
        var missing = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(V2Graph(dispatchAuthorities: ConcurrentPairAuthorities(), includeRequiredExecutionFeatures: false),
                    "consumer-execution-embodiment-plan.v4"),
                NoProviders));
        Assert.Equal("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED", missing.Message);

        var unknown = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(V2Graph(
                    dispatchAuthorities: ConcurrentPairAuthorities(),
                    requiredExecutionFeatures: new JsonArray("undeclared-feature.v1")),
                    "consumer-execution-embodiment-plan.v4"),
                NoProviders));
        Assert.Equal("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED", unknown.Message);
    }

    [Fact]
    public void Graph_v2_refuses_an_unsupported_ready_arbitration()
    {
        var refusal = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(V2Graph(dispatchAuthorities: ConcurrentPairAuthorities(), readyArbitration: "completion-order.v1"),
                    "consumer-execution-embodiment-plan.v4"),
                NoProviders));

        Assert.Equal("READY_ARBITRATION_UNSUPPORTED", refusal.Message);
    }

    [Fact]
    public void Plan_and_graph_version_pairs_must_match()
    {
        var calls = 0;
        var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["provider:never"] = (_, _, _) => { calls++; return ValueTask.FromResult(new GraphProviderOutcome(null)); }
        };
        var v2UnderV3 = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(V2Graph(dispatchAuthorities: ConcurrentPairAuthorities()), "consumer-execution-embodiment-plan.v3"),
                providers));
        Assert.Equal("GRAPH_SCHEDULER_REQUIRES_PLAN_V4", v2UnderV3.Message);

        var v1 = V1Graph();
        var v1UnderV4 = Assert.Throws<InvalidOperationException>(() =>
            new SemanticExecutionGraphScheduler(
                Plan(v1, "consumer-execution-embodiment-plan.v4"),
                providers));
        Assert.Equal("GRAPH_SCHEDULER_REQUIRES_PLAN_V3", v1UnderV4.Message);
        Assert.Equal(0, calls);
    }

    [Fact]
    public async Task Carrier_entry_stamps_plan_v4_and_preserves_the_dispatch_declaration()
    {
        var graph = new SemanticExecutionGraphCompiler().Compile(V2Sources())["graph"]!.AsObject();
        var calls = 0;

        var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
            new JsonObject
            {
                ["targetId"] = "csharp",
                ["overlayBindings"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["mechanicId"] = "sda-declarative-value-port.v1",
                        ["providerProfileId"] = "provider:dispatch-v2",
                        ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                        ["implementationRef"] = "fixture-provider"
                    }
                }
            },
            new JsonObject
            {
                ["plan"] = new JsonObject { ["canonicalGraph"] = graph.DeepClone() },
                ["input"] = new JsonObject { ["request"] = 1 }
            },
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:dispatch-v2"] = (input, _, _) =>
                {
                    calls++;
                    return ValueTask.FromResult(new GraphProviderOutcome(
                        new JsonObject { ["echo"] = input?.DeepClone() }, "SUCCESS"));
                }
            });

        Assert.Equal(1, calls);
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(
            new JsonObject { ["echo"] = new JsonObject { ["request"] = 1 } }, result["outcome"]));
    }

    // ---- compilation pass-through ----

    [Fact]
    public void Compiler_v2_sources_emit_v2_and_copy_the_dispatch_declaration()
    {
        var sources = V2Sources();

        var compiled = new SemanticExecutionGraphCompiler().Compile(sources);
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal("sda-semantic-execution-graph.v2", graph["graphType"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(sources["requiredExecutionFeatures"], graph["requiredExecutionFeatures"]));
        Assert.Equal("causal-activation-order.v1", graph["readyArbitration"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(sources["executionBudget"], graph["executionBudget"]));
        Assert.True(JsonNode.DeepEquals(sources["dispatchAuthorities"], graph["dispatchAuthorities"]));

        var declared = (JsonObject)sources.DeepClone();
        declared["rootScenarioId"] = "root";
        var forwarded = SemanticExecutionGraphCompilationProvider.CompilationSources(new JsonObject
        {
            ["capabilityId"] = "dispatch-v2",
            ["authorityGraph"] = declared
        });
        foreach (var key in new[] { "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration" })
            Assert.True(JsonNode.DeepEquals(sources[key], forwarded[key]), key);
    }

    [Fact]
    public void Compiler_keeps_v1_sources_on_the_v1_path()
    {
        var sources = V1Sources();
        sources["dispatchAuthorities"] = ConcurrentPairAuthorities();

        var graph = new SemanticExecutionGraphCompiler().Compile(sources)["graph"]!.AsObject();

        Assert.Equal("sda-semantic-execution-graph.v1", graph["graphType"]!.GetValue<string>());
        Assert.Null(graph["dispatchAuthorities"]);
        Assert.Null(graph["requiredExecutionFeatures"]);
        Assert.Null(graph["readyArbitration"]);
        Assert.Null(graph["executionBudget"]);
    }

    // ---- fixtures ----

    private static string CorpusPath => Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "sej", "graph-dispatch.v1.json");

    // The graph-dispatch suite's vector, as the scheduler fixtures read it.
    private static JsonObject Vector(string id)
    {
        var step = JsonNode.Parse(File.ReadAllText(CorpusPath))!.AsObject()["vectors"]!.AsArray()
            .Select(item => item!.AsObject()).Single(item => item["vectorId"]!.GetValue<string>() == id)["steps"]![0]!.AsObject();
        return new JsonObject
        {
            ["id"] = id,
            ["entry"] = step["input"]!["entry"]!.DeepClone(),
            ["input"] = step["input"]!["input"]!.DeepClone(),
            ["expected"] = step["expected"]!["value"]?.DeepClone(),
            ["refused"] = step["expected"]!["refusal"]?.DeepClone()
        };
    }

    private static JsonArray AuthorityInput(JsonObject vector) =>
        (JsonArray)vector["input"]!["dispatchAuthorities"]!.DeepClone();

    private static JsonArray FeatureInput(JsonObject vector) =>
        (JsonArray)vector["input"]!["requiredExecutionFeatures"]!.DeepClone();

    private static JsonArray ConcurrentPairAuthorities() =>
        AuthorityInput(Vector("admits-concurrent-pair"));

    private static JsonArray BroadcastGroup(string? dispatchAuthorityId)
    {
        var group = new JsonObject
        {
            ["groupId"] = "dispatch-pair",
            ["kind"] = "broadcast",
            ["policy"] = "all",
            ["edgeIds"] = new JsonArray("enter-a", "enter-p"),
            ["completionJoinGroupId"] = "collect-pair"
        };
        if (dispatchAuthorityId is not null) group["dispatchAuthorityId"] = dispatchAuthorityId;
        return new JsonArray(group);
    }

    private static readonly IReadOnlyDictionary<string, GraphProvider> NoProviders =
        new Dictionary<string, GraphProvider>(StringComparer.Ordinal);

    private static JsonObject RootCell() => new()
    {
        ["cellId"] = "cell:root",
        ["semanticAddress"] = "fixture/cell:root",
        ["altitude"] = "mechanic",
        ["parentCellId"] = null,
        ["input"] = new JsonObject { ["portId"] = "cell:root:input", ["contractId"] = "semantic-value.v1" },
        ["execution"] = new JsonObject
        {
            ["kind"] = "junction",
            ["authorityId"] = "junction:boolean-selection.v1",
            ["authorityDigest"] = FixtureDigest,
            ["protocolRef"] = "cell-execution-protocol.v1"
        },
        ["outcome"] = new JsonObject
        {
            ["portId"] = "cell:root:outcome",
            ["contractId"] = "semantic-value.v1",
            ["variants"] = new JsonArray("TRUE", "FALSE")
        },
        ["sourcePointers"] = new JsonArray("fixture.json#/cell:root"),
        ["sourceAuthorityDigests"] = new JsonArray(FixtureDigest),
        ["terminal"] = true
    };

    private static JsonObject V2Graph(
        JsonArray? dispatchAuthorities = null,
        JsonArray? edgeGroups = null,
        bool includeRequiredExecutionFeatures = true,
        JsonArray? requiredExecutionFeatures = null,
        string? readyArbitration = "causal-activation-order.v1")
    {
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v2",
            ["graphId"] = "graph:dispatch-admission",
            ["graphVersion"] = "2.0.0",
            ["rootCellId"] = "cell:root",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "dispatch-admission",
                ["authorityDigest"] = FixtureDigest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(RootCell()),
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = edgeGroups ?? new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray()
        };
        if (includeRequiredExecutionFeatures)
            graph["requiredExecutionFeatures"] = requiredExecutionFeatures ?? new JsonArray("declared-concurrent-dispatch.v1");
        if (readyArbitration is not null) graph["readyArbitration"] = readyArbitration;
        if (dispatchAuthorities is not null) graph["dispatchAuthorities"] = dispatchAuthorities;
        return graph;
    }

    private static JsonObject V1Graph()
    {
        var graph = V2Graph();
        graph["graphType"] = "sda-semantic-execution-graph.v1";
        graph["graphVersion"] = "1.0.0";
        graph.Remove("requiredExecutionFeatures");
        graph.Remove("readyArbitration");
        return graph;
    }

    private static JsonObject Plan(JsonObject graph, string planType)
    {
        var digest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        return new JsonObject
        {
            ["executionEmbodimentPlanType"] = planType,
            ["target"] = "csharp",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = digest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = $"overlay:{graph["graphId"]!.GetValue<string>()}:csharp",
                ["graphId"] = graph["graphId"]!.GetValue<string>(),
                ["canonicalGraphDigest"] = digest,
                ["targetId"] = "csharp",
                ["providerBindings"] = ProviderBindings(graph),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
    }

    private static JsonArray ProviderBindings(JsonObject graph) => new(
        graph["requiredProviderSlots"]!.AsArray().Select(slot => (JsonNode)new JsonObject
        {
            ["slotId"] = slot!["slotId"]!.DeepClone(),
            ["cellId"] = slot["cellId"]!.DeepClone(),
            ["mechanicId"] = slot["mechanicId"]!.DeepClone(),
            ["providerProfileId"] = "provider:dispatch-v2",
            ["providerProfileDigest"] = "sha256:" + new string('0', 64),
            ["implementationRef"] = "fixture-provider"
        }).ToArray());

    private static JsonObject V1Sources()
    {
        var sources = (JsonObject)V2Sources().DeepClone();
        sources.Remove("graphType");
        sources.Remove("requiredExecutionFeatures");
        sources.Remove("readyArbitration");
        sources.Remove("executionBudget");
        sources.Remove("dispatchAuthorities");
        return sources;
    }

    private static JsonObject V2Sources() => new()
    {
        ["graphType"] = "sda-semantic-execution-graph.v2",
        ["capability"] = new JsonObject { ["capabilityId"] = "dispatch-v2", ["rootScenarioId"] = "root" },
        ["requiredExecutionFeatures"] = new JsonArray("declared-concurrent-dispatch.v1"),
        ["readyArbitration"] = "causal-activation-order.v1",
        ["executionBudget"] = new JsonObject { ["maximumInFlightEffects"] = 2 },
        ["dispatchAuthorities"] = ConcurrentPairAuthorities(),
        ["scenarios"] = new JsonArray
        {
            new JsonObject
            {
                ["scenarioId"] = "root",
                ["input"] = new JsonObject { ["inputId"] = "in", ["contract"] = new JsonObject { ["contractId"] = "in.v1" } },
                ["event"] = new JsonObject { ["eventId"] = "event", ["executionAuthorityId"] = "root.v1" },
                ["outcome"] = new JsonObject { ["outcomeId"] = "out", ["contract"] = new JsonObject { ["contractId"] = "out.v1" }, ["terminal"] = true }
            }
        },
        ["transitions"] = new JsonArray(),
        ["executionAuthorities"] = new JsonArray
        {
            new JsonObject
            {
                ["id"] = "root.v1",
                ["owningScenarioId"] = "root",
                ["operations"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["kind"] = "invoke-port",
                        ["operationId"] = "root.op",
                        ["cellId"] = "cell:root.op",
                        ["portId"] = "transform-port",
                        ["providerSlotId"] = "slot:root.op",
                        ["inputContractId"] = "in.v1",
                        ["outcomeContractId"] = "out.v1"
                    }
                }
            }
        },
        ["interfaceAuthority"] = new JsonObject
        {
            ["interfaceAuthorityType"] = "consumer-interface-authority.v1",
            ["portBindings"] = new JsonArray
            {
                new JsonObject
                {
                    ["portId"] = "transform-port",
                    ["platformCapabilityId"] = "sda-declarative-value-port.v1",
                    ["configuration"] = new JsonObject { ["outcome"] = new JsonObject { ["carrierType"] = "out.v1" } }
                }
            }
        }
    };
}
