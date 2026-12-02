using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphSchedulerTests
{

    [Fact]
    public async Task Injected_clocks_stamp_timing_and_the_sink_observes_each_testimony_in_order()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "cross-target-selection.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var observed = new List<JsonObject>();
        // The scheduler converts monotonic ticks with the host's
        // Stopwatch.Frequency, so the injected queue must advance in the same
        // units: one 10 ms step is Frequency / 100 ticks on every platform
        // (100,000 on Windows, 10,000,000 on Linux).
        var tenMilliseconds = System.Diagnostics.Stopwatch.Frequency / 100;
        var wall = new Queue<DateTimeOffset>(Enumerable.Range(0, 6).Select(index =>
            new DateTimeOffset(2026, 9, 14, 12, 0, 0, TimeSpan.Zero).AddMilliseconds(index * 100)));
        var monotonic = new Queue<long>(Enumerable.Range(0, 6).Select(index => 1_000_000L + index * tenMilliseconds));
        var scheduler = new SemanticExecutionGraphScheduler(
            fixture["plan"]!.AsObject(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["portable:cell:choose"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    input?.DeepClone(),
                    input!["route"]!.GetValue<string>())),
                ["portable:cell:left"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                {
                    ["selected"] = "LEFT",
                    ["requestId"] = input!["requestId"]!.GetValue<string>()
                })),
                ["portable:cell:right"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                {
                    ["selected"] = "RIGHT",
                    ["requestId"] = input!["requestId"]!.GetValue<string>()
                }))
            },
            observationSink: entry => observed.Add(entry),
            wallClock: () => wall.Dequeue(),
            monotonicClock: () => monotonic.Dequeue());

        var result = await scheduler.ExecuteAsync(
            fixture["input"],
            fixture["rootExecutionId"]!.GetValue<string>());

        var cells = result["cellTestimony"]!.AsArray();
        var edges = result["edgeTestimony"]!.AsArray();
        Assert.Equal(2, cells.Count);
        Assert.Single(edges);

        AssertTiming(cells[0]!.AsObject(), "2026-09-14T12:00:00.0000000Z", "2026-09-14T12:00:00.1000000Z", 10);
        AssertTiming(edges[0]!.AsObject(), "2026-09-14T12:00:00.2000000Z", "2026-09-14T12:00:00.3000000Z", 10);
        AssertTiming(cells[1]!.AsObject(), "2026-09-14T12:00:00.4000000Z", "2026-09-14T12:00:00.5000000Z", 10);

        Assert.Equal("mechanic", cells[0]!["cellAltitude"]!.GetValue<string>());
        Assert.Equal("mechanic", cells[1]!["cellAltitude"]!.GetValue<string>());
        Assert.Equal("edge:left", edges[0]!["edgeId"]!.GetValue<string>());

        Assert.Equal(3, observed.Count);
        // The observation channel receives an evidence copy of each testimony
        // (shapes included); the returned testimony stays schema-bounded.
        Assert.Equal(cells[0]!["cellId"]!.GetValue<string>(), observed[0]["cellId"]!.GetValue<string>());
        Assert.Equal(edges[0]!["edgeId"]!.GetValue<string>(), observed[1]["edgeId"]!.GetValue<string>());
        Assert.Equal(cells[1]!["cellId"]!.GetValue<string>(), observed[2]["cellId"]!.GetValue<string>());
        Assert.Equal(cells[0]!["logicalOrder"]!.GetValue<int>(), observed[0]["logicalOrder"]!.GetValue<int>());
        Assert.Equal(cells[1]!["logicalOrder"]!.GetValue<int>(), observed[2]["logicalOrder"]!.GetValue<int>());
        Assert.Equal("cell:choose", observed[0]["cellId"]!.GetValue<string>());
        Assert.Equal("edge:left", observed[1]["edgeId"]!.GetValue<string>());
        Assert.Equal("cell:left", observed[2]["cellId"]!.GetValue<string>());

        Assert.Equal(
            fixture["expected"]!["observedPathDigest"]!.GetValue<string>(),
            result["observedPathDigest"]!.GetValue<string>());
    }

    [Fact]
    // The route, outcome, evidence and single provider call of an observational
    // descent are the vector graph-scheduler.v1#an-observational-physical-cell-
    // passes-the-provider-outcome-without-a-second-call; the durations an
    // injected clock stamps stay here until a clock collaborator exists.
    public async Task Observational_descent_durations_follow_the_injected_monotonic_clock()
    {
        const string digest = "sha256:eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee";
        var providerOutcome = new JsonObject
        {
            ["stage"] = "provider",
            ["reachedStage"] = "response-complete",
            ["exchangeCount"] = 1,
            ["transportDisposition"] = "completed",
            ["redactionVerified"] = true,
            ["httpStatus"] = 429
        };
        JsonObject Cell(string cellId, string altitude)
        {
            var outcome = new JsonObject
            {
                ["portId"] = $"{cellId}:outcome",
                ["contractId"] = "evidence.v1",
                ["variants"] = new JsonArray("SUCCESS")
            };
            if (cellId == "cell:physical")
                outcome["variantClassifications"] = new JsonObject { ["SUCCESS"] = "success" };
            return new JsonObject
            {
                ["cellId"] = cellId,
                ["semanticAddress"] = $"fixture/{cellId}",
                ["altitude"] = altitude,
                ["parentCellId"] = cellId == "cell:physical" ? "cell:provider" : null,
                ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "evidence.v1" },
                ["execution"] = new JsonObject
                {
                    ["kind"] = altitude,
                    ["authorityId"] = $"authority:{cellId}",
                    ["authorityDigest"] = digest,
                    ["protocolRef"] = "cell-execution-protocol.v1",
                    ["providerSlotId"] = $"slot:{cellId}",
                    ["observational"] = cellId == "cell:physical"
                },
                ["outcome"] = outcome,
                ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
                ["sourceAuthorityDigests"] = new JsonArray(digest)
            };
        }
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:observational-descent",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:mechanic",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "observational-descent",
                ["authorityDigest"] = digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(Cell("cell:mechanic", "mechanic"), Cell("cell:provider", "provider"), Cell("cell:physical", "physical")),
            ["edges"] = new JsonArray(
                new JsonObject
                {
                    ["edgeId"] = "edge:provider-physical",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:provider" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:physical" }
                },
                new JsonObject
                {
                    ["edgeId"] = "edge:physical-mechanic",
                    ["kind"] = "return",
                    ["from"] = new JsonObject { ["cellId"] = "cell:physical" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:mechanic" }
                }),
            ["decompositions"] = new JsonArray(new JsonObject
            {
                ["parentCellId"] = "cell:mechanic",
                ["entryCellIds"] = new JsonArray("cell:provider"),
                ["exitCellIds"] = new JsonArray("cell:physical"),
                ["returnBindingAuthorityId"] = "binding:return:cell:mechanic"
            }),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray()
        };
        graph = AdmissibleTestGraph.Complete(graph);
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        JsonObject Binding(string cellId) => new()
        {
            ["slotId"] = $"slot:{cellId}",
            ["cellId"] = cellId,
            ["mechanicId"] = "fixture-provider",
            ["providerProfileId"] = $"provider:{cellId}",
            ["providerProfileDigest"] = digest,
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
                ["overlayId"] = "overlay:graph:observational-descent:csharp",
                ["graphId"] = "graph:observational-descent",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(Binding("cell:mechanic"), Binding("cell:provider"), Binding("cell:physical")),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var calls = new List<string>();
        long clock = 0;
        var scheduler = new SemanticExecutionGraphScheduler(
            plan,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:mechanic"] = (_, _, _) =>
                {
                    calls.Add("mechanic");
                    return ValueTask.FromResult(new GraphProviderOutcome(new JsonObject { ["stage"] = "mechanic" }));
                },
                ["provider:cell:provider"] = (_, _, _) =>
                {
                    clock += System.Diagnostics.Stopwatch.Frequency / 20;
                    calls.Add("provider");
                    return ValueTask.FromResult(new GraphProviderOutcome((JsonObject)providerOutcome.DeepClone()));
                },
                ["provider:cell:physical"] = (_, _, _) =>
                {
                    calls.Add("physical");
                    return ValueTask.FromResult(new GraphProviderOutcome(new JsonObject { ["stage"] = "physical" }));
                }
            }, monotonicClock: () => clock);

        var result = await scheduler.ExecuteAsync(new JsonObject { ["request"] = 1 });

        Assert.Equal(["provider"], calls);
        var testimony = result["cellTestimony"]!.AsArray();
        Assert.Equal(50, testimony[0]!["durationMilliseconds"]!.GetValue<double>(), 3);
        Assert.Equal(50, testimony[2]!["durationMilliseconds"]!.GetValue<double>(), 3);
    }

    private static void AssertTiming(JsonObject testimony, string startedAt, string completedAt, double durationMilliseconds)
    {
        Assert.Equal(startedAt, testimony["startedAt"]!.GetValue<string>());
        Assert.Equal(completedAt, testimony["completedAt"]!.GetValue<string>());
        Assert.Equal(durationMilliseconds, testimony["durationMilliseconds"]!.GetValue<double>(), 6);
    }
}
