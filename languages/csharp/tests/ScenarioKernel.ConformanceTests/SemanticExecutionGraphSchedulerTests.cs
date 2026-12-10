using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphSchedulerTests
{
    [Fact]
    public async Task A_null_provider_outcome_digests_as_canonical_null_instead_of_failing_the_run()
    {
        // A failed provider exchange (for example an HTTP 429) can complete a
        // cell with no outcome value. Its testimony digests that value as the
        // canonical JSON text "null" -- the Node resolver's
        // canonical-json sha256(null) -- rather than throwing.
        const string NullDigest = "sha256:74234e98afe7498fb5daf1f36ac2d78acc339464f950703b8c019892f982b90b";
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "cross-target-selection.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var scheduler = new SemanticExecutionGraphScheduler(
            fixture["plan"]!.AsObject(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["portable:cell:choose"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    input?.DeepClone(),
                    input!["route"]!.GetValue<string>())),
                ["portable:cell:left"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(null)),
                ["portable:cell:right"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(null))
            });

        var result = await scheduler.ExecuteAsync(
            fixture["input"],
            fixture["rootExecutionId"]!.GetValue<string>());

        var branch = result["cellTestimony"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["cellId"]!.GetValue<string>() == "cell:left");
        Assert.Equal(NullDigest, branch["outcomeDigest"]!.GetValue<string>());
    }

    [Fact]
    public async Task Plan_v3_executes_the_shared_canonical_path()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "cross-target-selection.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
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
            });

        var result = await scheduler.ExecuteAsync(
            fixture["input"],
            fixture["rootExecutionId"]!.GetValue<string>());

        Assert.True(JsonNode.DeepEquals(fixture["expected"]!["outcome"], result["outcome"]));
        Assert.Equal(
            fixture["expected"]!["observedPathDigest"]!.GetValue<string>(),
            result["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(
            fixture["expected"]!["selectedCellIds"]!.AsArray().Select(item => item!.GetValue<string>()),
            result["cellTestimony"]!.AsArray().Select(item => item!["cellId"]!.GetValue<string>()));
        Assert.Equal(
            fixture["expected"]!["selectedEdgeIds"]!.AsArray().Select(item => item!.GetValue<string>()),
            result["edgeTestimony"]!.AsArray().Select(item => item!["edgeId"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Decomposed_recurrence_restores_the_enclosing_join_scope()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "decomposed-recurrence-rejoin.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var scheduler = new SemanticExecutionGraphScheduler(
            fixture["plan"]!.AsObject(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["portable:cell:scope-root"] = (input, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone())),
                ["portable:cell:scope-loop"] = (input, _, _) =>
                {
                    var count = input!["count"]!.GetValue<int>();
                    return ValueTask.FromResult(new GraphProviderOutcome(
                        new JsonObject { ["count"] = count + 1 },
                        count == 0 ? "CONTINUE" : "STOP"));
                },
                ["portable:cell:scope-done"] = (_, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                    {
                        ["findings"] = new JsonArray()
                    })),
                ["portable:cell:scope-review"] = (_, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                    {
                        ["review"] = "AGREE"
                    })),
                ["portable:cell:scope-joined"] = (input, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone()))
            });

        var result = await scheduler.ExecuteAsync(fixture["input"]);

        Assert.True(JsonNode.DeepEquals(fixture["expected"]!["outcome"], result["outcome"]));
        Assert.Equal(
            ["buffered", "admitted"],
            result["edgeTestimony"]!.AsArray()
                .Where(item => item!["edgeId"]!.GetValue<string>().StartsWith("edge:scope-join:", StringComparison.Ordinal))
                .Select(item => item!["admissionDisposition"]!.GetValue<string>()));
    }

    [Fact]
    public async Task For_each_folds_a_dynamic_collection_through_one_bound_body_provider()
    {
        const string digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        var fold = new JsonObject
        {
            ["cellId"] = "cell:for-each",
            ["semanticAddress"] = "fixture/cell:for-each",
            ["altitude"] = "mechanic",
            ["parentCellId"] = null,
            ["input"] = new JsonObject { ["portId"] = "cell:for-each:input", ["contractId"] = "request.v1" },
            ["execution"] = new JsonObject
            {
                ["kind"] = "mechanic",
                ["authorityId"] = "operation:for-each",
                ["authorityDigest"] = digest,
                ["protocolRef"] = "cell-execution-protocol.v1",
                ["providerSlotId"] = "slot:fold:body",
                ["configuration"] = new JsonObject
                {
                    ["collectionContractId"] = "cases.v1",
                    ["collectionValuePath"] = "/cases",
                    ["elementContractId"] = "case.v1",
                    ["bodyCapabilityId"] = "sda-memory-scenario-loader.v1",
                    ["maximumIterations"] = 10
                }
            },
            ["outcome"] = new JsonObject
            {
                ["portId"] = "cell:for-each:outcome",
                ["contractId"] = "results.v1",
                ["variants"] = new JsonArray { "SUCCESS", "FAILURE" }
            },
            ["sourcePointers"] = new JsonArray { "fixture.json#/cell:for-each" },
            ["sourceAuthorityDigests"] = new JsonArray { digest },
            ["terminal"] = true
        };
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:for-each",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:for-each",
            ["authority"] = new JsonObject { ["capabilityId"] = "for-each", ["authorityDigest"] = digest, ["sourceRefs"] = new JsonArray { "fixture.json" } },
            ["cells"] = new JsonArray { fold },
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray
            {
                new JsonObject
                {
                    ["slotId"] = "slot:fold:body",
                    ["cellId"] = "cell:for-each",
                    ["mechanicId"] = "sda-memory-scenario-loader.v1",
                    ["profileConstraints"] = new JsonArray { "deterministic" }
                }
            }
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
                ["overlayId"] = "overlay:graph:for-each:csharp",
                ["graphId"] = "graph:for-each",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["slotId"] = "slot:fold:body",
                        ["cellId"] = "cell:for-each",
                        ["mechanicId"] = "sda-memory-scenario-loader.v1",
                        ["providerProfileId"] = "provider:fold-body",
                        ["providerProfileDigest"] = "sha256:bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
                        ["implementationRef"] = "fixture-provider"
                    }
                },
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var indices = new List<int?>();
        var scheduler = new SemanticExecutionGraphScheduler(
            plan,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:fold-body"] = (element, context, _) =>
                {
                    indices.Add(context.FoldIndex);
                    return ValueTask.FromResult(new GraphProviderOutcome(
                        new JsonObject { ["doubled"] = element!["value"]!.GetValue<int>() * 2 }, "SUCCESS"));
                }
            });

        var result = await scheduler.ExecuteAsync(new JsonObject
        {
            ["cases"] = new JsonArray
            {
                new JsonObject { ["value"] = 1 },
                new JsonObject { ["value"] = 2 },
                new JsonObject { ["value"] = 3 }
            }
        });

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.Equal("[{\"doubled\":2},{\"doubled\":4},{\"doubled\":6}]", result["outcome"]!.ToJsonString());
        Assert.Equal([0, 1, 2], indices);

        var overBound = new JsonObject
        {
            ["cases"] = new JsonArray(Enumerable.Range(0, 11).Select(_ => (JsonNode)new JsonObject { ["value"] = 1 }).ToArray())
        };
        await Assert.ThrowsAsync<InvalidOperationException>(async () => await scheduler.ExecuteAsync(overBound));

        var rejected = await scheduler.ExecuteAsync(new JsonObject { ["cases"] = "not-an-array" });
        Assert.Equal("failed", rejected["disposition"]!.GetValue<string>());
        Assert.Equal("FOR_EACH_COLLECTION_REJECTED", rejected["outcome"]!["code"]!.GetValue<string>());
    }

    [Fact]
    public async Task For_each_parity_fixture_folds_the_case_set_with_cross_target_path_parity()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "for-each-parity.plan.v3.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var scheduler = new SemanticExecutionGraphScheduler(
            fixture["plan"]!.AsObject(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:parity.fold:body"] = (element, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                {
                    ["caseId"] = element!["caseId"]!.DeepClone(),
                    ["actual"] = element["actual"]!.DeepClone(),
                    ["expected"] = element["expected"]!.DeepClone()
                })),
                ["provider:parity.compare"] = (results, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
                {
                    ["passed"] = results!.AsArray().All(item => JsonNode.DeepEquals(item!["actual"], item["expected"])),
                    ["cases"] = new JsonArray(results.AsArray().Select(item => JsonValue.Create(item!["caseId"]!.GetValue<string>())).ToArray())
                }))
            });

        var result = await scheduler.ExecuteAsync(fixture["input"], fixture["rootExecutionId"]!.GetValue<string>());
        var expected = fixture["expected"]!.AsObject();

        Assert.Equal(expected["disposition"]!.GetValue<string>(), result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(expected["outcome"], result["outcome"]));
        Assert.Equal(expected["observedPathDigest"]!.GetValue<string>(), result["observedPathDigest"]!.GetValue<string>());
        Assert.Equal(
            expected["selectedCellIds"]!.AsArray().Select(item => item!.GetValue<string>()),
            result["cellTestimony"]!.AsArray().Select(item => item!["cellId"]!.GetValue<string>()));
        Assert.Equal(
            expected["selectedEdgeIds"]!.AsArray().Select(item => item!.GetValue<string>()),
            result["edgeTestimony"]!.AsArray().Select(item => item!["edgeId"]!.GetValue<string>()));
    }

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
    public async Task Provider_and_physical_altitude_testimony_carries_only_the_redacted_provider_evidence()
    {
        const string digest = "sha256:cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc";
        JsonObject Cell(string cellId, string altitude) => new()
        {
            ["cellId"] = cellId,
            ["semanticAddress"] = $"fixture/{cellId}",
            ["altitude"] = altitude,
            ["parentCellId"] = null,
            ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "request.v1" },
            ["execution"] = new JsonObject
            {
                ["kind"] = altitude,
                ["authorityId"] = "operation:sda-authority-transformation-port.v1",
                ["authorityDigest"] = digest,
                ["protocolRef"] = "cell-execution-protocol.v1",
                ["providerSlotId"] = $"slot:{cellId}"
            },
            ["outcome"] = new JsonObject
            {
                ["portId"] = $"{cellId}:outcome",
                ["contractId"] = "evidence.v1",
                ["variants"] = new JsonArray("SUCCESS")
            },
            ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
            ["sourceAuthorityDigests"] = new JsonArray(digest),
            ["terminal"] = cellId == "cell:provider-no-evidence"
        };
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:provider-altitude",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:provider",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "provider-altitude",
                ["authorityDigest"] = digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(
                Cell("cell:provider", "provider"),
                Cell("cell:physical", "physical"),
                Cell("cell:mechanic-plain", "mechanic"),
                Cell("cell:provider-partial-evidence", "provider"),
                Cell("cell:provider-no-evidence", "provider")),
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
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:physical" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:mechanic-plain" }
                },
                new JsonObject
                {
                    ["edgeId"] = "edge:mechanic-plain-partial",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:mechanic-plain" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:provider-partial-evidence" }
                },
                new JsonObject
                {
                    ["edgeId"] = "edge:partial-no-evidence",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:provider-partial-evidence" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:provider-no-evidence" }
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
                ["overlayId"] = "overlay:graph:provider-altitude:csharp",
                ["graphId"] = "graph:provider-altitude",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(
                    Binding("cell:provider"),
                    Binding("cell:physical"),
                    Binding("cell:mechanic-plain"),
                    Binding("cell:provider-partial-evidence"),
                    Binding("cell:provider-no-evidence")),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        static JsonObject Evidence() => new()
        {
            ["reachedStage"] = "response-complete",
            ["exchangeCount"] = 1,
            ["transportDisposition"] = "completed",
            ["redactionVerified"] = true,
            ["httpStatus"] = 429,
            ["credential"] = "secret-credential",
            ["authorization"] = "Bearer secret-credential",
            ["safeHeaders"] = new JsonObject { ["x-api-key"] = "secret-credential" },
            ["requestBodyText"] = """{"token":"secret-credential"}""",
            ["responseBodyBytes"] = "c2VjcmV0LWNyZWRlbnRpYWw="
        };
        var scheduler = new SemanticExecutionGraphScheduler(
            plan,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:provider"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(Evidence())),
                ["provider:cell:physical"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(Evidence())),
                ["provider:cell:mechanic-plain"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(Evidence())),
                ["provider:cell:provider-partial-evidence"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    new JsonObject
                    {
                        ["redactionVerified"] = true,
                        ["authorization"] = "Bearer secret-credential"
                    })),
                ["provider:cell:provider-no-evidence"] = (_, _, _) =>
                    ValueTask.FromResult(new GraphProviderOutcome(new JsonObject { ["observed"] = true }))
            });

        var result = await scheduler.ExecuteAsync(new JsonObject { ["request"] = true });

        var testimony = result["cellTestimony"]!.AsArray();
        Assert.Equal(5, testimony.Count);
        Assert.Equal(
            new[] { "provider", "physical", "mechanic", "provider", "provider" },
            testimony.Select(item => item!["cellAltitude"]!.GetValue<string>()));
        foreach (var index in new[] { 0, 1 })
        {
            var evidence = testimony[index]!["providerEvidence"]!.AsObject();
            Assert.Equal(5, evidence.Count);
            Assert.Equal("response-complete", evidence["reachedStage"]!.GetValue<string>());
            Assert.Equal(1, evidence["exchangeCount"]!.GetValue<int>());
            Assert.Equal("completed", evidence["transportDisposition"]!.GetValue<string>());
            Assert.True(evidence["redactionVerified"]!.GetValue<bool>());
            Assert.Equal(429, evidence["httpStatus"]!.GetValue<int>());
        }
        Assert.Null(testimony[2]!["providerEvidence"]);
        var partial = testimony[3]!["providerEvidence"]!.AsObject();
        Assert.Single(partial);
        Assert.True(partial["redactionVerified"]!.GetValue<bool>());
        Assert.Null(testimony[4]!["providerEvidence"]);
        var serialized = testimony.ToJsonString();
        foreach (var marker in new[]
                 {
                     "secret-credential", "authorization", "x-api-key", "safeHeaders", "requestBodyText", "responseBodyBytes"
                 })
            Assert.DoesNotContain(marker, serialized, StringComparison.OrdinalIgnoreCase);
    }

    [Fact]
    public async Task Declared_variant_classification_attaches_without_inference()
    {
        const string digest = "sha256:dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd";
        JsonObject Cell(string cellId, string altitude, JsonArray variants, string? classifiedVariant, string? classification, bool terminal)
        {
            var outcome = new JsonObject
            {
                ["portId"] = $"{cellId}:outcome",
                ["contractId"] = "evidence.v1",
                ["variants"] = variants
            };
            if (classifiedVariant is not null && classification is not null)
                outcome["variantClassifications"] = new JsonObject { [classifiedVariant] = classification };
            return new JsonObject
            {
                ["cellId"] = cellId,
                ["semanticAddress"] = $"fixture/{cellId}",
                ["altitude"] = altitude,
                ["parentCellId"] = null,
                ["input"] = new JsonObject { ["portId"] = $"{cellId}:input", ["contractId"] = "request.v1" },
                ["execution"] = new JsonObject
                {
                    ["kind"] = altitude,
                    ["authorityId"] = $"authority:{cellId}",
                    ["authorityDigest"] = digest,
                    ["protocolRef"] = "cell-execution-protocol.v1",
                    ["providerSlotId"] = $"slot:{cellId}"
                },
                ["outcome"] = outcome,
                ["sourcePointers"] = new JsonArray($"fixture.json#/{cellId}"),
                ["sourceAuthorityDigests"] = new JsonArray(digest),
                ["terminal"] = terminal
            };
        }
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:variant-classification",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:mechanic",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "variant-classification",
                ["authorityDigest"] = digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(
                Cell("cell:mechanic", "mechanic", new JsonArray("SUCCESS", "FAILURE"), "FAILURE", "failure", false),
                Cell("cell:provider", "provider", new JsonArray("SUCCESS", "FAILURE"), null, null, false),
                Cell("cell:physical", "physical", new JsonArray("SUCCESS"), "SUCCESS", "success", true)),
            ["edges"] = new JsonArray(
                new JsonObject
                {
                    ["edgeId"] = "edge:mechanic-provider",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:mechanic" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:provider" }
                },
                new JsonObject
                {
                    ["edgeId"] = "edge:provider-physical",
                    ["kind"] = "sequence",
                    ["from"] = new JsonObject { ["cellId"] = "cell:provider" },
                    ["to"] = new JsonObject { ["cellId"] = "cell:physical" }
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
                ["overlayId"] = "overlay:graph:variant-classification:csharp",
                ["graphId"] = "graph:variant-classification",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(Binding("cell:mechanic"), Binding("cell:provider"), Binding("cell:physical")),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var scheduler = new SemanticExecutionGraphScheduler(
            plan,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:cell:mechanic"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    new JsonObject { ["stage"] = "mechanic" }, "FAILURE")),
                ["provider:cell:provider"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    new JsonObject { ["stage"] = "provider" }, "FAILURE")),
                ["provider:cell:physical"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    new JsonObject { ["stage"] = "physical" }))
            });

        var result = await scheduler.ExecuteAsync(new JsonObject { ["request"] = true });

        var testimony = result["cellTestimony"]!.AsArray();
        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.Equal("FAILURE", testimony[0]!["outcomeVariant"]!.GetValue<string>());
        Assert.Equal("completed", testimony[0]!["disposition"]!.GetValue<string>());
        Assert.Equal("failure", testimony[0]!["outcomeClassification"]!.GetValue<string>());
        Assert.Equal("FAILURE", testimony[1]!["outcomeVariant"]!.GetValue<string>());
        Assert.Null(testimony[1]!["outcomeClassification"]);
        Assert.Equal("success", testimony[2]!["outcomeClassification"]!.GetValue<string>());

        Assert.Equal("fixture/cell:mechanic", testimony[0]!["semanticAddress"]!.GetValue<string>());
        Assert.Equal("failed", testimony[0]!["display"]!["entry"]!["status"]!.GetValue<string>());
        Assert.Equal("fixture/cell:mechanic", testimony[0]!["display"]!["entry"]!["text"]!.GetValue<string>());
        Assert.Equal("completed", testimony[1]!["display"]!["entry"]!["status"]!.GetValue<string>());
        Assert.Equal("completed", testimony[2]!["display"]!["entry"]!["status"]!.GetValue<string>());
        var edges = result["edgeTestimony"]!.AsArray();
        Assert.Equal("fixture/cell:provider", edges[0]!["semanticAddress"]!.GetValue<string>());
        Assert.Equal("fixture/cell:provider", edges[0]!["display"]!["entry"]!["text"]!.GetValue<string>());
        Assert.Equal("admitted", edges[0]!["display"]!["entry"]!["admission"]!.GetValue<string>());
        Assert.Equal("completed", edges[0]!["display"]!["entry"]!["status"]!.GetValue<string>());
    }

    [Fact]
    public async Task Observational_physical_cell_passes_the_provider_outcome_without_a_second_call()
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
        Assert.True(JsonNode.DeepEquals(providerOutcome, result["outcome"]));
        Assert.Equal("SUCCESS", result["outcomeVariant"]!.GetValue<string>());
        var testimony = result["cellTestimony"]!.AsArray();
        Assert.Equal(
            ["cell:provider", "cell:physical", "cell:mechanic"],
            testimony.Select(item => item!["cellId"]!.GetValue<string>()));
        Assert.Equal(50, testimony[0]!["durationMilliseconds"]!.GetValue<double>(), 3);
        Assert.Equal(50, testimony[2]!["durationMilliseconds"]!.GetValue<double>(), 3);
        var physical = testimony[1]!.AsObject();
        Assert.Equal(5, physical["providerEvidence"]!.AsObject().Count);
        Assert.Equal(429, physical["providerEvidence"]!["httpStatus"]!.GetValue<int>());
        Assert.Equal("success", physical["outcomeClassification"]!.GetValue<string>());
    }

    [Fact]
    public async Task Nested_scenario_root_is_the_executing_scenario_input()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "graph-compilation-root-scope.sources.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var graph = new SemanticExecutionGraphCompiler().Compile(fixture["sources"]!.AsObject())["graph"]!.AsObject();
        var graphDigest = SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph);
        Assert.Equal(fixture["expectedGraphDigest"]!.GetValue<string>(), graphDigest);
        var providerBindings = new JsonArray(graph["requiredProviderSlots"]!.AsArray().Select(slot => (JsonNode)new JsonObject
        {
            ["slotId"] = slot!["slotId"]!.DeepClone(),
            ["cellId"] = slot["cellId"]!.DeepClone(),
            ["mechanicId"] = slot["mechanicId"]!.DeepClone(),
            ["providerProfileId"] = "provider:root-scope",
            ["providerProfileDigest"] = "sha256:" + new string('0', 64),
            ["implementationRef"] = "fixture-provider"
        }).ToArray());
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:graph:root-scope:csharp",
                ["graphId"] = graph["graphId"]!.DeepClone(),
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = providerBindings,
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var scheduler = new SemanticExecutionGraphScheduler(
            plan,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:root-scope"] = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider()
            });

        var execution = fixture["execution"]!.AsObject();
        var result = await scheduler.ExecuteAsync(execution["input"], execution["rootExecutionId"]!.GetValue<string>());

        Assert.Equal("completed", result["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(execution["expectedOutcome"], result["outcome"]));
        Assert.Equal(
            execution["expectedObservedPathDigest"]!.GetValue<string>(),
            result["observedPathDigest"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_step_entered_on_null_computes_from_null()
    {
        // A decomposed transformation port is re-entered on the input it entered with,
        // a recorded null included, on the serial loop and the graph-v2 coordinator.
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "graph-execution-null-entering-input.sources.json");
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
        var failures = new List<string>();
        foreach (var declared in fixture["graphs"]!.AsArray().OfType<JsonObject>())
        {
            var sources = fixture["sources"]!.DeepClone().AsObject();
            foreach (var member in declared["declaration"]!.AsObject()) sources[member.Key] = member.Value?.DeepClone();
            var graph = new SemanticExecutionGraphCompiler().Compile(sources)["graph"]!.AsObject();
            var graphType = declared["graphType"]!.GetValue<string>();
            Assert.Equal(graphType, graph["graphType"]!.GetValue<string>());
            Assert.Equal(declared["expectedGraphDigest"]!.GetValue<string>(), SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
            Assert.Equal(declared["expectedCellCount"]!.GetValue<int>(), graph["cells"]!.AsArray().Count);
            Assert.Equal(declared["expectedEdgeCount"]!.GetValue<int>(), graph["edges"]!.AsArray().Count);
            var overlayBindings = new JsonArray(graph["requiredProviderSlots"]!.AsArray()
                .Select(slot => slot!["mechanicId"]!.GetValue<string>())
                .Distinct(StringComparer.Ordinal)
                .Order(StringComparer.Ordinal)
                .Select(mechanicId => (JsonNode)new JsonObject
                {
                    ["mechanicId"] = mechanicId,
                    ["providerProfileId"] = "provider:null-entering-input",
                    ["providerProfileDigest"] = "sha256:" + new string('0', 64),
                    ["implementationRef"] = "fixture-provider"
                }).ToArray());
            foreach (var execution in fixture["executions"]!.AsArray().OfType<JsonObject>())
            {
                var result = await SemanticExecutionGraphExecutionProvider.ExecuteSemanticExecutionGraph(
                    new JsonObject
                    {
                        ["overlayBindings"] = overlayBindings.DeepClone(),
                        ["rootExecutionId"] = fixture["rootExecutionId"]!.DeepClone()
                    },
                    new JsonObject
                    {
                        ["canonicalGraph"] = graph.DeepClone(),
                        ["input"] = execution["input"]?.DeepClone()
                    },
                    new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
                    {
                        ["provider:null-entering-input"] = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider()
                    });
                if (result["disposition"]?.GetValue<string>() != "completed"
                    || !JsonNode.DeepEquals(execution["expectedOutcome"], result["outcome"]))
                {
                    failures.Add($"{graphType}: {execution["label"]}: {result["disposition"]} {result["outcome"]?.ToJsonString()}");
                }
            }
        }
        Assert.True(failures.Count == 0, string.Join("\n", failures));
    }

    private static void AssertTiming(JsonObject testimony, string startedAt, string completedAt, double durationMilliseconds)
    {
        Assert.Equal(startedAt, testimony["startedAt"]!.GetValue<string>());
        Assert.Equal(completedAt, testimony["completedAt"]!.GetValue<string>());
        Assert.Equal(durationMilliseconds, testimony["durationMilliseconds"]!.GetValue<double>(), 6);
    }
}
