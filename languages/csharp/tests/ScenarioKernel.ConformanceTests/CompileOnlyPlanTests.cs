using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class CompileOnlyPlanTests
{
    // The declared compile-only verb (sda-kernel-command-operations.v1): the stop is data on the
    // operation row (`stopWhen.stateMember`), interpreted by the carrier's StopWhen seam. No
    // request member, flag or verb branch decides it.
    private static JsonObject CompileVocabulary() => new()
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
    };

    private static JsonObject CompileEnvelope() => new()
    {
        ["deliveryType"] = "sfx-command-delivery.v1",
        ["operation"] = "capability compile",
        ["request"] = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "compile",
            ["subject"] = "say-hello-world"
        }
    };

    [Fact]
    public void The_declared_compile_verb_is_admitted_with_no_request_member()
    {
        var validated = CommandCarrier.Validate(CompileEnvelope(), CompileVocabulary(), DeclaredCompileHarness.CliInvocationContract());
        Assert.Equal("compile", validated["verb"]!.GetValue<string>());
        Assert.False(validated.ContainsKey("planOnly"));
    }

    [Fact]
    public void The_operator_surface_declares_the_compile_verb_and_no_plan_only_flag()
    {
        var help = KernelEntry.RenderHelp(CompileVocabulary());
        Assert.Contains("capability compile", help);
        Assert.DoesNotContain("--plan-only", help);
        Assert.DoesNotContain("plan-only", help);
    }
}
