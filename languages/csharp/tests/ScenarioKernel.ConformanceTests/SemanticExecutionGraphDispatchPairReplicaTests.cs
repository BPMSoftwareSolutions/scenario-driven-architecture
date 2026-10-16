using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Replica of the live `dispatch-pair-demo` declared shape: a graph-v2
/// concurrent broadcast whose legs are scenario-altitude cells with
/// decompositions (invoke-port operations lowered into transformation
/// fragments and provider+physical effect cells), join-slot settlement edges
/// into an all-required join, and an invocation-wide effect budget of two.
/// The replica runs through the real compiler, so the compiled topology is the
/// topology the live estate emits, not a hand-built approximation.
/// </summary>
public sealed class SemanticExecutionGraphDispatchPairReplicaTests
{
    private const string FixtureDigest = "sha256:ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff";
    private static readonly TimeSpan WaitTimeout = TimeSpan.FromSeconds(10);

    [Fact]
    public async Task Demo_shaped_concurrent_legs_start_before_either_leg_settles()
    {
        var graph = new SemanticExecutionGraphCompiler().Compile(DemoShapedSources())["graph"]!.AsObject();

        // Trace item 1: the compiled plan the scheduler receives carries the
        // declared dispatch authority, the edge groups, and both broadcast
        // targets as edges of the broadcast group.
        Assert.Equal("sda-semantic-execution-graph.v2", graph["graphType"]!.GetValue<string>());
        Assert.Equal("dispatch-pair.v1", graph["dispatchAuthorities"]!.AsArray()[0]!["dispatchAuthorityId"]!.GetValue<string>());
        var broadcast = graph["edgeGroups"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["groupId"]!.GetValue<string>() == "dispatch-pair");
        Assert.Equal("broadcast", broadcast["kind"]!.GetValue<string>());
        Assert.Equal(["edge:enter-a", "edge:enter-p"], broadcast["edgeIds"]!.AsArray().Select(item => item!.GetValue<string>()));
        foreach (var target in new[] { "edge:enter-a", "edge:enter-p" })
        {
            var edge = graph["edges"]!.AsArray().OfType<JsonObject>()
                .Single(item => item["edgeId"]!.GetValue<string>() == target);
            Assert.Equal("dispatch-pair", edge["groupId"]!.GetValue<string>());
        }
        var join = graph["edgeGroups"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["groupId"]!.GetValue<string>() == "collect-pair");
        Assert.Equal(["edge:settle-a", "edge:settle-c"], join["edgeIds"]!.AsArray().Select(item => item!.GetValue<string>()));

        var harness = new LegHarness();
        var scheduler = new SemanticExecutionGraphScheduler(Plan(graph, harness.Bindings(graph)), harness.Providers(graph));
        var execute = scheduler.ExecuteAsync(new JsonObject { ["symbol"] = "MSFT" }, "test:root").AsTask();

        // The declared broadcast admits both legs on the first plan tick. Each
        // leg's slowest provider (its governed exchange cell) is gated, so if
        // the scheduler serializes the legs, leg C's exchange never starts
        // while leg A's is pending and this wait times out.
        await WaitForAsync(() => harness.HasStarted("leg-a") && harness.HasStarted("leg-c"),
            "both legs' exchange provider to start before either leg settles");

        Assert.False(execute.IsCompleted);

        harness.Release("leg-c");
        await harness.Settled("leg-c").Task.WaitAsync(WaitTimeout);
        Assert.False(harness.Settled("leg-a").Task.IsCompleted);
        Assert.False(execute.IsCompleted);

        harness.Release("leg-a");
        var result = await execute.WaitAsync(WaitTimeout);

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.NotNull(result["outcome"]);
    }

    // ---- demo-shaped compiler sources ----

