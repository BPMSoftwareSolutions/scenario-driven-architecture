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

    [Fact]
    public void Settlement_envelope_passes_through_reduce_and_join_unchanged()
    {
        var joinAuthority = JsonNode.Parse("""
            {"joinGroupId":"collect-pair","joinCellId":"cell:scenario:dispatch-pair-demo-join","requiredSlotIds":["a","c"]}
            """)!.AsObject();
        var dispatchAuthority = JsonNode.Parse("""{"dispatchAuthorityId":"dispatch-pair.v1"}""")!.AsObject();
        var state = new JsonObject
        {
            ["settlements"] = new JsonObject { ["a"] = null, ["c"] = null }
        };
        var branchA = new JsonObject
        {
            ["contractId"] = "dispatch-pair-leg-settlement.v1",
            ["payload"] = new JsonObject { ["disposition"] = "EQUITY_MARKET_PRICE_EVIDENCE_RESOLVED", ["payload"] = new JsonObject { ["observedPrice"] = 321.5 } }
        };
        var completionA = Completion("a", "execution:leg-a:1", branchA);
        var reduced = GraphDispatchPolicy.Reduce(dispatchAuthority, joinAuthority, completionA, state);
        Assert.Equal("SETTLED", reduced["status"]!.GetValue<string>());
        Assert.Equal("WAITING", reduced["join"]!["status"]!.GetValue<string>());
        var storedA = reduced["state"]!["settlements"]!["a"]!["outcomeEnvelope"]!.AsObject();
        Assert.Equal("dispatch-pair-leg-settlement.v1", storedA["contractId"]!.GetValue<string>());
        Assert.Equal(321.5, storedA["payload"]!["payload"]!["observedPrice"]!.GetValue<double>());

        var completionC = Completion("c", "execution:leg-c:1", new JsonObject
        {
            ["contractId"] = "dispatch-pair-leg-settlement.v1",
            ["payload"] = new JsonObject { ["contractId"] = "governed-http-exchange-evidence.v1", ["disposition"] = "completed" }
        });
        var settled = GraphDispatchPolicy.Reduce(dispatchAuthority, joinAuthority, completionC, reduced["state"]!.AsObject());
        Assert.Equal("ADMITTED", settled["join"]!["status"]!.GetValue<string>());
        var joined = settled["join"]!["settlements"]!.AsArray()
            .Select(item => (JsonObject)item!)
            .ToDictionary(item => item["slotId"]!.GetValue<string>(), item => item["settlement"]!);
        Assert.Equal("dispatch-pair-leg-settlement.v1", joined["a"]!["outcomeEnvelope"]!["contractId"]!.GetValue<string>());
        Assert.Equal("governed-http-exchange-evidence.v1", joined["c"]!["outcomeEnvelope"]!["payload"]!["contractId"]!.GetValue<string>());
    }

    [Fact]
    public void Settlement_envelope_is_bounded_and_referenced_over_the_bound()
    {
        var cell = new JsonObject { ["outcome"] = new JsonObject { ["contractId"] = "dispatch-pair-leg-settlement.v1" } };
        var small = SemanticExecutionGraphScheduler.SettlementOutcomeEnvelope(
            cell, new GraphProviderOutcome(new JsonObject { ["value"] = 1 }));
        Assert.Equal(1, small["payload"]!["value"]!.GetValue<int>());
        Assert.Null(small["payloadRef"]);

        var oversized = SemanticExecutionGraphScheduler.SettlementOutcomeEnvelope(
            cell, new GraphProviderOutcome(new JsonObject { ["blob"] = new string('x', SemanticExecutionGraphScheduler.SettlementOutcomePayloadByteBound + 1) }));
        Assert.Null(oversized["payload"]);
        Assert.StartsWith("sha256:", oversized["payloadRef"]!["digest"]!.GetValue<string>());
        Assert.True(oversized["payloadRef"]!["byteLength"]!.GetValue<int>() > SemanticExecutionGraphScheduler.SettlementOutcomePayloadByteBound);
    }

    private static JsonObject Completion(string slotId, string occurrenceId, JsonObject outcomeEnvelope) => new()
    {
        ["occurrenceId"] = occurrenceId,
        ["branchId"] = slotId,
        ["slotId"] = slotId,
        ["disposition"] = "completed",
        ["terminal"] = true,
        ["afterCancellation"] = false,
        ["outcomeEnvelope"] = outcomeEnvelope
    };
}
