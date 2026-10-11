using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The shared request-named capability invocation corpus
/// (conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json)
/// is the specification for the native C# request-named provider: every declared
/// refusal vector raises the exact declared code before any authority read, and
/// every declared scenario-output vector resolves through
/// <see cref="KernelEntry.ScenarioOutput"/>. The vectors are language-neutral;
/// the Node and Python bindings run the same file.
/// </summary>
public sealed class RequestNamedCapabilityInvocationProviderTests
{
    private const string CorpusRelativePath =
        "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json";

    private static readonly Lazy<JsonObject> Corpus = new(() =>
    {
        var path = Path.Combine(RepositoryPaths.RepositoryRoot, CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static JsonArray Vectors => Corpus.Value["vectors"]!.AsArray();

    private static JsonObject Vector(string vectorId) =>
        Vectors.First(item => item!["vectorId"]!.GetValue<string>() == vectorId)!.AsObject();

    public static TheoryData<string> RefusalVectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Vectors)
            if (vector!["family"]!.GetValue<string>() == "refuse")
                ids.Add(vector["vectorId"]!.GetValue<string>());
        return ids;
    }

    public static TheoryData<string> ScenarioOutputVectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Vectors)
            if (vector!["family"]!.GetValue<string>() == "scenario-output")
                ids.Add(vector["vectorId"]!.GetValue<string>());
        return ids;
    }

    private static CarrierContext Carrier(IEnumerable<string>? invocationChain = null)
    {
        var dataAccess = DataAccess.CreateAsync(
            (statement, input, options) => Task.FromResult<JsonNode?>(new JsonObject { ["recordsets"] = new JsonArray() }),
            new JsonObject { ["reads"] = new JsonArray() }).GetAwaiter().GetResult();
        return new CarrierContext
        {
            SdaRoot = RepositoryPaths.RepositoryRoot,
            DataAccess = dataAccess,
            InvocationChain = invocationChain is null ? [] : [.. invocationChain]
        };
    }

    [Fact]
    public void Corpus_counts_match_the_declared_vectors()
    {
        var counts = Corpus.Value["counts"]!.AsObject();
        Assert.Equal(counts["total"]!.GetValue<int>(), Vectors.Count);
        var byFamily = Vectors
            .GroupBy(vector => vector!["family"]!.GetValue<string>())
            .ToDictionary(group => group.Key, group => group.Count(), StringComparer.Ordinal);
        foreach (var (family, count) in byFamily)
            Assert.Equal(counts[family]!.GetValue<int>(), count);
    }

    [Theory]
    [MemberData(nameof(RefusalVectorIds))]
    public async Task Refusal_vector_raises_the_declared_code(string vectorId)
    {
        var vector = Vector(vectorId);
        var invocationChain = (vector["invocationChain"] as JsonArray)?
            .Select(item => item!.GetValue<string>()) ?? null;
        var error = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
                vector["configuration"]!.AsObject(), vector["input"]?.DeepClone(), null, Carrier(invocationChain),
                CancellationToken.None));
        Assert.Equal(vector["expectedCode"]!.GetValue<string>(), error.Message);
    }

    [Theory]
    [MemberData(nameof(ScenarioOutputVectorIds))]
    public void Scenario_output_vector_resolves_the_declared_output(string vectorId)
    {
        var vector = Vector(vectorId);
        var output = KernelEntry.ScenarioOutput(vector["outcome"]!.AsObject());
        Assert.True(JsonNode.DeepEquals(output, vector["expectedOutput"]),
            $"{vectorId}: expected {vector["expectedOutput"]?.ToJsonString() ?? "null"} observed {output?.ToJsonString() ?? "null"}");
    }
}
