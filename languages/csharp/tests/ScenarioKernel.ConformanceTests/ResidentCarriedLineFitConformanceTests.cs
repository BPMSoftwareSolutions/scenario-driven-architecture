using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Resident delivery R7, as every kernel replays it
/// (conformance/corpus/resident-delivery/carried-line-fit.v1.json): an answer over the carried line is written without
/// its execution record, an observation record over it as its identifying members, and either keeps what it would
/// have written as byteLength. The resident output and the observation channel write through the same functions.
/// </summary>
public sealed class ResidentCarriedLineFitConformanceTests
{
    private static readonly Lazy<JsonObject> Corpus = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "resident-delivery", "carried-line-fit.v1.json")))!.AsObject());

    private static IEnumerable<JsonObject> Vectors(string set) => Corpus.Value[set]!.AsArray().Select(item => item!.AsObject());

    [Fact]
    public void The_carried_line_is_half_the_resident_line()
    {
        var carried = CarriedLineFit.CarriedLineBytes;
        Assert.Equal(Corpus.Value["carriedLineBytes"]!.GetValue<int>(), carried);
        Assert.Equal(ResidentDelivery.MaximumEnvelopeLineBytes / 2, carried);
    }

    [Fact]
    public void Answer_vectors_are_written_as_R7_shortens_them()
    {
        foreach (var vector in Vectors("answers"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var value = vector["value"]!.AsObject();
            Assert.True(vector["size"]!.GetValue<int>() == CarriedLineFit.Size(value), id);
            var written = CarriedLineFit.Answer(value.DeepClone().AsObject(), vector["bound"]!.GetValue<int>());
            Assert.True(JsonNode.DeepEquals(vector["expect"], written), id + ": " + written.ToJsonString());
        }
    }

    [Fact]
    public void Observation_vectors_are_written_as_R7_shortens_them()
    {
        foreach (var vector in Vectors("observations"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var value = vector["value"]!.AsObject();
            Assert.True(vector["size"]!.GetValue<int>() == CarriedLineFit.Size(value), id);
            var written = CarriedLineFit.Observation(value.DeepClone().AsObject(), vector["bound"]!.GetValue<int>());
            Assert.True(JsonNode.DeepEquals(vector["expect"], written), id + ": " + written.ToJsonString());
        }
    }

    private static string Filler(int bytes) => new('x', bytes);

    [Fact]
    public void The_resident_output_writes_an_oversized_answer_without_its_execution_record()
    {
        var answer = new JsonObject
        {
            ["disposition"] = "terminated",
            ["outcome"] = new JsonObject
            {
                ["result"] = new JsonObject
                {
                    ["disposition"] = "completed", ["outcome"] = new JsonObject { ["status"] = "VERIFIED" },
                    ["cellTestimony"] = new JsonArray(Filler(CarriedLineFit.CarriedLineBytes))
                }
            }
        };
        var writer = new StringWriter();
        new ResidentOutput(writer).Line("env-1", answer);
        var text = writer.ToString();
        Assert.EndsWith("\n", text);
        Assert.True(Encoding.UTF8.GetByteCount(text) < 1024, text.Length.ToString());
        var line = JsonNode.Parse(text)!.AsObject();
        Assert.Equal("env-1", line["envelopeId"]?.GetValue<string>());
        Assert.True(line["truncated"]!.GetValue<bool>());
        Assert.True(line["byteLength"]!.GetValue<int>() > CarriedLineFit.CarriedLineBytes);
        Assert.Equal("VERIFIED", line["outcome"]!["result"]!["outcome"]!["status"]!.GetValue<string>());
        Assert.Null(line["outcome"]!["result"]!["cellTestimony"]);
    }

    [Fact]
    public async Task The_channel_writes_an_oversized_record_as_its_identifying_members()
    {
        var writer = new StringWriter();
        var channel = new ObservationChannel(writer);
        Assert.True(channel.Record(new JsonObject
        {
            ["observationType"] = "cell.completed", ["cellId"] = "c1", ["payload"] = Filler(CarriedLineFit.CarriedLineBytes)
        }));
        Assert.True(await channel.DrainAsync());
        var text = writer.ToString();
        Assert.StartsWith("SFX_OBSERVATION ", text);
        var record = JsonNode.Parse(text["SFX_OBSERVATION ".Length..])!.AsObject();
        Assert.Equal("cell.completed", record["observationType"]!.GetValue<string>());
        Assert.Equal("c1", record["cellId"]!.GetValue<string>());
        Assert.True(record["truncated"]!.GetValue<bool>());
        Assert.True(record["byteLength"]!.GetValue<int>() > CarriedLineFit.CarriedLineBytes);
        Assert.Null(record["payload"]);
    }
}
