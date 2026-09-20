using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

public sealed class CommandTimelineTests
{
    [Theory]
    [InlineData("command-timing")]
    [InlineData("command-output")]
    public void Shared_output_decisions_and_digest_denial(string name)
    {
        var root = Path.Combine(RepositoryPaths.RepositoryRoot, "kernel/semantic-authority/consumer");
        var bundle = JsonNode.Parse(File.ReadAllText(Path.Combine(root, name + ".sej.bundle.v1.json")))!.AsObject();
        var authority = File.ReadAllBytes(Path.Combine(root, bundle["authorityRef"]!.GetValue<string>()));
        var profile = File.ReadAllBytes(Path.Combine(root, bundle["profileRef"]!.GetValue<string>()));
        var program = SemanticTransformationProgram.Load(authority, profile, bundle);
        var corpus = JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot, "conformance/corpus/sej/" + name + ".v1.json")))!;
        foreach (var vector in corpus["vectors"]!.AsArray())
        {
            if (vector!["refused"] is JsonValue refusal)
                Assert.Equal(refusal.GetValue<string>(), Assert.Throws<SemanticTransformationRefusalException>(
                    () => program.Execute(vector["entry"]!.GetValue<string>(), vector["input"])).Code);
            else Assert.True(JsonNode.DeepEquals(vector["expected"], program.Execute(vector["entry"]!.GetValue<string>(), vector["input"])), vector["id"]!.ToString());
        }
        Assert.Equal("SEJ_AUTHORITY_DIGEST_MISMATCH", Assert.Throws<SemanticTransformationRefusalException>(
            () => SemanticTransformationProgram.Load("{}"u8.ToArray(), profile, bundle)).Code);
        Assert.True(CommandTimeline.Enabled(["capability", "observe", "example"], false, false, false));
    }

    [Theory]
    [InlineData("summary", 1)]
    [InlineData("detail", 4)]
    [InlineData("quiet", 0)]
    public void Console_configuration_preserves_every_captured_span(string setting, int humanLines)
    {
        using var writer = new StringWriter();
        var timeline = new CommandTimeline(writer, false, setting: setting, capture: true);
        using (var root = timeline.Open("kernel-command"))
        {
            using (CommandTimeline.Begin("read")) { }
            root.Status = "completed";
        }
        var lines = writer.ToString().Split(Environment.NewLine, StringSplitOptions.RemoveEmptyEntries);
        Assert.Equal(4, lines.Count(x => x.StartsWith("SFX_TIMING ")));
        Assert.Equal(humanLines, lines.Count(x => x.StartsWith("TIMING ")));
        Assert.Equal(2, timeline.Snapshot().Count);
    }

    [Fact]
    public void Startup_nested_work_and_self_time_reconcile_without_double_counting()
    {
        double now = 0;
        using var writer = new StringWriter();
        var timeline = new CommandTimeline(writer, true, 20, () => now);
        using (var root = timeline.Open("kernel-command"))
        {
            root.IncludeStartup(); timeline.RecordStartup();
            now = 10;
            using (CommandTimeline.Begin("database-session"))
            {
                now = 15;
                using (CommandTimeline.Begin("database-connect")) now = 20;
                now = 40;
            }
            now = 100;
            root.Status = "completed";
        }
        var records = timeline.Snapshot().OfType<JsonObject>().ToArray();
        var rootRecord = records.Single(x => x["phase"]!.ToString() == "kernel-command");
        Assert.Equal(120, rootRecord["durationMilliseconds"]!.GetValue<double>());
        Assert.Equal(70, rootRecord["selfMilliseconds"]!.GetValue<double>());
        Assert.Equal(120, records.Sum(x => x["selfMilliseconds"]!.GetValue<double>()));
        Assert.Null(CommandTimeline.Begin("after-command"));
    }

    [Fact]
    public void Borrowed_sequence_sources_do_not_alias_input_or_relax_value_bounds()
    {
        var input = JsonNode.Parse("""{"rows":[{"id":1,"value":{"name":"original"}}]}""")!;
        var expression = JsonNode.Parse("""{"op":"find","from":{"op":"path","path":"rows"},"as":"row","where":{"op":"literal","value":true}}""")!.AsObject();
        var output = new SemanticTransformationEngine().Transform(expression, input)!;
        output["value"]!["name"] = "changed";
        Assert.Equal("original", input["rows"]![0]!["value"]!["name"]!.GetValue<string>());
        var profile = JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot, "kernel/semantic-authority/consumer/sej-pure-profile.v1.json")))!;
        profile["limits"]!["nodes"] = 3;
        var authority = new JsonObject { ["authorityType"] = "semantic-transformation-authority.v1", ["transformations"] = new JsonArray(new JsonObject { ["id"] = "select", ["expression"] = expression.DeepClone() }) };
        // Admission itself is bounded; use the shared corpus for the admitted
        // input/result cliffs as well. No borrow bypasses Inspect or Enter.
        Assert.Throws<SemanticTransformationRefusalException>(() => new SemanticTransformationProgram(authority, profile).Execute("select", input));
    }
}
