using System.IO.Compression;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;
using static ScenarioKernel.ConformanceTests.DeclaredCompileHarness;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// P0 (graph-symbol determinism; foundations plan section 1 law 4, rulings
/// DP0-a and DP0-b): one pinned canonical graph yields one graph-local symbol
/// table and one tableDigest on every host and for every invocation input.
/// Driven entirely by conformance/execution-graph/graph-symbol-table.v1.json;
/// the rule is kernel/schemas/graph-symbol-table.v1.schema.json#/$defs/derivation.
/// Compiled sources switch hosts through the U3 seam, which mutates process
/// environment, so the class joins the non-parallel host-invariance collection.
/// </summary>
[Collection(CanonicalGraphHostInvarianceTests.CollectionName)]
public sealed class GraphSymbolTableTests
{
    private const string VectorRef = "conformance/execution-graph/graph-symbol-table.v1.json";
    private const string Target = "csharp";
    private static readonly string[] TableNames = ["cells", "edges", "ports", "groups"];

    public static TheoryData<string> Vectors => VectorIds("vectors");

    public static TheoryData<string> Refusals => VectorIds("refusals");

    [Theory]
    [MemberData(nameof(Vectors))]
    public async Task Vector_derives_one_declared_table(string vectorId)
    {
        var conformance = LoadJson(VectorRef);
        var vector = Entry(conformance, "vectors", vectorId);
        var expected = vector["expected"]!.AsObject();
        var pin = expected["canonicalGraphDigest"]!.GetValue<string>();

        var projections = await ProjectionsAsync(conformance, vector["source"]!.AsObject(), pin);
        Assert.NotEmpty(projections);
        var derivations = projections
            .Select(projection => (Projection: projection, Derived: GraphSymbolTable.Derive(projection, pin)))
            .ToList();

        // One pinned graph, one tableDigest: on every host, for every invocation input.
        Assert.Single(derivations
            .Select(derivation => derivation.Derived["tableDigest"]!.GetValue<string>())
            .Distinct(StringComparer.Ordinal));
        foreach (var (projection, derived) in derivations)
            AssertExpected(expected, pin, projection, derived);
    }

    [Theory]
    [MemberData(nameof(Refusals))]
    public void Refusal_vector_refuses_with_declared_message(string vectorId)
    {
        var conformance = LoadJson(VectorRef);
        var refusal = Entry(conformance, "refusals", vectorId);
        var input = refusal["input"]!.AsObject();
        var projection = InlineProjection(conformance, input["projectionRef"]!.GetValue<string>());
        // An absent pin is the language's null.
        var pin = input["canonicalGraphDigest"]?.GetValue<string>();
        var expected = refusal["expected"]!.AsObject();

        var error = Assert.Throws<InvalidOperationException>(() => GraphSymbolTable.Derive(projection, pin));

        Assert.Equal(expected["message"]!.GetValue<string>(), error.Message);
        Assert.StartsWith(expected["code"]!.GetValue<string>(), error.Message, StringComparison.Ordinal);
    }

