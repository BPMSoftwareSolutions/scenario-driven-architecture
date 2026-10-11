using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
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

    [Fact]
    public async Task The_nested_session_invocation_forwards_the_declared_change_host_binding()
    {
        DeclaredChangeExecution executor = (_, _) => ValueTask.FromResult<JsonObject?>(
            new JsonObject { ["disposition"] = "COMMITTED" });
        DeclaredChangeExecution? forwarded = null;
        IReadOnlyList<string>? forwardedChain = null;
        var carrier = Carrier(["caller"], new KernelHostBindings { ExecuteDeclaredChange = executor }, withSession: true);
        var envelope = await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            Corpus.Value["configuration"]!.AsObject(),
            new JsonObject { ["capabilityId"] = "child", ["input"] = new JsonObject { ["greeting"] = "hello" } },
            null,
            carrier,
            CancellationToken.None,
            (request, passedCarrier, invocationChain, executeDeclaredChange, _) =>
            {
                Assert.Equal("child", request["subject"]!.GetValue<string>());
                Assert.Same(carrier, passedCarrier);
                forwarded = executeDeclaredChange;
                forwardedChain = invocationChain;
                return Task.FromResult(new JsonObject
                {
                    ["outcome"] = new JsonObject { ["result"] = new JsonObject { ["greeting"] = "hello" } }
                });
            });
        Assert.Same(executor, forwarded);
        Assert.Equal(new[] { "caller", "child" }, forwardedChain!);
        Assert.True(JsonNode.DeepEquals(envelope, new JsonObject
        {
            ["capabilityId"] = "child",
            ["disposition"] = "terminated",
            ["result"] = new JsonObject { ["greeting"] = "hello" }
        }));
    }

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

    private static CarrierContext Carrier(
        IEnumerable<string>? invocationChain = null,
        KernelHostBindings? host = null,
        bool withSession = false)
    {
        var dataAccess = DataAccess.CreateAsync(
            (statement, input, options) => Task.FromResult<JsonNode?>(new JsonObject { ["recordsets"] = new JsonArray() }),
            new JsonObject { ["reads"] = new JsonArray() }).GetAwaiter().GetResult();
        var carrier = new CarrierContext
        {
            SdaRoot = RepositoryPaths.RepositoryRoot,
            DataAccess = dataAccess,
            InvocationChain = invocationChain is null ? [] : [.. invocationChain],
            Host = host ?? KernelHostBindings.Empty
        };
        if (withSession)
        {
            carrier.ReadQuery = new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000);
            carrier.SessionEvidence = new ReadSessionEvidence();
        }
        return carrier;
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
