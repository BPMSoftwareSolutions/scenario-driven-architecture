using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

public sealed class ProviderLanguageResolutionTests
{
    [Fact]
    public async Task Csharp_runtime_refuses_a_node_language_provider_entry_at_the_profile_boundary()
    {
        var (configuration, input) = Fixture(new JsonObject
        {
            ["providerProfileId"] = "npm-semver",
            ["language"] = "node",
            ["module"] = "semver",
            ["export"] = "satisfies",
            ["factory"] = true,
            ["operations"] = new JsonArray(new JsonObject
            {
                ["operationId"] = "satisfies",
                ["parameters"] = new JsonArray(
                    new JsonObject { ["name"] = "version", ["source"] = "input", ["path"] = "version" },
                    new JsonObject { ["name"] = "range", ["source"] = "input", ["path"] = "range" }),
                ["program"] = new JsonArray(new JsonObject
                {
                    ["bind"] = "value",
                    ["invocation"] = "satisfies",
                    ["arguments"] = new JsonArray(
                        new JsonObject { ["op"] = "path", ["from"] = "scope", ["path"] = "version" },
                        new JsonObject { ["op"] = "path", ["from"] = "scope", ["path"] = "range" })
                }),
                ["result"] = new JsonObject { ["from"] = "value" }
            })
        });
        var mechanic = MechanicRegistry.ResolvePlatformMechanic(
            new JsonObject { ["platformCapabilityId"] = "sda-semantic-execution-graph-execution-port.v1" },
            RepositoryPaths.RepositoryRoot,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal));
        Assert.NotNull(mechanic);

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await mechanic!(configuration, input, new JsonObject()));

        Assert.Contains("PROVIDER_BINDING_DIVERGENCE: 'npm-semver'", error.Message);
    }
    private static (JsonObject Configuration, JsonObject Input) Fixture(JsonObject providerEntry)
    {
        var digest = "sha256:" + new string('a', 64);
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:provider-language",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:provider",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "provider-language",
                ["authorityDigest"] = digest,
                ["sourceRefs"] = new JsonArray("fixture.json")
            },
            ["cells"] = new JsonArray(new JsonObject
            {
                ["cellId"] = "cell:provider",
                ["semanticAddress"] = "fixture/cell:provider",
                ["altitude"] = "provider",
                ["parentCellId"] = null,
                ["input"] = new JsonObject { ["portId"] = "cell:provider:input", ["contractId"] = "fixture-input.v1" },
                ["execution"] = new JsonObject
                {
                    ["kind"] = "invoke-port",
                    ["authorityId"] = "authority:cell:provider",
                    ["authorityDigest"] = digest,
                    ["protocolRef"] = "cell-execution-protocol.v1",
                    ["providerSlotId"] = "slot:cell:provider",
                    ["configuration"] = new JsonObject
                    {
                        ["kind"] = "invoke-port",
                        ["portId"] = "provider",
                        ["binding"] = new JsonObject
                        {
                            ["platformCapabilityId"] = "fixture-provider.v1",
                            ["configuration"] = new JsonObject()
                        }
                    }
                },
                ["outcome"] = new JsonObject
                {
                    ["portId"] = "cell:provider:outcome",
                    ["contractId"] = "fixture-outcome.v1",
                    ["variants"] = new JsonArray("SUCCESS")
                },
                ["sourcePointers"] = new JsonArray("fixture.json#/cell:provider"),
                ["sourceAuthorityDigests"] = new JsonArray(digest),
                ["terminal"] = true
            }),
            ["edges"] = new JsonArray(),
            ["decompositions"] = new JsonArray(),
            ["edgeGroups"] = new JsonArray(),
            ["recurrenceAuthorities"] = new JsonArray(),
            ["requiredProviderSlots"] = new JsonArray(new JsonObject
            {
                ["slotId"] = "slot:cell:provider",
                ["cellId"] = "cell:provider",
                ["mechanicId"] = "semver-satisfies-port.v1",
                ["profileConstraints"] = new JsonArray("profile-bound")
            })
        };
        var graphDigest = SemanticExecutionGraphScheduler.CanonicalGraphDigest(graph);
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["target"] = "csharp",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = graphDigest,
            ["realizationOverlay"] = new JsonObject
            {
                ["overlayType"] = "execution-graph-realization-overlay.v1",
                ["overlayId"] = "overlay:provider-language",
                ["graphId"] = "graph:provider-language",
                ["canonicalGraphDigest"] = graphDigest,
                ["targetId"] = "csharp",
                ["providerBindings"] = new JsonArray(new JsonObject
                {
                    ["slotId"] = "slot:cell:provider",
                    ["cellId"] = "cell:provider",
                    ["mechanicId"] = "semver-satisfies-port.v1",
                    ["providerProfileId"] = "npm-semver",
                    ["providerProfileDigest"] = "sha256:" + new string('b', 64),
                    ["implementationRef"] = "fixture"
                }),
                ["physicalCells"] = new JsonArray(),
                ["physicalEdges"] = new JsonArray()
            }
        };
        return (new JsonObject
        {
            ["rootExecutionId"] = "provider-language.execution",
            ["providers"] = new JsonArray(providerEntry)
        }, new JsonObject { ["plan"] = plan, ["input"] = new JsonObject() });
    }
}
