using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class CompileOnlyPlanTests
{
    private static JsonObject ObserveVocabulary(bool observationAltitudes) => new()
    {
        ["operations"] = new JsonObject
        {
            ["capability observe"] = new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "observe",
                ["subject"] = true,
                ["execution"] = "invocation",
                ["observationAltitudes"] = observationAltitudes
            }
        }
    };

    private static JsonObject ObserveEnvelope(JsonNode? planOnly) => new()
    {
        ["deliveryType"] = "sfx-command-delivery.v1",
        ["operation"] = "capability observe",
        ["request"] = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "observe",
            ["subject"] = "say-hello-world",
            ["planOnly"] = planOnly
        }
    };

    [Fact]
    public void Plan_only_is_admitted_and_survives_request_validation()
    {
        var validated = CommandCarrier.Validate(ObserveEnvelope(true), ObserveVocabulary(true));
        Assert.True(validated["planOnly"]!.GetValue<bool>());
    }

    [Fact]
    public void Plan_only_is_not_applicable_outside_a_declared_observation_operation()
    {
        var refusal = Assert.Throws<DatabaseCommandRejectedException>(
            () => CommandCarrier.Validate(ObserveEnvelope(true), ObserveVocabulary(false)));
        Assert.Equal("OPTION_NOT_APPLICABLE", refusal.Message);
    }

    [Fact]
    public void Plan_only_must_be_true_when_present()
    {
        var refusal = Assert.Throws<DatabaseCommandRejectedException>(
            () => CommandCarrier.Validate(ObserveEnvelope(false), ObserveVocabulary(true)));
        Assert.Equal("OPTION_NOT_APPLICABLE", refusal.Message);
    }

    [Fact]
    public void The_operator_surface_declares_plan_only_as_a_compile_stop()
    {
        var help = KernelEntry.RenderHelp(ObserveVocabulary(true));
        Assert.Contains("--plan-only", help);
        Assert.Contains("Compile the capability's circuit and stop before execution", help);
        Assert.Contains("no provider runs", help);
    }
}