    private static JsonObject DemoShapedSources()
    {
        JsonObject Expression(object value) => new() { ["op"] = "literal", ["value"] = JsonValue.Create(value)! };
        var passThrough = new JsonObject { ["op"] = "path", ["from"] = "input", ["path"] = "" };

        JsonObject Transformation(string portId, JsonObject expression) => new()
        {
            ["portId"] = portId,
            ["platformCapabilityId"] = "sda-authority-transformation-port.v1",
            ["configuration"] = new JsonObject { ["expression"] = expression.DeepClone() }
        };
        JsonObject Effect(string portId) => new()
        {
            ["portId"] = portId,
            ["platformCapabilityId"] = "sda-governed-http-exchange-port.v1",
            ["configuration"] = new JsonObject
            {
                ["endpointAuthorities"] = new JsonArray(),
                ["credentialInjectionRules"] = new JsonArray()
            }
        };

        JsonObject Operation(string operationId, string portId) => new()
        {
            ["kind"] = "invoke-port",
            ["operationId"] = operationId,
            ["portId"] = portId,
            ["providerSlotId"] = $"slot:{operationId}"
        };

        JsonObject Scenario(string scenarioId, string inputContract, string outcomeContract, bool terminal) => new()
        {
            ["scenarioId"] = scenarioId,
            ["input"] = new JsonObject
            {
                ["inputId"] = $"{scenarioId}-request",
                ["contract"] = new JsonObject { ["contractId"] = inputContract }
            },
            ["event"] = new JsonObject
            {
                ["eventId"] = $"{scenarioId}-requested",
                ["executionAuthorityId"] = $"{scenarioId}.v1"
            },
            ["outcome"] = new JsonObject
            {
                ["outcomeId"] = $"{scenarioId}-outcome",
                ["contract"] = new JsonObject { ["contractId"] = outcomeContract },
                ["terminal"] = terminal
            }
        };

        JsonObject Authority(string scenarioId, params JsonObject[] operations) => new()
        {
            ["id"] = $"{scenarioId}.v1",
            ["owningScenarioId"] = scenarioId,
            ["operations"] = new JsonArray(operations.Select(operation => (JsonNode)operation).ToArray())
        };

        JsonObject Transition(string transitionId, string fromScenario, string toScenario, string topologyKind, string? groupId, string? joinSlotId)
        {
            var transition = new JsonObject
            {
                ["transitionId"] = transitionId,
                ["from"] = new JsonObject
                {
                    ["scenarioId"] = fromScenario,
                    ["outcomeId"] = $"{fromScenario}-outcome"
                },
                ["to"] = new JsonObject
                {
                    ["scenarioId"] = toScenario,
                    ["inputId"] = $"{toScenario}-request",
                    ["contractId"] = toScenario is "dispatch-pair-replica-join"
                        ? "dispatch-pair-leg-settlement.v1" : "dispatch-pair-demo-request.v1"
                },
                ["semanticProgress"] = "declared",
                ["topologyKind"] = topologyKind,
                ["selectsVariant"] = "SUCCESS"
            };
            if (groupId is not null) transition["edgeGroupId"] = groupId;
            if (joinSlotId is not null) transition["joinSlotId"] = joinSlotId;
            return transition;
        }

        const string request = "dispatch-pair-demo-request.v1";
        const string settlement = "dispatch-pair-leg-settlement.v1";

        return new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v2",
            ["capability"] = new JsonObject
            {
                ["capabilityId"] = "dispatch-pair-replica",
                ["rootScenarioId"] = "dispatch-pair-replica"
            },
            ["requiredExecutionFeatures"] = new JsonArray("declared-concurrent-dispatch.v1"),
            ["readyArbitration"] = "causal-activation-order.v1",
            ["executionBudget"] = new JsonObject { ["maximumInFlightEffects"] = 2, ["deadlineMs"] = 30000 },
            ["dispatchAuthorities"] = new JsonArray(new JsonObject
            {
                ["dispatchAuthorityId"] = "dispatch-pair.v1",
                ["mode"] = "concurrent",
                ["legCount"] = 2,
                ["maximumActiveBranches"] = 2,
                ["maximumInFlightEffects"] = 2,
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
                    ["edgeIds"] = new JsonArray("edge:enter-a", "edge:enter-p"),
                    ["dispatchAuthorityId"] = "dispatch-pair.v1",
                    ["completionJoinGroupId"] = "collect-pair"
                },
                new JsonObject
                {
                    ["groupId"] = "collect-pair",
                    ["kind"] = "join",
                    ["policy"] = "all-required",
                    ["edgeIds"] = new JsonArray("edge:settle-a", "edge:settle-c"),
                    ["joinCellId"] = "cell:scenario:dispatch-pair-replica-join",
                    ["requiredSlotIds"] = new JsonArray("a", "c")
                }),
            ["scenarios"] = new JsonArray(
                Scenario("dispatch-pair-replica", request, request, terminal: false),
                Scenario("dispatch-pair-replica-leg-a", request, settlement, terminal: false),
                Scenario("dispatch-pair-replica-leg-c", request, settlement, terminal: false),
                Scenario("dispatch-pair-replica-join", settlement, settlement, terminal: true)),
            ["executionAuthorities"] = new JsonArray(
                Authority("dispatch-pair-replica", Operation("dispatch-pair-replica.root.1", "replica-root-pass")),
                Authority("dispatch-pair-replica-leg-a",
                    Operation("dispatch-pair-replica.leg-a.1", "replica-build-a"),
                    Operation("dispatch-pair-replica.leg-a.2", "replica-exchange-a")),
                Authority("dispatch-pair-replica-leg-c",
                    Operation("dispatch-pair-replica.leg-c.1", "replica-build-c"),
                    Operation("dispatch-pair-replica.leg-c.2", "replica-exchange-c")),
                Authority("dispatch-pair-replica-join", Operation("dispatch-pair-replica.join.1", "replica-join-collect"))),
            ["transitions"] = new JsonArray(
                Transition("enter-a", "dispatch-pair-replica", "dispatch-pair-replica-leg-a", "broadcast", "dispatch-pair", null),
                Transition("enter-p", "dispatch-pair-replica", "dispatch-pair-replica-leg-c", "broadcast", "dispatch-pair", null),
                Transition("settle-a", "dispatch-pair-replica-leg-a", "dispatch-pair-replica-join", "join", "collect-pair", "a"),
                Transition("settle-c", "dispatch-pair-replica-leg-c", "dispatch-pair-replica-join", "join", "collect-pair", "c"),
                Transition("fail-a", "dispatch-pair-replica-leg-a", "dispatch-pair-replica-join", "failure", "collect-pair", "a"),
                Transition("fail-c", "dispatch-pair-replica-leg-c", "dispatch-pair-replica-join", "failure", "collect-pair", "c")),
            ["interfaceAuthority"] = new JsonObject
            {
                ["interfaceAuthorityType"] = "consumer-interface-authority.v1",
                ["portBindings"] = new JsonArray(
                    Transformation("replica-root-pass", passThrough),
                    Transformation("replica-build-a", Expression("leg-a-client")),
                    Effect("replica-exchange-a"),
                    Transformation("replica-build-c", Expression("leg-c-client")),
                    Effect("replica-exchange-c"),
                    Transformation("replica-join-collect", passThrough))
            }
        };
    }

    private static JsonObject Plan(JsonObject graph, JsonArray providerBindings)
    {
        var digest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        return new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v4",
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
                ["providerBindings"] = providerBindings,
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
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

    // Gates the provider cell behind each leg's declared exchange operation.
    // The provider profile is synthesized per required slot, so the harness
    // knows the slot identity of every provider start.
    private sealed class LegHarness
    {
        private const string ExchangeCellA = "cell:provider:dispatch-pair-replica.leg-a.2";
        private const string ExchangeCellC = "cell:provider:dispatch-pair-replica.leg-c.2";
        private readonly object gate = new();
        private readonly List<string> starts = [];
        private readonly Dictionary<string, TaskCompletionSource<bool>> released = new(StringComparer.Ordinal)
        {
            ["leg-a"] = new(TaskCreationOptions.RunContinuationsAsynchronously),
            ["leg-c"] = new(TaskCreationOptions.RunContinuationsAsynchronously)
        };
        private readonly Dictionary<string, TaskCompletionSource<bool>> settled = new(StringComparer.Ordinal)
        {
            ["leg-a"] = new(TaskCreationOptions.RunContinuationsAsynchronously),
            ["leg-c"] = new(TaskCreationOptions.RunContinuationsAsynchronously)
        };

        public JsonArray Bindings(JsonObject graph) => new(
            graph["requiredProviderSlots"]!.AsArray().Select(slot => (JsonNode)new JsonObject
            {
                ["slotId"] = slot!["slotId"]!.DeepClone(),
                ["cellId"] = slot["cellId"]!.DeepClone(),
                ["mechanicId"] = slot["mechanicId"]!.DeepClone(),
                ["providerProfileId"] = $"harness:{slot["slotId"]!.GetValue<string>()}",
                ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                ["implementationRef"] = "dispatch-pair-replica-harness"
            }).ToArray());

        public bool HasStarted(string leg)
        {
            lock (gate) return starts.Contains(leg);
        }

        public void Release(string leg) => released[leg].TrySetResult(true);

        public TaskCompletionSource<bool> Settled(string leg) => settled[leg];

        public Dictionary<string, GraphProvider> Providers(JsonObject graph)
        {
            var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal);
            foreach (var slot in graph["requiredProviderSlots"]!.AsArray().OfType<JsonObject>())
            {
                var slotId = slot["slotId"]!.GetValue<string>();
                var cellId = slot["cellId"]!.GetValue<string>();
                var leg = cellId == ExchangeCellA ? "leg-a"
                    : cellId == ExchangeCellC ? "leg-c" : null;
                providers[$"harness:{slotId}"] = leg is null
                    ? (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone(), "SUCCESS"))
                    : Gated(leg);
            }
            return providers;
        }

        private GraphProvider Gated(string leg) => async (_, _, _) =>
        {
            lock (gate) starts.Add(leg);
            await released[leg].Task.WaitAsync(WaitTimeout);
            settled[leg].TrySetResult(true);
            return new GraphProviderOutcome(new JsonObject { ["leg"] = leg }, "SUCCESS");
        };
    }
}