    private static void AssertExpected(JsonObject expected, string pin, JsonObject projection, JsonObject derived)
    {
        var table = derived["table"]!.AsObject();
        Assert.Equal(expected["tableDigest"]!.GetValue<string>(), derived["tableDigest"]!.GetValue<string>());
        Assert.Equal(pin, table["canonicalGraphDigest"]!.GetValue<string>());

        var counts = expected["counts"]!.AsObject();
        foreach (var name in TableNames)
            Assert.Equal(counts[name]!.GetValue<int>(), table[name]!.AsArray().Count);

        if (expected["table"] is JsonObject expectedTable)
        {
            foreach (var name in TableNames)
                Assert.Equal(Strings(expectedTable[name]!), Strings(table[name]!));
            Assert.True(JsonNode.DeepEquals(expectedTable, table), "The derived table differs from expected.table.");
        }

        foreach (var assertion in Items(expected["index"]))
            Assert.Equal(assertion["identity"]!.GetValue<string>(),
                Strings(table[assertion["table"]!.GetValue<string>()]!)[assertion["index"]!.GetValue<int>()]);

        foreach (var assertion in Items(expected["ports"]))
        {
            var cellId = assertion["cellId"]!.GetValue<string>();
            var portId = assertion["portId"]!.GetValue<string>();
            Assert.Equal(cellId, Strings(table["cells"]!)[assertion["cellIndex"]!.GetValue<int>()]);
            Assert.Equal(portId, Strings(table["ports"]!)[assertion["portIndex"]!.GetValue<int>()]);
            var cell = projection["cells"]!.AsArray().OfType<JsonObject>()
                .Single(item => item["cellId"]!.GetValue<string>() == cellId);
            Assert.Equal(portId, cell["ports"]![assertion["direction"]!.GetValue<string>()]!["portId"]!.GetValue<string>());
        }

        foreach (var assertion in Items(expected["groupLinks"]))
        {
            var edgeId = assertion["edgeId"]!.GetValue<string>();
            var groupId = assertion["groupId"]!.GetValue<string>();
            Assert.Equal(edgeId, Strings(table["edges"]!)[assertion["edgeIndex"]!.GetValue<int>()]);
            Assert.Equal(groupId, Strings(table["groups"]!)[assertion["groupIndex"]!.GetValue<int>()]);
            var edge = projection["edges"]!.AsArray().OfType<JsonObject>()
                .Single(item => item["edgeId"]!.GetValue<string>() == edgeId);
            Assert.Equal(groupId, edge["groupId"]!.GetValue<string>());
        }

        // Arrival (collation) order is never index order (DP0-b).
        var arrival = ArrivalOrder(projection);
        if (expected["positionsDiffering"] is JsonObject differing)
            foreach (var name in TableNames)
            {
                var entries = Strings(table[name]!);
                Assert.Equal(entries.Count, arrival[name].Count);
                Assert.Equal(differing[name]!.GetValue<int>(),
                    entries.Where((identity, position) => !string.Equals(identity, arrival[name][position], StringComparison.Ordinal)).Count());
            }
        foreach (var difference in Items(expected["arrivalDifferences"]))
        {
            var name = difference["table"]!.GetValue<string>();
            var identity = difference["identity"]!.GetValue<string>();
            Assert.Equal(identity, arrival[name][difference["arrivalIndex"]!.GetValue<int>()]);
            Assert.Equal(identity, Strings(table[name]!)[difference["tableIndex"]!.GetValue<int>()]);
        }
    }

    // Arrival order per table, as schema #/$defs/derivation step 3 takes
    // identities: cells and edges as listed; ports cell by cell, input before
    // outcome; groups edge by edge where a link is present, repeats skipped.
    private static Dictionary<string, List<string>> ArrivalOrder(JsonObject projection)
    {
        var cells = projection["cells"]!.AsArray().OfType<JsonObject>().ToList();
        var edges = projection["edges"]!.AsArray().OfType<JsonObject>().ToList();
        var groups = new List<string>();
        foreach (var edge in edges)
            if (edge["groupId"]?.GetValue<string>() is { } groupId && !groups.Contains(groupId, StringComparer.Ordinal))
                groups.Add(groupId);
        return new Dictionary<string, List<string>>(StringComparer.Ordinal)
        {
            ["cells"] = cells.Select(cell => cell["cellId"]!.GetValue<string>()).ToList(),
            ["edges"] = edges.Select(edge => edge["edgeId"]!.GetValue<string>()).ToList(),
            ["ports"] = cells.SelectMany(cell => new[]
            {
                cell["ports"]!["input"]!["portId"]!.GetValue<string>(),
                cell["ports"]!["outcome"]!["portId"]!.GetValue<string>()
            }).ToList(),
            ["groups"] = groups
        };
    }

    private static async Task<IReadOnlyList<JsonObject>> ProjectionsAsync(JsonObject conformance, JsonObject source, string pin)
    {
        switch (source["kind"]!.GetValue<string>())
        {
            case "compiled":
                return await CompiledProjectionsAsync(conformance, source);
            case "corpus":
                return [CorpusProjection(conformance, source, pin)];
            case "inline":
                return [InlineProjection(conformance, source["projectionRef"]!.GetValue<string>())];
            default:
                throw new InvalidOperationException("GRAPH_SYMBOL_TABLE_SOURCE_KIND_NOT_DECLARED:" + source["kind"]);
        }
    }

