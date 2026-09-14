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
