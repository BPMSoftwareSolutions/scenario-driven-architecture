using Avalonia.Controls;
using Avalonia.Headless.XUnit;

namespace ScenarioKernel.Avalonia.ConformanceTests;

public sealed class AuthorityStructuredSurfaceTests
{
    [AvaloniaFact]
    public void Plain_object_renders_a_key_value_grid()
    {
        var surface = new AuthorityStructuredSurface { Json = """{"status":"Completed","attempts":3}""", Intent = "plain" };

        Assert.IsType<Grid>(surface.Content);
    }

    [AvaloniaFact]
    public void Proof_intent_renders_execution_badges()
    {
        var surface = new AuthorityStructuredSurface
        {
            Json = """{"executions":[{"scenarioId":"scenario-a","disposition":"passed"}]}""",
            Intent = "proof"
        };

        Assert.IsType<WrapPanel>(surface.Content);
    }

    [AvaloniaFact]
    public void Empty_json_renders_placeholder_text()
    {
        var surface = new AuthorityStructuredSurface { Json = string.Empty };

        Assert.IsType<TextBlock>(surface.Content);
    }
}
