using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

public sealed class DeveloperOutputTests
{
    private static byte[] Bytes(string path) => File.ReadAllBytes(Path.Combine(RepositoryPaths.RepositoryRoot, path));
    private static JsonNode Read(string path) => JsonNode.Parse(Bytes(path), documentOptions: new JsonDocumentOptions { MaxDepth = 256 })!;

    [Fact]
    public void Command_output_corpus_resolves_in_the_csharp_binding()
    {
        const string root = "kernel/semantic-authority/consumer/";
        var bundle = Read(root + "command-output.sej.bundle.v1.json").AsObject();
        var program = SemanticTransformationProgram.Load(
            Bytes(root + bundle["authorityRef"]!.GetValue<string>()),
            Bytes(root + bundle["profileRef"]!.GetValue<string>()), bundle);
        foreach (var vector in Read("conformance/corpus/sej/command-output.v1.json")["vectors"]!.AsArray())
        {
            var id = vector!["id"]!.GetValue<string>();
            var entry = vector["entry"]!.GetValue<string>();
            if (vector["refused"] is not null)
                Assert.Equal(vector["refused"]!.GetValue<string>(),
                    Assert.Throws<SemanticTransformationRefusalException>(() => program.Execute(entry, vector["input"])).Code);
            else
                Assert.True(
                    SemanticTransformationEngine.CanonicalJson(program.Execute(entry, vector["input"]))
                        == SemanticTransformationEngine.CanonicalJson(vector["expected"]),
                    id + ": " + program.Execute(entry, vector["input"])?.ToJsonString());
        }
    }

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

    [Fact]
    public void Scenario_output_is_exactly_the_declared_outcome_contract_document()
    {
        var result = Envelope(terminal: new JsonObject
        {
            ["contractId"] = "dispatch-pair-result.v1",
            ["disposition"] = "DISPATCH_PAIR_RESOLVED",
            ["payload"] = new JsonObject
            {
                ["price"] = 321.5,
                ["currency"] = "USD",
                ["priceReason"] = null,
                ["company"] = new JsonObject { ["fixture"] = "delay", ["ms"] = 400 },
                ["companyReason"] = null
            }
        });
        var output = KernelEntry.ScenarioOutput(result)!.AsObject();
        Assert.Equal(["contractId", "disposition", "payload"], output.Select(field => field.Key));
        Assert.Equal("dispatch-pair-result.v1", output["contractId"]!.GetValue<string>());
        Assert.Equal(321.5, output["payload"]!["price"]!.GetValue<double>());
        var compact = output.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        Assert.DoesNotContain("\n", compact);
        Assert.DoesNotContain("\"evidence\"", compact);
        Assert.DoesNotContain("\"executions\"", compact);
        Assert.DoesNotContain("\"observations\"", compact);
        Assert.DoesNotContain("\"overlay\"", compact);
        Assert.DoesNotContain("\"story\"", compact);
        Assert.DoesNotContain("\"observedPathDigest\"", compact);
        Assert.DoesNotContain("\"cellTestimony\"", compact);
        Assert.DoesNotContain("\"edgeTestimony\"", compact);
        Assert.DoesNotContain("\"timings\"", compact);
        Assert.DoesNotContain("sha256:", compact);
    }

    [Fact]
    public void Scenario_output_stays_the_terminal_outcome_when_testimony_carries_shapes()
    {
        var result = Envelope(new JsonObject
        {
            ["contractId"] = "agent-route.v1",
            ["disposition"] = "ADMITTED",
            ["payload"] = new JsonObject { ["capabilityId"] = "compose-resolve-equity-market-price-evidence" }
        });
        var execution = result["result"]!.AsObject();
        execution["cellTestimony"] = new JsonArray(new JsonObject
        {
            ["testimonyType"] = "cell-execution-testimony.v1",
            ["cellId"] = "cell:scenario:obtain-governed-model-response",
            ["cellAltitude"] = "scenario",
            ["inputShape"] = new JsonObject
            {
                ["contractId"] = "model-request.v1",
                ["payload"] = new JsonObject { ["prompt"] = "propose" }
            },
            ["outcomeShape"] = new JsonObject
            {
                ["contractId"] = "model-response.v1",
                ["payloadRef"] = new JsonObject { ["digest"] = "sha256:" + new string('a', 64), ["byteLength"] = 9000 }
            },
            ["requestShape"] = new JsonObject { ["method"] = "POST", ["host"] = "models.example.test" },
            ["responseShape"] = new JsonObject { ["status"] = 200 }
        });

        var output = KernelEntry.ScenarioOutput(result)!.AsObject();
        var compact = output.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        Assert.Equal(["contractId", "disposition", "payload"], output.Select(field => field.Key));
        Assert.Equal("agent-route.v1", output["contractId"]!.GetValue<string>());
        Assert.DoesNotContain("\"cellTestimony\"", compact);
        Assert.DoesNotContain("\"inputShape\"", compact);
        Assert.DoesNotContain("\"outcomeShape\"", compact);
        Assert.DoesNotContain("\"requestShape\"", compact);
        Assert.DoesNotContain("\"responseShape\"", compact);
        Assert.DoesNotContain("sha256:", compact);
    }

    [Fact]
    public void Scenario_output_of_a_non_scheduler_carrier_is_the_declared_value()
    {
        var read = new JsonObject
        {
            ["result"] = new JsonObject { ["contractId"] = "read-result.v1", ["payload"] = new JsonObject { ["rows"] = new JsonArray() } }
        };
        var output = KernelEntry.ScenarioOutput(read)!.AsObject();
        Assert.Equal("read-result.v1", output["contractId"]!.GetValue<string>());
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

    private static JsonObject Envelope(JsonObject terminal) => new()
    {
        ["capabilityId"] = "dispatch-pair-demo",
        ["scenarioId"] = "dispatch-pair-demo",
        ["result"] = new JsonObject
        {
            ["disposition"] = "completed",
            ["outcome"] = terminal,
            ["outcomeVariant"] = "COMPLETED",
            ["observedPathDigest"] = "sha256:0123456789abcdef",
            ["cellTestimony"] = new JsonArray(),
            ["edgeTestimony"] = new JsonArray()
        },
        ["executions"] = new JsonArray(),
        ["observations"] = new JsonArray(),
        ["evidence"] = new JsonObject { ["timings"] = new JsonObject { ["unit"] = "milliseconds" } },
        ["observedPathDigest"] = "sha256:0123456789abcdef"
    };
}
