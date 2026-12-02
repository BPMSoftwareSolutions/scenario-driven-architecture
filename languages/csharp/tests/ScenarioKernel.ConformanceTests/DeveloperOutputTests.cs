using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class DeveloperOutputTests
{
    [Fact]
    public void Compact_output_binding_defaults_on_and_only_zero_turns_it_off()
    {
        Assert.True(DeveloperOutput.CompactOutput(null));
        Assert.True(DeveloperOutput.CompactOutput(""));
        Assert.True(DeveloperOutput.CompactOutput("1"));
        Assert.True(DeveloperOutput.CompactOutput("true"));
        Assert.False(DeveloperOutput.CompactOutput("0"));
        Assert.False(DeveloperOutput.CompactOutput("false"));
    }

    [Fact]
    public async Task Operator_surface_has_no_evidence_flags_anymore()
    {
        var help = KernelEntry.RenderHelp(null);
        Assert.DoesNotContain("--evidence", help);
        Assert.DoesNotContain("--full ", help);
        Assert.Contains("declared scenario output", help);

        foreach (var removed in new[] { new[] { "--full", "capability", "observe", "x" }, new[] { "--evidence", "out.json", "capability", "observe", "x" } })
        {
            var output = new StringWriter();
            var error = new StringWriter();
            var code = await KernelEntry.RunKernelEntryAsync(removed, output, error, new StringReader(""));
            Assert.Equal(2, code);
            Assert.Equal("", output.ToString());
            Assert.Contains("USAGE_ERROR", error.ToString());
        }
    }
}
