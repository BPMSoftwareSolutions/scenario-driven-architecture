using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Graph-v2 compilation: the compiler carries the dispatch declaration of v2
/// sources and keeps v1 sources on the v1 path. Admission and execution are
/// conformance/suites/graph-scheduler*.v1.json and graph-dispatch-admit.v1.json.
/// </summary>
public sealed class SemanticExecutionGraphDispatchAdmissionTests
{
    // ---- compilation pass-through ----

    [Fact]
    public void Compiler_v2_sources_emit_v2_and_copy_the_dispatch_declaration()
    {
        var sources = V2Sources();

        var compiled = new SemanticExecutionGraphCompiler().Compile(sources);
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal("sda-semantic-execution-graph.v2", graph["graphType"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(sources["requiredExecutionFeatures"], graph["requiredExecutionFeatures"]));
        Assert.Equal("causal-activation-order.v1", graph["readyArbitration"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(sources["executionBudget"], graph["executionBudget"]));
        Assert.True(JsonNode.DeepEquals(sources["dispatchAuthorities"], graph["dispatchAuthorities"]));

        var declared = (JsonObject)sources.DeepClone();
        declared["rootScenarioId"] = "root";
        var forwarded = SemanticExecutionGraphCompilationProvider.CompilationSources(new JsonObject
        {
            ["capabilityId"] = "dispatch-v2",
            ["authorityGraph"] = declared
        });
        foreach (var key in new[] { "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration" })
            Assert.True(JsonNode.DeepEquals(sources[key], forwarded[key]), key);
    }

    [Fact]
    public void Compiler_keeps_v1_sources_on_the_v1_path()
    {
        var sources = V1Sources();
        sources["dispatchAuthorities"] = ConcurrentPairAuthorities();

        var graph = new SemanticExecutionGraphCompiler().Compile(sources)["graph"]!.AsObject();

        Assert.Equal("sda-semantic-execution-graph.v1", graph["graphType"]!.GetValue<string>());
        Assert.Null(graph["dispatchAuthorities"]);
        Assert.Null(graph["requiredExecutionFeatures"]);
        Assert.Null(graph["readyArbitration"]);
        Assert.Null(graph["executionBudget"]);
    }

    // ---- fixtures ----

    private static string CorpusPath => Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "sej", "graph-dispatch.v1.json");

    // The graph-dispatch suite's vector, as the scheduler fixtures read it.
    private static JsonObject Vector(string id)
    {
        var step = JsonNode.Parse(File.ReadAllText(CorpusPath))!.AsObject()["vectors"]!.AsArray()
            .Select(item => item!.AsObject()).Single(item => item["vectorId"]!.GetValue<string>() == id)["steps"]![0]!.AsObject();
        return new JsonObject
        {
            ["id"] = id,
            ["entry"] = step["input"]!["entry"]!.DeepClone(),
            ["input"] = step["input"]!["input"]!.DeepClone(),
            ["expected"] = step["expected"]!["value"]?.DeepClone(),
            ["refused"] = step["expected"]!["refusal"]?.DeepClone()
        };
    }

    private static JsonArray AuthorityInput(JsonObject vector) =>
        (JsonArray)vector["input"]!["dispatchAuthorities"]!.DeepClone();

    private static JsonArray ConcurrentPairAuthorities() =>
        AuthorityInput(Vector("admits-concurrent-pair"));

    private static JsonObject V1Sources()
    {
        var sources = (JsonObject)V2Sources().DeepClone();
        sources.Remove("graphType");
        sources.Remove("requiredExecutionFeatures");
        sources.Remove("readyArbitration");
        sources.Remove("executionBudget");
        sources.Remove("dispatchAuthorities");
        return sources;
    }

    private static JsonObject V2Sources() => new()
    {
        ["graphType"] = "sda-semantic-execution-graph.v2",
        ["capability"] = new JsonObject { ["capabilityId"] = "dispatch-v2", ["rootScenarioId"] = "root" },
        ["requiredExecutionFeatures"] = new JsonArray("declared-concurrent-dispatch.v1"),
        ["readyArbitration"] = "causal-activation-order.v1",
        ["executionBudget"] = new JsonObject { ["maximumInFlightEffects"] = 2 },
        ["dispatchAuthorities"] = ConcurrentPairAuthorities(),
        ["scenarios"] = new JsonArray
        {
            new JsonObject
            {
                ["scenarioId"] = "root",
                ["input"] = new JsonObject { ["inputId"] = "in", ["contract"] = new JsonObject { ["contractId"] = "in.v1" } },
                ["event"] = new JsonObject { ["eventId"] = "event", ["executionAuthorityId"] = "root.v1" },
                ["outcome"] = new JsonObject { ["outcomeId"] = "out", ["contract"] = new JsonObject { ["contractId"] = "out.v1" }, ["terminal"] = true }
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
                        ["kind"] = "invoke-port",
                        ["operationId"] = "root.op",
                        ["cellId"] = "cell:root.op",
                        ["portId"] = "transform-port",
                        ["providerSlotId"] = "slot:root.op",
                        ["inputContractId"] = "in.v1",
                        ["outcomeContractId"] = "out.v1"
                    }
                }
            }
        },
        ["interfaceAuthority"] = new JsonObject
        {
            ["interfaceAuthorityType"] = "consumer-interface-authority.v1",
            ["portBindings"] = new JsonArray
            {
                new JsonObject
                {
                    ["portId"] = "transform-port",
                    ["platformCapabilityId"] = "sda-declarative-value-port.v1",
                    ["configuration"] = new JsonObject { ["outcome"] = new JsonObject { ["carrierType"] = "out.v1" } }
                }
            }
        }
    };
}
