using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphCompilerTests
{
    [Fact]
    public async Task Cross_target_graph_compilation_reproduces_the_canonical_graph_digest()
    {
        var fixture = await LoadFixtureAsync();
        var compiler = new SemanticExecutionGraphCompiler();

        var compiled = compiler.Compile(fixture["sources"]!.AsObject());
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal(fixture["expectedGraphDigest"]!.GetValue<string>(), SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
        Assert.Equal(fixture["expectedCellCount"]!.GetValue<int>(), graph["cells"]!.AsArray().Count);
        Assert.Equal(fixture["expectedEdgeCount"]!.GetValue<int>(), graph["edges"]!.AsArray().Count);
    }

    [Fact]
    public async Task Cross_target_graph_compilation_carries_declared_outcome_classifications()
    {
        var fixture = await LoadFixtureAsync("graph-compilation-classification.sources.json");
        var compiler = new SemanticExecutionGraphCompiler();

        var compiled = compiler.Compile(fixture["sources"]!.AsObject());
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal(fixture["expectedGraphDigest"]!.GetValue<string>(), SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
        Assert.Equal(fixture["expectedCellCount"]!.GetValue<int>(), graph["cells"]!.AsArray().Count);
        Assert.Equal(fixture["expectedEdgeCount"]!.GetValue<int>(), graph["edges"]!.AsArray().Count);

        var classified = graph["cells"]!.AsArray()
            .Select(cell => cell!.AsObject())
            .Where(cell => cell["outcome"]!["variantClassifications"] is JsonObject)
            .ToDictionary(cell => cell["cellId"]!.GetValue<string>(), cell => cell["outcome"]!["variantClassifications"]);
        Assert.Equal(2, classified.Count);
        Assert.True(JsonNode.DeepEquals(classified["cell:scenario:root"],
            new JsonObject { ["SUCCESS"] = "success", ["FAILURE"] = "failure" }));
        Assert.True(JsonNode.DeepEquals(classified["cell:mechanic:root.fold"],
            new JsonObject { ["SUCCESS"] = "success", ["FAILURE"] = "failure", ["CANCELLED"] = "failure" }));
    }

    [Fact]
    public async Task Provider_boundary_compiles_the_same_graph()
    {
        var fixture = await LoadFixtureAsync();

        var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, fixture["sources"]!.AsObject());

        Assert.Equal(
            fixture["expectedGraphDigest"]!.GetValue<string>(),
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(compiled["graph"]!.AsObject()));
    }

    [Fact]
    public void Compiler_inlines_a_referenced_transformation_into_the_operation_cell()
    {
        var expression = new JsonObject { ["op"] = "object", ["fields"] = new JsonObject { ["value"] = new JsonObject { ["op"] = "literal", ["value"] = 1 } } };
        var sources = new JsonObject
        {
            ["capability"] = new JsonObject { ["capabilityId"] = "referenced-transform", ["rootScenarioId"] = "root" },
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
                        new JsonObject { ["kind"] = "invoke-port", ["operationId"] = "root.op", ["cellId"] = "cell:mechanic:root.op", ["portId"] = "transform-port", ["providerSlotId"] = "slot:root.op" }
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
                        ["platformCapabilityId"] = "sda-authority-transformation-port.v1",
                        ["configuration"] = new JsonObject { ["transformationAuthorityRef"] = "semantic-transformation.authority.json", ["transformationId"] = "t.v1" }
                    }
                }
            },
            ["semanticTransformations"] = new JsonArray { new JsonObject { ["id"] = "t.v1", ["expression"] = expression.DeepClone() } }
        };

        var compiled = new SemanticExecutionGraphCompiler().Compile(sources);
        var graph = compiled["graph"]!.AsObject();
        var cell = graph["cells"]!.AsArray().Select(item => item!.AsObject()).Single(item => item["cellId"]!.GetValue<string>() == "cell:mechanic:root.op");

        Assert.True(JsonNode.DeepEquals(expression, cell["execution"]!["configuration"]!["binding"]!["configuration"]!["expression"]));
        Assert.Equal("sha256:9e029bdb8a66d4f055525e5d68cf7c40f15733819a66ee7ceb923e9b041dba65", SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
    }

    [Fact]
    public async Task Compilation_provider_accepts_a_declared_authority_document()
    {
        var queryPath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "examples",
            "generic-capability",
            "projected",
            "query",
            "conformance-query.json");
        var query = JsonNode.Parse(await File.ReadAllTextAsync(queryPath))!.AsObject();
        var declared = new JsonObject
        {
            ["capabilityId"] = query["capabilityId"]!.DeepClone(),
            ["authorityGraph"] = query["authorityGraph"]!.DeepClone(),
            ["input"] = new JsonObject { ["case"] = "alpha" }
        };

        var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, declared);

        Assert.Equal(
            "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb",
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(compiled["graph"]!.AsObject()));
        Assert.Equal(
            "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb",
            compiled["canonicalGraphDigest"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(compiled["graph"], compiled["canonicalGraph"]));
        Assert.True(JsonNode.DeepEquals(compiled["input"], new JsonObject { ["case"] = "alpha" }));
    }

    private static async Task<JsonObject> LoadFixtureAsync(string fixtureName = "graph-compilation.sources.json")
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            fixtureName);
        return JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
    }
}