    // compiledSource: the declared compile-only command on each host (U3 seam
    // and hostEnvironments), once per invocation input; outcome.result is the
    // execution-graph-captured.v1 projection.
    private static async Task<IReadOnlyList<JsonObject>> CompiledProjectionsAsync(JsonObject conformance, JsonObject source)
    {
        var sources = LoadJson(FixtureRef(conformance, source["fixture"]!.GetValue<string>()))["sources"]!.AsObject();
        var hostEnvironments = LoadJson(FixtureRef(conformance, "hostInvariance"))["hostEnvironments"]!.AsArray()
            .OfType<JsonObject>().ToList();
        var inputs = source["invocationInputs"] is JsonArray declared
            ? declared.Select(input => input).ToList()
            : [null];
        var vocabulary = CompileVocabulary();

        var projections = new List<JsonObject>();
        foreach (var hostId in Strings(source["hosts"]!))
        {
            var host = hostEnvironments.Single(item => item["hostId"]!.GetValue<string>() == hostId);
            foreach (var input in inputs)
            {
                var result = await RunCompileCommandAsync((JsonObject)sources.DeepClone(), host, input, vocabulary);
                projections.Add((JsonObject)result["outcome"]!["result"]!);
            }
        }
        Assert.Equal(Strings(source["hosts"]!).Count * inputs.Count, projections.Count);
        return projections;
    }

    // corpusSource: the corpus carries the canonical graph under its pin. The
    // pin and its recomputation are asserted, then the existing captured-graph
    // builder makes the projection.
    private static JsonObject CorpusProjection(JsonObject conformance, JsonObject source, string pin)
    {
        var path = Path.Combine(RepositoryPaths.RepositoryRoot,
            FixtureRef(conformance, source["fixture"]!.GetValue<string>()).Replace('/', Path.DirectorySeparatorChar));
        JsonNode corpus;
        using (var stream = new GZipStream(File.OpenRead(path), CompressionMode.Decompress))
            corpus = JsonNode.Parse(stream)!;
        var pinned = At(corpus, source["canonicalGraphDigestPath"]!.GetValue<string>()).GetValue<string>();
        var graph = At(corpus, source["graphPath"]!.GetValue<string>()).AsObject();
        Assert.Equal(pin, pinned);
        Assert.Equal(pin, SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
        return SemanticExecutionGraphScheduler.PublicProjection(graph, pinned);
    }

    private static JsonObject InlineProjection(JsonObject conformance, string projectionRef) =>
        (JsonObject)conformance["inlineProjections"]![projectionRef]!.DeepClone();

    private static JsonNode At(JsonNode root, string dottedPath) =>
        dottedPath.Split('.').Aggregate(root, (node, member) => node[member]
            ?? throw new InvalidOperationException("GRAPH_SYMBOL_TABLE_CORPUS_PATH_ABSENT:" + dottedPath));

    private static TheoryData<string> VectorIds(string section)
    {
        var data = new TheoryData<string>();
        foreach (var entry in LoadJson(VectorRef)[section]!.AsArray().OfType<JsonObject>())
            if (Strings(entry["targets"]!).Contains(Target, StringComparer.Ordinal))
                data.Add(entry["vectorId"]!.GetValue<string>());
        return data;
    }

    private static JsonObject Entry(JsonObject conformance, string section, string vectorId) =>
        conformance[section]!.AsArray().OfType<JsonObject>()
            .Single(item => item["vectorId"]!.GetValue<string>() == vectorId);

    private static string FixtureRef(JsonObject conformance, string member) =>
        conformance["fixtureRefs"]![member]!.GetValue<string>();

    private static IEnumerable<JsonObject> Items(JsonNode? node) =>
        node is JsonArray array ? array.OfType<JsonObject>() : [];

    private static List<string> Strings(JsonNode node) =>
        node.AsArray().Select(item => item!.GetValue<string>()).ToList();

    private static JsonObject LoadJson(string relativePath) =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, relativePath.Replace('/', Path.DirectorySeparatorChar))))!.AsObject();
}
