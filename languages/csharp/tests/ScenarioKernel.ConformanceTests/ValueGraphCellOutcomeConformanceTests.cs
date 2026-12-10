using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// How a value-graph cell answers its evaluated expression
/// (conformance/execution-graph/value-graph-cell-outcomes.v1.json, replayed by
/// every kernel): a null value is the cell's outcome and never a refusal; only a
/// literal with no value member is refused.
/// </summary>
public sealed class ValueGraphCellOutcomeConformanceTests
{
    private static JsonObject Fixture() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "value-graph-cell-outcomes.v1.json")))!.AsObject();

    public static IEnumerable<object[]> Cases() =>
        Fixture()["cases"]!.AsArray().Select(item => new object[] { item!["label"]!.GetValue<string>() });

    [Theory]
    [MemberData(nameof(Cases))]
    public async Task A_value_graph_cell_answers_its_expression(string label)
    {
        var declared = Fixture()["cases"]!.AsArray().OfType<JsonObject>().Single(item => item["label"]!.GetValue<string>() == label);
        var input = declared["input"]?.DeepClone();
        // A mechanic cell is configured with the expression itself and carries its input as the decomposition input.
        var mechanic = declared["cell"]?.GetValue<string>() == "mechanic";
        var context = new GraphExecutionContext(
            "graph:fixture", "cell:fixture", "cell-execution:fixture", "execution:fixture",
            "sda-semantic-value-graph-provider.v1",
            mechanic
                ? declared["expression"]!.DeepClone().AsObject()
                : new JsonObject { ["binding"] = new JsonObject { ["configuration"] = new JsonObject { ["expression"] = declared["expression"]!.DeepClone() } } },
            null, mechanic ? input?.DeepClone() : null, RootInput: input?.DeepClone());
        var provider = SemanticExecutionGraphMechanicProvider.CreateMechanicProvider();
        if (declared["outcome"]!["notAdmitted"] is JsonValue code)
        {
            // A refusal is the evaluator's refusal or the provider's own: any InvalidOperationException whose message is the code.
            var refused = await Assert.ThrowsAnyAsync<InvalidOperationException>(async () => await provider(input, context, CancellationToken.None));
            Assert.Equal(code.GetValue<string>(), refused.Message);
            return;
        }
        var answered = await provider(input, context, CancellationToken.None);
        Assert.True(JsonNode.DeepEquals(declared["outcome"]!["value"], answered.OutcomeValue),
            label + ": " + (answered.OutcomeValue?.ToJsonString() ?? "null"));
    }
}
