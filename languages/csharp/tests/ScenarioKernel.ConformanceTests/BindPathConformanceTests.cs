using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// conformance/execution-graph/mechanics/bind-path.v1 is the specification for
/// the bind-path mechanic. Every vector declares either the exact value or the
/// neutral refusal code, and the corpus rules that the source carrier is not
/// mutated; the real engine must reproduce both exactly.
/// </summary>
public sealed class BindPathConformanceTests
{
    private const string CorpusRelativePath = "conformance/execution-graph/mechanics/bind-path.v1";

    private static readonly Lazy<JsonObject> Corpus = new(() =>
    {
        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    private static JsonArray Vectors => Corpus.Value["vectors"]!.AsArray();

    public static TheoryData<string> VectorLabels()
    {
        var labels = new TheoryData<string>();
        foreach (var vector in Vectors)
            labels.Add(vector!["label"]!.GetValue<string>());
        return labels;
    }

    [Fact]
    public void Corpus_declares_the_mechanic_and_fourteen_vectors()
    {
        Assert.Equal("bind-path", Corpus.Value["mechanicId"]!.GetValue<string>());
        Assert.Equal(14, Vectors.Count);
    }

    [Theory]
    [MemberData(nameof(VectorLabels))]
    public void Vector_resolves_the_declared_outcome(string label)
    {
        var vector = Vectors.First(candidate => candidate!["label"]!.GetValue<string>() == label)!.AsObject();
        var expression = vector["expression"]!.AsObject();
        var scope = Bindings(vector["scope"]!.AsObject());
        var outcome = vector["outcome"]!.AsObject();
        var engine = new SemanticTransformationEngine();

        if (outcome.ContainsKey("notAdmitted"))
        {
            var refusal = Assert.Throws<SemanticTransformationRefusalException>(
                () => engine.TransformInScope(expression, scope));
            Assert.Equal(outcome["notAdmitted"]!.GetValue<string>(), refusal.Code);
            return;
        }

        var expected = outcome["value"];
        var actual = engine.TransformInScope(expression, scope);
        Assert.True(
            JsonNode.DeepEquals(expected, actual),
            $"{label}: expected {expected?.ToJsonString() ?? "null"}, observed {actual?.ToJsonString() ?? "null"}");
    }

    [Fact]
    public void Source_carrier_is_not_mutated()
    {
        var source = JsonNode.Parse("""{"a":{"b":1}}""")!.AsObject();
        var original = source.DeepClone();
        var expression = JsonNode.Parse("""
            {"op":"bind-path","from":"input","path":"a.b","value":{"op":"literal","value":2}}
            """)!.AsObject();

        var outcome = new SemanticTransformationEngine().TransformInScope(
            expression, new Dictionary<string, JsonNode?> { ["input"] = source });

        Assert.True(JsonNode.DeepEquals(JsonNode.Parse("""{"a":{"b":2}}"""), outcome));
        Assert.True(JsonNode.DeepEquals(original, source), "the source carrier is not mutated");
    }

    private static Dictionary<string, JsonNode?> Bindings(JsonObject scope)
    {
        var bindings = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
        foreach (var binding in scope) bindings[binding.Key] = binding.Value;
        return bindings;
    }
}
