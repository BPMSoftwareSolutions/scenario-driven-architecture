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
    public async Task Provider_boundary_compiles_the_same_graph()
    {
        var fixture = await LoadFixtureAsync();

        var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, fixture["sources"]!.AsObject());

        Assert.Equal(
            fixture["expectedGraphDigest"]!.GetValue<string>(),
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(compiled["graph"]!.AsObject()));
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
            ["authorityGraph"] = query["authorityGraph"]!.DeepClone()
        };

        var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, declared);

        Assert.Equal(
            "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb",
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(compiled["graph"]!.AsObject()));
        Assert.Equal(
            "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb",
            compiled["canonicalGraphDigest"]!.GetValue<string>());
    }

    private static async Task<JsonObject> LoadFixtureAsync()
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            "graph-compilation.sources.json");
        return JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
    }
}
