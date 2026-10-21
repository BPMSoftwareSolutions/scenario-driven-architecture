using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.ConformanceTests;

public sealed class SemanticExecutionGraphCompilerTests
{
    [Fact]
    public async Task Cross_target_graph_compilation_reproduces_the_canonical_graph_digest()
    {
        var fixture = await LoadFixtureAsync();
        var compiler = new SemanticExecutionGraphCompiler();

        var compiled = compiler.Compile(fixture["sources"]!.AsObject());
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal(fixture["expectedGraphDigest"]!.GetValue<string>(), SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
        Assert.Equal(fixture["expectedCellCount"]!.GetValue<int>(), graph["cells"]!.AsArray().Count);
        Assert.Equal(fixture["expectedEdgeCount"]!.GetValue<int>(), graph["edges"]!.AsArray().Count);

        var fold = graph["cells"]!.AsArray().OfType<JsonObject>()
            .Single(cell => cell["cellId"]!.GetValue<string>() == "cell:mechanic:root.fold");
        Assert.Equal("operation:for-each", fold["execution"]!["authorityId"]!.GetValue<string>());
        var foldSlot = graph["requiredProviderSlots"]!.AsArray().OfType<JsonObject>()
            .Single(slot => slot["cellId"]!.GetValue<string>() == "cell:mechanic:root.fold");
        Assert.Equal("sda-memory-scenario-loader.v1", foldSlot["mechanicId"]!.GetValue<string>());
    }

    [Fact]
    public async Task Compiled_for_each_carries_the_fold_authority_and_runs_per_element()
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
        var fold = graph["cells"]!.AsArray().OfType<JsonObject>()
            .Single(cell => cell["cellId"]!.GetValue<string>() == "cell:mechanic:root.fold");
        Assert.Equal("operation:for-each", fold["execution"]!["authorityId"]!.GetValue<string>());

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

    [Fact]
    public async Task Root_scope_compilation_matches_the_shared_fixture()
    {
        var fixture = await LoadFixtureAsync("graph-compilation-root-scope.sources.json");
        var compiler = new SemanticExecutionGraphCompiler();

        var compiled = compiler.Compile(fixture["sources"]!.AsObject());
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal(fixture["expectedGraphDigest"]!.GetValue<string>(), SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
        Assert.Equal(fixture["expectedCellCount"]!.GetValue<int>(), graph["cells"]!.AsArray().Count);
        Assert.Equal(fixture["expectedEdgeCount"]!.GetValue<int>(), graph["edges"]!.AsArray().Count);
    }

    [Fact]
    public async Task Cross_target_graph_compilation_carries_declared_outcome_classifications()
    {
        var fixture = await LoadFixtureAsync("graph-compilation-classification.sources.json");
        var compiler = new SemanticExecutionGraphCompiler();

        var compiled = compiler.Compile(fixture["sources"]!.AsObject());
        var graph = compiled["graph"]!.AsObject();

        Assert.Equal(fixture["expectedGraphDigest"]!.GetValue<string>(), SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
        Assert.Equal(fixture["expectedCellCount"]!.GetValue<int>(), graph["cells"]!.AsArray().Count);
        Assert.Equal(fixture["expectedEdgeCount"]!.GetValue<int>(), graph["edges"]!.AsArray().Count);

        var classified = graph["cells"]!.AsArray()
            .Select(cell => cell!.AsObject())
            .Where(cell => cell["outcome"]!["variantClassifications"] is JsonObject)
            .ToDictionary(cell => cell["cellId"]!.GetValue<string>(), cell => cell["outcome"]!["variantClassifications"]);
        Assert.Equal(2, classified.Count);
        Assert.True(JsonNode.DeepEquals(classified["cell:scenario:root"],
            new JsonObject { ["SUCCESS"] = "success", ["FAILURE"] = "failure" }));
        Assert.True(JsonNode.DeepEquals(classified["cell:mechanic:root.fold"],
            new JsonObject { ["SUCCESS"] = "success", ["FAILURE"] = "failure", ["CANCELLED"] = "failure" }));
    }

    [Fact]
    public void Effect_port_operations_compile_an_observational_physical_descent()
    {
        const string authorityDigest = "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        var sources = new JsonObject
        {
            ["capability"] = new JsonObject { ["capabilityId"] = "effect-descent", ["rootScenarioId"] = "root" },
            ["authorityDigest"] = authorityDigest,
            ["scenarios"] = new JsonArray
            {
                new JsonObject
                {
                    ["scenarioId"] = "root",
                    ["input"] = new JsonObject { ["inputId"] = "root-input", ["contract"] = new JsonObject { ["contractId"] = "intent.v1" } },
                    ["event"] = new JsonObject { ["eventId"] = "root-event", ["executionAuthorityId"] = "root.v1" },
                    ["outcome"] = new JsonObject { ["outcomeId"] = "root-outcome", ["contract"] = new JsonObject { ["contractId"] = "result.v1" }, ["terminal"] = true }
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
                        new JsonObject { ["operationId"] = "root.exchange", ["kind"] = "invoke-port", ["portId"] = "exchange-port", ["inputContractId"] = "intent.v1", ["outcomeContractId"] = "exchange-evidence.v1" },
                        new JsonObject { ["operationId"] = "root.settle", ["kind"] = "invoke-port", ["portId"] = "settle-port", ["inputContractId"] = "exchange-evidence.v1", ["outcomeContractId"] = "result.v1" }
                    }
                }
            },
            ["interfaceAuthority"] = new JsonObject
            {
                ["interfaceAuthorityType"] = "consumer-interface-authority.v1",
                ["contractValidatorCapabilityId"] = "sda-fixture-contract-validator.v1",
                ["interfaces"] = new JsonArray(),
                ["portBindings"] = new JsonArray
                {
                    new JsonObject { ["portId"] = "exchange-port", ["platformCapabilityId"] = "sda-governed-http-exchange-port.v1", ["configuration"] = new JsonObject { ["endpointAuthorities"] = new JsonArray() } },
                    new JsonObject { ["portId"] = "settle-port", ["platformCapabilityId"] = "sda-declarative-value-port.v1", ["configuration"] = new JsonObject { ["outcome"] = new JsonObject { ["carrierType"] = "result.v1" } } }
                },
                ["projectionBindings"] = new JsonArray()
            }
        };

        var compiled = new SemanticExecutionGraphCompiler().Compile(sources);
        var graph = compiled["graph"]!.AsObject();
        var cells = graph["cells"]!.AsArray().Select(item => item!.AsObject()).ToList();
        var provider = cells.Single(cell => cell["cellId"]!.GetValue<string>() == "cell:provider:root.exchange");
        var physical = cells.Single(cell => cell["cellId"]!.GetValue<string>() == "cell:physical:root.exchange");

        Assert.True(physical["execution"]!["observational"]!.GetValue<bool>());
        Assert.Equal(provider["cellId"]!.GetValue<string>(), physical["parentCellId"]!.GetValue<string>());
        Assert.Equal("sda-governed-http-exchange-port.v1", physical["execution"]!["primitiveProfileId"]!.GetValue<string>());
        Assert.Equal(
            "sha256:7e7b1f4959fce540fc02cc8b008f7dc6d25f2166c8a6ac6ec0afcff4dfeccf87",
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));

        var declaredSources = (JsonObject)sources.DeepClone();
        declaredSources["interfaceAuthority"]!["portBindings"]![0]!["platformCapabilityId"] = "sda-custom-effect-port.v1";
        declaredSources["eventPorts"] = new JsonArray(new JsonObject
        {
            ["platformCapabilityId"] = "sda-custom-effect-port.v1",
            ["invocation"] = "effects"
        });
        var declared = new SemanticExecutionGraphCompiler().Compile(declaredSources);
        Assert.Contains(
            declared["graph"]!["cells"]!.AsArray(),
            cell => cell!["cellId"]!.GetValue<string>() == "cell:physical:root.exchange" && cell["execution"]!["observational"]!.GetValue<bool>());
        Assert.Equal(
            "sha256:6ecd56be327455746eb2d94eaf752bd722af9207cf273060f2352ed3aea48c98",
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(declared["graph"]!.AsObject()));

        var unchangedSources = (JsonObject)sources.DeepClone();
        unchangedSources["interfaceAuthority"]!["portBindings"]![0]!["platformCapabilityId"] = "sda-declarative-value-port.v1";
        var unchanged = new SemanticExecutionGraphCompiler().Compile(unchangedSources);
        Assert.DoesNotContain(
            unchanged["graph"]!["cells"]!.AsArray(),
            cell => cell!["altitude"]!.GetValue<string>() is "provider" or "physical");
        Assert.Equal(
            "sha256:c230745b273ff4bc75e2e80a0fe35b1baca963b691206e2fbfb7039a8ccd9ce8",
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(unchanged["graph"]!.AsObject()));
    }

    [Fact]
    public async Task Provider_boundary_compiles_the_same_graph()
    {
        var fixture = await LoadFixtureAsync();

        var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, fixture["sources"]!.AsObject());

        Assert.Equal(
            fixture["expectedGraphDigest"]!.GetValue<string>(),
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(compiled["graph"]!.AsObject()));
    }

