using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The O4 kernel observation signal projection conformance vector
/// (conformance/corpus/kernel/observation-signal-projection.v1.json) is the
/// specification for the declared signal projection applied by
/// <see cref="KernelObservation.CreateObservationFilter"/> after the O3 value
/// projections. Every vector runs through the real filter: a fresh instance per
/// input for filterLifetime "per-input" and one instance reused across the
/// vector's inputs in order for "per-invocation". A vector that declares a
/// refusal must fail filter construction with the declared code at authority
/// resolution, before any input is filtered; otherwise the emitted safe
/// observations are compared with the vector's expected outputs by JSON value
/// equality (member order and whitespace are not significant).
/// </summary>
public sealed class ObservationSignalProjectionConformanceTests
{
    private const string CorpusRelativePath = "conformance/corpus/kernel/observation-signal-projection.v1.json";

    private static readonly Lazy<JsonObject> Corpus = new(() =>
    {
        var path = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            CorpusRelativePath.Replace('/', Path.DirectorySeparatorChar));
        return JsonNode.Parse(File.ReadAllText(path))!.AsObject();
    });

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray())
            ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public void Vector_events_match_the_declared_outputs(string vectorId)
    {
        var vector = Corpus.Value["vectors"]!.AsArray()
            .First(item => item!["vectorId"]!.GetValue<string>() == vectorId)!.AsObject();
        var authority = Corpus.Value["authorities"]![vector["authorityRef"]!.GetValue<string>()]!;
        var inputs = vector["inputs"]!.AsArray();
        var expected = vector["expected"]!.AsArray();

        if (vector["refusal"] is JsonObject refusal)
        {
            var error = Assert.Throws<InvalidOperationException>(
                () => KernelObservation.CreateObservationFilter(authority));
            Assert.Equal(refusal["code"]!.GetValue<string>(), error.Message);
            Assert.Empty(expected);
            return;
        }

        Assert.Equal(inputs.Count, expected.Count);
        var outputs = new List<JsonObject>(inputs.Count);
        if (vector["filterLifetime"]!.GetValue<string>() == "per-invocation")
        {
            var filter = KernelObservation.CreateObservationFilter(authority);
            foreach (var input in inputs)
                outputs.Add(filter(IndependentInput(input)));
        }
        else
        {
            foreach (var input in inputs)
            {
                var filter = KernelObservation.CreateObservationFilter(authority);
                outputs.Add(filter(IndependentInput(input)));
            }
        }

        for (var index = 0; index < inputs.Count; index++)
        {
            var actual = JsonNode.Parse(outputs[index].ToJsonString());
            Assert.True(
                JsonNode.DeepEquals(expected[index], actual),
                $"{vectorId} event {index}: expected {expected[index]?.ToJsonString()} " +
                $"but emitted {actual?.ToJsonString()}");
        }
    }

    private static JsonObject IndependentInput(JsonNode? input) =>
        JsonNode.Parse(input!.ToJsonString())!.AsObject();
}
