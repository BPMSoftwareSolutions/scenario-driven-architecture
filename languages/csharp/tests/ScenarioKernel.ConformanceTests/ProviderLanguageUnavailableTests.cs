using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

// ADR-0019 4a: runtime selection is host/consumer-owned. The consumer declares one
// capability/provider/binding set; a provider entry declared for another language is a
// language this runtime does not resolve, a host configuration failure
// (PROVIDER_LANGUAGE_UNAVAILABLE), not a binding that diverges. These tests stay inside the
// profile schema boundary: the C# runtime is not expected to load a Node module or to route
// the invocation anywhere, only to read the declared profile and classify what it finds.
public sealed class ProviderLanguageUnavailableTests
{
    [Fact]
    public async Task Csharp_runtime_keeps_binding_divergence_for_a_provider_with_no_declared_entry()
    {
        var error = await RefusalFor(null);

        Assert.Contains("PROVIDER_BINDING_DIVERGENCE: 'npm-semver'", error.Message);
    }

    private static async Task<InvalidOperationException> RefusalFor(JsonObject? providerEntry)
    {
        var (configuration, input) = Fixture(providerEntry);
        var mechanic = MechanicRegistry.ResolvePlatformMechanic(
            new JsonObject { ["platformCapabilityId"] = "sda-semantic-execution-graph-execution-port.v1" },
            RepositoryPaths.RepositoryRoot,
            new Dictionary<string, GraphProvider>(StringComparer.Ordinal));
        Assert.NotNull(mechanic);

        return await Assert.ThrowsAsync<InvalidOperationException>(
            async () => await mechanic!(configuration, input, new JsonObject()));
    }

    private static (JsonObject Configuration, JsonObject Input) Fixture(JsonObject? providerEntry)
    {
        var digest = "sha256:" + new string('a', 64);
        var graph = new JsonObject
        {
            ["graphType"] = "sda-semantic-execution-graph.v1",
            ["graphId"] = "graph:provider-language-unavailable",
            ["graphVersion"] = "1.0.0",
            ["rootCellId"] = "cell:provider",
            ["authority"] = new JsonObject
            {
                ["capabilityId"] = "provider-language-unavailable",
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
                ["overlayId"] = "overlay:provider-language-unavailable",
                ["graphId"] = "graph:provider-language-unavailable",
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
        var providers = providerEntry is null ? new JsonArray() : new JsonArray(providerEntry);
        return (new JsonObject
        {
            ["rootExecutionId"] = "provider-language-unavailable.execution",
            ["providers"] = providers
        }, new JsonObject { ["plan"] = plan, ["input"] = new JsonObject() });
    }
}
