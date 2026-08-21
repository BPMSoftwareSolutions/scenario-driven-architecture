using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticTransformationEngineTests
{
    [Fact]
    public void IncludesSupportsCanonicalStringAndArrayContainers()
    {
        var engine = new SemanticTransformationEngine();
        var stringExpression = JsonNode.Parse("""
            {"op":"includes","in":{"op":"literal","value":"if (value)"},"value":{"op":"literal","value":"if ("}}
            """)!.AsObject();
        var arrayExpression = JsonNode.Parse("""
            {"op":"includes","in":{"op":"literal","value":["branch","throw"]},"value":{"op":"literal","value":"throw"}}
            """)!.AsObject();

        Assert.True(engine.Transform(stringExpression, new JsonObject())!.GetValue<bool>());
        Assert.True(engine.Transform(arrayExpression, new JsonObject())!.GetValue<bool>());
    }
}
