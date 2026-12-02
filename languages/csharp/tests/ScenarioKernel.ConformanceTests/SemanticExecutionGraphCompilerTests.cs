using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The compilation boundary is conformance/suites/semantic-execution-graph-compile.v1.json,
/// run on every target. What stays here executes a compiled graph through the
/// scheduler with a native provider, which the suites reach once declared stub
/// providers land.
/// </summary>
public sealed class SemanticExecutionGraphCompilerTests
{
    [Fact]
    public async Task Compiled_for_each_runs_its_body_per_element()
    {
        const string digest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        var sources = new JsonObject
        {
            ["capability"] = new JsonObject { ["capabilityId"] = "compiled-for-each", ["rootScenarioId"] = "root" },
            ["authorityDigest"] = digest,
            ["scenarios"] = new JsonArray
            {
                new JsonObject
                {
                    ["scenarioId"] = "root",
                    ["input"] = new JsonObject { ["inputId"] = "root-input", ["contract"] = new JsonObject { ["contractId"] = "request.v1" } },
                    ["event"] = new JsonObject { ["eventId"] = "root-event", ["executionAuthorityId"] = "root.v1" },
                    ["outcome"] = new JsonObject { ["outcomeId"] = "root-outcome", ["contract"] = new JsonObject { ["contractId"] = "results.v1" }, ["terminal"] = true }
                }
            },
            ["transitions"] = new JsonArray(),
            ["executionAuthorities"] = new JsonArray
            {
                new JsonObject
                {
                    ["id"] = "root.v1",
                    ["owningScenarioId"] = "root",
                    ["operations"] = new JsonArray
                    {
                        new JsonObject
                        {
                            ["operationId"] = "root.fold",
                            ["cellId"] = "cell:mechanic:root.fold",
                            ["kind"] = "for-each",
                            ["collectionContractId"] = "cases.v1",
                            ["collectionValuePath"] = "/cases",
                            ["elementContractId"] = "case.v1",
                            ["bodyCapabilityId"] = "sda-memory-scenario-loader.v1",
                            ["maximumIterations"] = 3,
                            ["inputContractId"] = "request.v1",
                            ["outcomeContractId"] = "results.v1"
                        }
                    }
                }
            },
            ["interfaceAuthority"] = new JsonObject
            {
                ["interfaceAuthorityType"] = "consumer-interface-authority.v1",
                ["contractValidatorCapabilityId"] = "sda-fixture-contract-validator.v1",
                ["interfaces"] = new JsonArray(),
                ["portBindings"] = new JsonArray(),
                ["projectionBindings"] = new JsonArray()
            }
        };

        var compiled = new SemanticExecutionGraphCompiler().Compile(sources);
        var graph = compiled["graph"]!.AsObject();
        var graphDigest = SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph);
        var slotId = graph["requiredProviderSlots"]!.AsArray().OfType<JsonObject>()
            .Single(slot => slot["cellId"]!.GetValue<string>() == "cell:mechanic:root.fold")["slotId"]!.GetValue<string>();
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:compiled-for-each",
                ["graphId"] = graph["graphId"]!.GetValue<string>(),
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray
                {
                    new JsonObject
                    {
                        ["slotId"] = slotId,
                        ["cellId"] = "cell:mechanic:root.fold",
                        ["mechanicId"] = "sda-memory-scenario-loader.v1",
                        ["providerProfileId"] = "provider:fold-body",
                        ["providerProfileDigest"] = digest,
                        ["implementationRef"] = "test"
                    }
                },
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        var scheduler = new SemanticExecutionGraphScheduler(plan, new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
        {
            ["provider:fold-body"] = (input, _, _) => ValueTask.FromResult(new GraphProviderOutcome(new JsonObject
            {
                ["doubled"] = input!["value"]!.GetValue<int>() * 2
            }))
        });
        var result = await scheduler.ExecuteAsync(new JsonObject
        {
            ["cases"] = new JsonArray
            {
                new JsonObject { ["value"] = 1 },
                new JsonObject { ["value"] = 2 },
                new JsonObject { ["value"] = 3 }
            }
        }, "root:compiled-for-each");

        Assert.True(JsonNode.DeepEquals(new JsonArray
        {
            new JsonObject { ["doubled"] = 2 },
            new JsonObject { ["doubled"] = 4 },
            new JsonObject { ["doubled"] = 6 }
        }, result["outcome"]));
    }
}
