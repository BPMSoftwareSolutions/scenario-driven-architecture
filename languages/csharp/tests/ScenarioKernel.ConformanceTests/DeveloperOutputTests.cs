using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class DeveloperOutputTests
{
    // The compact binding is the conformance suite developer-compact-output.v1;
    // the retired --full and --evidence flags are usage refusals of
    // kernel-entry.v1. Help is each kernel's own option surface, so its text is
    // held here: the declared rows render from the vocabulary, the retired
    // flags and the plan-only form are gone.
    [Fact]
    public void Operator_surface_has_no_evidence_flags_and_declares_the_compile_verb()
    {
        var help = KernelEntry.RenderHelp(null);
        Assert.DoesNotContain("--evidence", help);
        Assert.DoesNotContain("--full ", help);
        Assert.Contains("declared scenario output", help);

        var compile = KernelEntry.RenderHelp(new JsonObject
        {
            ["operations"] = new JsonObject
            {
                ["compile"] = new JsonObject
                {
                    ["object"] = "capability",
                    ["verb"] = "compile",
                    ["subject"] = true,
                    ["execution"] = "invocation",
                    ["subjectField"] = "capabilityId",
                    ["stopWhen"] = new JsonObject { ["stateMember"] = "canonicalGraph" }
                }
            }
        });
        Assert.Contains("capability compile", compile);
        Assert.DoesNotContain("plan-only", compile);
    }
}
