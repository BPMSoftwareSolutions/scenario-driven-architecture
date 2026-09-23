using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Bootstrap;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class ExecutionGraphCapturedProjectionTests
{
    private static readonly string[] SchemaDocuments =
    [
        "cell-execution-testimony.schema.json",
        "edge-execution-testimony.schema.json",
        "execution-display-entry.schema.json",
        "execution-graph-captured.v1.schema.json",
        "semantic-primitives.schema.json"
    ];

    private static JsonSchemaContractValidator Validator(out KernelSchemaRegistry registry)
    {
        var documents = new List<JsonDocument>();
        var schemas = new List<KeyValuePair<string, JsonDocument>>();
        var aliases = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var name in SchemaDocuments)
        {
            var document = JsonDocument.Parse(File.ReadAllText(Path.Combine(
                RepositoryPaths.RepositoryRoot, "kernel", "schemas", name)));
            documents.Add(document);
            schemas.Add(new KeyValuePair<string, JsonDocument>(name, document));
            aliases[name] = name;
        }
        registry = new KernelSchemaRegistry(schemas, aliases);
        foreach (var document in documents) document.Dispose();
        return new JsonSchemaContractValidator(registry);
    }

    private static async Task<JsonObject> FixtureAsync(string name) =>
        JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", name)))!.AsObject();

    private static IReadOnlyDictionary<string, GraphProvider> CrossTargetProviders() =>
        new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["portable:cell:choose"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                input?.DeepClone(), input!["route"]!.GetValue<string>())),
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
        };

    [Fact]
    public async Task Cell_and_edge_testimony_validate_against_their_declared_schemas()
    {
        var fixture = await FixtureAsync("cross-target-selection.plan.v3.json");
        var scheduler = new SemanticExecutionGraphScheduler(
            (JsonObject)fixture["plan"]!.DeepClone(), CrossTargetProviders());

        var result = await scheduler.ExecuteAsync(fixture["input"]);

        var validator = Validator(out var registry);
        using (registry)
        {
            foreach (var item in result["cellTestimony"]!.AsArray())
            {
                using var instance = JsonDocument.Parse(item!.ToJsonString());
                await validator.AdmitAsync(
                    new ContractReference("cell-execution-testimony.v1", "cell-execution-testimony.schema.json"),
                    instance.RootElement);
            }
            foreach (var item in result["edgeTestimony"]!.AsArray())
            {
                using var instance = JsonDocument.Parse(item!.ToJsonString());
                await validator.AdmitAsync(
                    new ContractReference("edge-execution-testimony.v1", "edge-execution-testimony.schema.json"),
                    instance.RootElement);
            }
        }
        Assert.Equal(2, result["cellTestimony"]!.AsArray().Count);
        Assert.Single(result["edgeTestimony"]!.AsArray());
    }

    [Fact]
    public async Task Testimony_schema_admission_rejects_undeclared_shapes_and_null_group_id()
    {
        var fixture = await FixtureAsync("cross-target-selection.plan.v3.json");
        var scheduler = new SemanticExecutionGraphScheduler(
            (JsonObject)fixture["plan"]!.DeepClone(), CrossTargetProviders());
        var result = await scheduler.ExecuteAsync(fixture["input"]);

        var validator = Validator(out var registry);
        using (registry)
        {
            var cell = (JsonObject)result["cellTestimony"]!.AsArray()[0]!.DeepClone();
            cell["inputShape"] = new JsonObject { ["contractId"] = "unexpected.v1" };
            using var cellInstance = JsonDocument.Parse(cell.ToJsonString());
            await Assert.ThrowsAsync<ContractAdmissionException>(() => validator.AdmitAsync(
                new ContractReference("cell-execution-testimony.v1", "cell-execution-testimony.schema.json"),
                cellInstance.RootElement).AsTask());

            var edge = (JsonObject)result["edgeTestimony"]!.AsArray()[0]!.DeepClone();
            edge["groupId"] = null;
            using var edgeInstance = JsonDocument.Parse(edge.ToJsonString());
            await Assert.ThrowsAsync<ContractAdmissionException>(() => validator.AdmitAsync(
                new ContractReference("edge-execution-testimony.v1", "edge-execution-testimony.schema.json"),
                edgeInstance.RootElement).AsTask());
        }
    }

    [Fact]
    public async Task Cell_testimony_identity_matches_the_declared_plan_identity()
    {
        var fixture = await FixtureAsync("cross-target-selection.plan.v3.json");
        var plan = fixture["plan"]!.AsObject();
        var scheduler = new SemanticExecutionGraphScheduler((JsonObject)plan.DeepClone(), CrossTargetProviders());

        var result = await scheduler.ExecuteAsync(fixture["input"]);

        var graphId = plan["canonicalGraph"]!["graphId"]!.GetValue<string>();
        var canonical = plan["canonicalGraphDigest"]!.GetValue<string>();
        var realized = plan["realizedGraphDigest"]!.GetValue<string>();
        Assert.NotEmpty(result["cellTestimony"]!.AsArray());
        foreach (var item in result["cellTestimony"]!.AsArray())
        {
            Assert.Equal(graphId, item!["graphId"]!.GetValue<string>());
            Assert.Equal(canonical, item["canonicalGraphDigest"]!.GetValue<string>());
            Assert.Equal(realized, item["realizedGraphDigest"]!.GetValue<string>());
        }
        foreach (var item in result["edgeTestimony"]!.AsArray())
        {
            Assert.Equal(graphId, item!["graphId"]!.GetValue<string>());
            Assert.Equal(canonical, item["canonicalGraphDigest"]!.GetValue<string>());
        }
    }

    [Fact]
    public async Task Recurrence_cell_testimony_passes_the_declared_schema_check()
    {
        var fixture = await FixtureAsync("decomposed-recurrence-rejoin.plan.v3.json");
        var scheduler = new SemanticExecutionGraphScheduler(
            (JsonObject)fixture["plan"]!.DeepClone(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["portable:cell:scope-root"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone())),
                ["portable:cell:scope-loop"] = (input, _, _) =>
                {
                    var count = input!["count"]!.GetValue<int>();
                    return ValueTask.FromResult(new GraphProviderOutcome(
                        new JsonObject { ["count"] = count + 1 },
                        count == 0 ? "CONTINUE" : "STOP"));
                },
                ["portable:cell:scope-done"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    new JsonObject { ["findings"] = new JsonArray() })),
                ["portable:cell:scope-review"] = (_, _, _) => ValueTask.FromResult(new GraphProviderOutcome(
                    new JsonObject { ["review"] = "AGREE" })),
                ["portable:cell:scope-joined"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone()))
            });

        var result = await scheduler.ExecuteAsync(fixture["input"]);

        var validator = Validator(out var registry);
        using (registry)
        {
            foreach (var item in result["cellTestimony"]!.AsArray())
            {
                using var instance = JsonDocument.Parse(item!.ToJsonString());
                await validator.AdmitAsync(
                    new ContractReference("cell-execution-testimony.v1", "cell-execution-testimony.schema.json"),
                    instance.RootElement);
            }
            foreach (var item in result["edgeTestimony"]!.AsArray())
            {
                using var instance = JsonDocument.Parse(item!.ToJsonString());
                await validator.AdmitAsync(
                    new ContractReference("edge-execution-testimony.v1", "edge-execution-testimony.schema.json"),
                    instance.RootElement);
            }
        }
        Assert.NotEmpty(result["cellTestimony"]!.AsArray());
        Assert.NotEmpty(result["edgeTestimony"]!.AsArray());
    }

    [Fact]
    public async Task Realized_digest_reproduces_the_node_canonical_identity()
    {
        var fixture = await FixtureAsync("for-each-parity.plan.v3.json");
        var scheduler = new SemanticExecutionGraphScheduler(
            (JsonObject)fixture["plan"]!.DeepClone(),
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            {
                ["provider:parity.fold:body"] = ParityGraphProviders.FoldBody,
                ["provider:parity.compare"] = ParityGraphProviders.Compare
            });

        var result = await scheduler.ExecuteAsync(fixture["input"]);

        // The node normalizer computes this identity for the same plan and
        // overlay; the C# scheduler reproduces it byte-for-byte (the fixture's
        // plan.realizedGraphDigest field is stale for this fixture).
        const string realized = "sha256:3674471675e6c438c0d800d884a2a8bb20975f5387bd33cefd7ebec8d737bce2";
        Assert.NotEmpty(result["cellTestimony"]!.AsArray());
        Assert.All(result["cellTestimony"]!.AsArray(), item =>
            Assert.Equal(realized, item!["realizedGraphDigest"]!.GetValue<string>()));
    }

    [Fact]
    public async Task Projection_record_validates_against_the_declared_public_schema()
    {
        var fixture = await FixtureAsync("for-each-parity.plan.v3.json");
        var plan = fixture["plan"]!.AsObject();
        var record = SemanticExecutionGraphScheduler.PublicProjection(
            plan["canonicalGraph"]!.AsObject(), plan["canonicalGraphDigest"]!.GetValue<string>());

        var validator = Validator(out var registry);
        using (registry)
        {
            using var instance = JsonDocument.Parse(record.ToJsonString());
            await validator.AdmitAsync(
                new ContractReference("execution-graph-captured.v1", "execution-graph-captured.v1.schema.json"),
                instance.RootElement);
        }
        Assert.Equal(
            SemanticExecutionGraphScheduler.CapturedObservationType,
            record["observationType"]!.GetValue<string>());
        Assert.NotEmpty(record["cells"]!.AsArray());
        Assert.NotEmpty(record["edges"]!.AsArray());
    }

    [Fact]
    public void Projection_carries_only_the_declared_public_members()
    {
        const string digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:projection",
            ["cells"] = new JsonArray(
                new JsonObject
                {
                    ["cellId"] = "cell:scenario:projection",
                    ["semanticAddress"] = "projection/scenario/root",
                    ["altitude"] = "scenario",
                    ["parentCellId"] = null,
                    ["input"] = new JsonObject { ["portId"] = "cell:scenario:projection:input", ["contractId"] = "objective-request.v1" },
                    ["execution"] = new JsonObject
                    {
                        ["kind"] = "scenario",
                        ["authorityId"] = "root.v1",
                        ["authorityDigest"] = digest,
                        ["configuration"] = new JsonObject
                        {
                            ["binding"] = new JsonObject
                            {
                                ["storeLocator"] = "%LOCALAPPDATA%\\sfx\\vault",
                                ["credentialAuthorityId"] = "credential-authority:vault",
                                ["providerProfileId"] = "provider:yahoo",
                                ["implementationRef"] = "module://secret-provider"
                            }
                        }
                    },
                    ["outcome"] = new JsonObject
                    {
                        ["portId"] = "cell:scenario:projection:outcome",
                        ["contractId"] = "market-price-evidence.v1",
                        ["variants"] = new JsonArray("SUCCESS")
                    },
                    ["sourcePointers"] = new JsonArray("capability.authority.json#/scenario/root"),
                    ["sourceAuthorityDigests"] = new JsonArray(digest)
                },
                new JsonObject
                {
                    ["cellId"] = "cell:mechanic:invoke",
                    ["semanticAddress"] = "projection/scenario/root/operation/invoke",
                    ["altitude"] = "mechanic",
                    ["parentCellId"] = "cell:scenario:projection",
                    ["input"] = new JsonObject { ["portId"] = "cell:mechanic:invoke:input", ["contractId"] = "equity-request.v1" },
                    ["execution"] = new JsonObject
                    {
                        ["kind"] = "mechanic",
                        ["authorityId"] = "operation:sda-authority-transformation-port.v1",
                        ["authorityDigest"] = digest,
                        ["configuration"] = new JsonObject { ["input"] = "What is Broadcom's current market price?" }
                    },
                    ["outcome"] = new JsonObject
                    {
                        ["portId"] = "cell:mechanic:invoke:outcome",
                        ["contractId"] = "market-price-evidence.v1",
                        ["variants"] = new JsonArray("SUCCESS")
                    },
                    ["sourcePointers"] = new JsonArray("executionAuthorities/root/operations/0"),
                    ["sourceAuthorityDigests"] = new JsonArray(digest)
                }),
            ["edges"] = new JsonArray(new JsonObject
            {
                ["edgeId"] = "edge:root-invoke",
                ["kind"] = "sequence",
                ["from"] = new JsonObject { ["cellId"] = "cell:scenario:projection", ["portId"] = "cell:scenario:projection:outcome" },
                ["to"] = new JsonObject { ["cellId"] = "cell:mechanic:invoke", ["portId"] = "cell:mechanic:invoke:input" },
                ["edgeContractId"] = "equity-request.v1",
                ["authorityDigest"] = digest,
                ["bindingAuthorityId"] = "binding:edge:root-invoke",
                ["sourcePointers"] = new JsonArray("executionAuthorities/root/operations/0")
            })
        };

        var record = SemanticExecutionGraphScheduler.PublicProjection(graph, digest);
        var serialized = record.ToJsonString();
        foreach (var marker in new[]
                 {
                     "\"configuration\"", "\"binding\"", "storeLocator", "%LOCALAPPDATA%",
                     "credential", "providerProfileId", "implementationRef", "sourcePointers",
                     "What is Broadcom's current market price?"
                 })
            Assert.DoesNotContain(marker, serialized, StringComparison.OrdinalIgnoreCase);

        var cell = record["cells"]!.AsArray()[0]!.AsObject();
        Assert.Equal(
            ["altitude", "cellId", "kind", "parentCellId", "ports", "semanticAddress"],
            cell.Select(member => member.Key).OrderBy(key => key, StringComparer.Ordinal));
        Assert.Equal("scenario", cell["kind"]!.GetValue<string>());
        Assert.Null(cell["parentCellId"]);
        Assert.Equal(
            ["contractId", "portId"],
            cell["ports"]!["input"]!.AsObject().Select(member => member.Key).OrderBy(key => key, StringComparer.Ordinal));
        var edge = record["edges"]!.AsArray()[0]!.AsObject();
        Assert.Equal(
            ["edgeId", "from", "kind", "to"],
            edge.Select(member => member.Key).OrderBy(key => key, StringComparer.Ordinal));
        Assert.Null(edge["selectsVariant"]);
        Assert.Null(edge["groupId"]);
    }

    [Fact]
    public async Task Projection_record_survives_the_declared_observation_filter()
    {
        var fixture = await FixtureAsync("cross-target-selection.plan.v3.json");
        var plan = fixture["plan"]!.AsObject();
        var record = SemanticExecutionGraphScheduler.PublicProjection(
            plan["canonicalGraph"]!.AsObject(), plan["canonicalGraphDigest"]!.GetValue<string>());

        var filter = KernelObservation.CreateObservationFilter(new JsonObject
        {
            ["observationFields"] = new JsonArray("observationType", "graphId", "canonicalGraphDigest"),
            ["entryFields"] = new JsonArray("status", "text"),
            ["objectFields"] = new JsonObject
            {
                ["display"] = new JsonArray("entry"),
                ["providerEvidence"] = new JsonArray("reachedStage")
            }
        });
        var safe = filter(record);

        Assert.Equal(SemanticExecutionGraphScheduler.CapturedObservationType, safe["observationType"]!.GetValue<string>());
        Assert.Equal(record["graphId"]!.GetValue<string>(), safe["graphId"]!.GetValue<string>());
        Assert.Equal(record["canonicalGraphDigest"]!.GetValue<string>(), safe["canonicalGraphDigest"]!.GetValue<string>());
        Assert.Equal(record["cells"]!.AsArray().Count, safe["cells"]!.AsArray().Count);
        Assert.Equal(record["edges"]!.AsArray().Count, safe["edges"]!.AsArray().Count);
    }

    [Fact]
    public async Task Captured_projection_is_emitted_before_the_first_testimony()
    {
        var fixture = await FixtureAsync("cross-target-selection.plan.v3.json");
        var plan = (JsonObject)fixture["plan"]!.DeepClone();
        var observed = new List<JsonObject>();

        // A plan state without a compiled graph emits nothing.
        var empty = new List<JsonObject>();
        Assert.False(InvocationBoot.TryEmitExecutionGraphCaptured(new JsonObject { ["input"] = "uncompiled" }, empty.Add));
        Assert.Empty(empty);

        // The boot's capture step emits the projection; the scheduler then
        // streams testimony. The projection is the first observation event.
        Assert.True(InvocationBoot.TryEmitExecutionGraphCaptured(plan, observed.Add));
        var scheduler = new SemanticExecutionGraphScheduler(
            (JsonObject)plan.DeepClone(), CrossTargetProviders(), observationSink: observed.Add);
        await scheduler.ExecuteAsync(fixture["input"]);

        Assert.Equal(
            SemanticExecutionGraphScheduler.CapturedObservationType,
            observed[0]["observationType"]!.GetValue<string>());
        Assert.Equal("cell-execution-testimony.v1", observed[1]["testimonyType"]!.GetValue<string>());
    }
}
