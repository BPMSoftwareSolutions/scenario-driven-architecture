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
        "execution-cell.schema.json",
        "execution-display-entry.schema.json",
        "execution-edge.schema.json",
        "execution-fact-envelope.v1.schema.json",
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

    // The same compiler-minted camelCase alphabet rides the compiled cells and
    // edges and both testimony streams: cell and edge identities, ports and
    // slots, execution ids composed from the cell id, iteration ids composed
    // from the recurrence authority, group ids and the selected edge ids. All of
    // them are projectionId; contract, authority and profile identities stay
    // semanticId.
    [Fact]
    public async Task Compiler_minted_camel_case_cells_edges_and_testimony_validate_against_their_declared_schemas()
    {
        var fixture = await FixtureAsync("graph-compilation-camelcase.sources.json");
        var graph = new SemanticExecutionGraphCompiler()
            .Compile(fixture["sources"]!.AsObject())["graph"]!.AsObject();
        var graphDigest = SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph);
        var providerBindings = new JsonArray(graph["requiredProviderSlots"]!.AsArray().Select(slot => (JsonNode)new JsonObject
        {
            ["slotId"] = slot!["slotId"]!.DeepClone(),
            ["cellId"] = slot["cellId"]!.DeepClone(),
            ["mechanicId"] = slot["mechanicId"]!.DeepClone(),
            ["providerProfileId"] = "provider:camelcase",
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
                ["overlayId"] = "overlay:graph:graph-compilation-camelcase:csharp",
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
                ["provider:camelcase"] = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider()
            });

        var result = await scheduler.ExecuteAsync(new JsonObject { ["credentialReference"] = "vault" });

        // The compiled record really carries camelCase in cells, edges and both
        // testimony streams: fragment cell ids, their ports and slots, the
        // collection recurrence's edge, group, iteration and execution ids.
        Assert.Contains(graph["cells"]!.AsArray(), cell => cell!["cellId"]!.GetValue<string>().Any(char.IsUpper));
        Assert.Contains(graph["edges"]!.AsArray(), edge => edge!["edgeId"]!.GetValue<string>().Any(char.IsUpper));
        Assert.Contains(result["cellTestimony"]!.AsArray(), entry =>
            entry!["cellExecutionId"]!.GetValue<string>().Any(char.IsUpper));
        Assert.Contains(result["cellTestimony"]!.AsArray(), entry =>
            entry!["selectedEdgeIds"]!.AsArray().Any(edgeId => edgeId!.GetValue<string>().Any(char.IsUpper)));
        Assert.Contains(result["cellTestimony"]!.AsArray(), entry =>
            entry!["iterationId"]?.GetValue<string>().Any(char.IsUpper) == true);
        Assert.Contains(result["edgeTestimony"]!.AsArray(), entry =>
            entry!["destinationCellId"]!.GetValue<string>().Any(char.IsUpper));

        var validator = Validator(out var registry);
        using (registry)
        {
            foreach (var cell in graph["cells"]!.AsArray())
            {
                using var instance = JsonDocument.Parse(cell!.ToJsonString());
                await validator.AdmitAsync(
                    new ContractReference("execution-cell.v1", "execution-cell.schema.json"),
                    instance.RootElement);
            }
            foreach (var edge in graph["edges"]!.AsArray())
            {
                using var instance = JsonDocument.Parse(edge!.ToJsonString());
                await validator.AdmitAsync(
                    new ContractReference("execution-edge.v1", "execution-edge.schema.json"),
                    instance.RootElement);
            }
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
    }
}