    [Fact]
    public void Compiler_inlines_a_referenced_transformation_into_the_operation_cell()
    {
        var expression = new JsonObject { ["op"] = "object", ["fields"] = new JsonObject { ["value"] = new JsonObject { ["op"] = "literal", ["value"] = 1 } } };
        var sources = new JsonObject
        {
            ["capability"] = new JsonObject { ["capabilityId"] = "referenced-transform", ["rootScenarioId"] = "root" },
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
                        new JsonObject { ["kind"] = "invoke-port", ["operationId"] = "root.op", ["cellId"] = "cell:mechanic:root.op", ["portId"] = "transform-port", ["providerSlotId"] = "slot:root.op" }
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
                        ["platformCapabilityId"] = "sda-authority-transformation-port.v1",
                        ["configuration"] = new JsonObject { ["transformationAuthorityRef"] = "semantic-transformation.authority.json", ["transformationId"] = "t.v1" }
                    }
                }
            },
            ["semanticTransformations"] = new JsonArray { new JsonObject { ["id"] = "t.v1", ["expression"] = expression.DeepClone() } }
        };

        var compiled = new SemanticExecutionGraphCompiler().Compile(sources);
        var graph = compiled["graph"]!.AsObject();
        var cell = graph["cells"]!.AsArray().Select(item => item!.AsObject()).Single(item => item["cellId"]!.GetValue<string>() == "cell:mechanic:root.op");

        Assert.True(JsonNode.DeepEquals(expression, cell["execution"]!["configuration"]!["binding"]!["configuration"]!["expression"]));
        Assert.Equal("sha256:9e029bdb8a66d4f055525e5d68cf7c40f15733819a66ee7ceb923e9b041dba65", SemanticExecutionGraphCompiler.CanonicalGraphDigest(graph));
    }

    [Fact]
    public async Task Compilation_provider_accepts_a_declared_authority_document()
    {
        var queryPath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "examples",
            "generic-capability",
            "projected",
            "query",
            "conformance-query.json");
        var query = JsonNode.Parse(await File.ReadAllTextAsync(queryPath))!.AsObject();
        var declared = new JsonObject
        {
            ["capabilityId"] = query["capabilityId"]!.DeepClone(),
            ["authorityGraph"] = query["authorityGraph"]!.DeepClone(),
            ["input"] = new JsonObject { ["case"] = "alpha" }
        };

        var compiled = SemanticExecutionGraphCompilationProvider.CompileSemanticExecutionGraph(null, declared);

        Assert.Equal(
            "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb",
            SemanticExecutionGraphCompiler.CanonicalGraphDigest(compiled["graph"]!.AsObject()));
        Assert.Equal(
            "sha256:4f287c3031480d042f18e4d26abcdecde5aa63234a9aa46681057cb892649feb",
            compiled["canonicalGraphDigest"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(compiled["graph"], compiled["canonicalGraph"]));
        Assert.True(JsonNode.DeepEquals(compiled["input"], new JsonObject { ["case"] = "alpha" }));
    }

    private static async Task<JsonObject> LoadFixtureAsync(string fixtureName = "graph-compilation.sources.json")
    {
        var fixturePath = Path.Combine(
            RepositoryPaths.RepositoryRoot,
            "conformance",
            "execution-graph",
            "fixtures",
            fixtureName);
        return JsonNode.Parse(await File.ReadAllTextAsync(fixturePath))!.AsObject();
    }
}
