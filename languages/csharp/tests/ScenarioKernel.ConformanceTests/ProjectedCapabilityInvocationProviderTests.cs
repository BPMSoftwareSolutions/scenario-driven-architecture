using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The scheduler-provider wiring of the host's `resolveDeclaredApplication` seam:
/// the registry-built provider resolves a reference through the host's resolver.
/// The reference semantics (resolution, equivalence with the inline form,
/// resolved-once, cycle, unresolved, digest mismatch, port references) are the
/// vectors of conformance/suites/projected-capability-invocation.v1.json.
/// </summary>
public sealed class ProjectedCapabilityInvocationProviderTests
{
    private static readonly JsonObject Contract = new()
    {
        ["schema"] = new JsonObject
        {
            ["$schema"] = "https://json-schema.org/draft/2020-12/schema",
            ["$id"] = "https://schemas.scenario-driven.dev/test.v1.schema.json"
        }
    };

    private static JsonObject TransformationPort(string bindingId, JsonObject expression) => new()
    {
        ["bindingId"] = bindingId,
        ["mechanicType"] = "event-port",
        ["providerCapabilityId"] = "sda-authority-transformation-port.v1",
        ["configuration"] = new JsonObject { ["expression"] = expression }
    };

    private static JsonObject ContractBinding() => new()
    {
        ["bindingId"] = "contract-admission",
        ["mechanicType"] = "contract-admission",
        ["providerCapabilityId"] = "sda-schema-contract-admission.v1",
        ["configuration"] = new JsonObject
        {
            ["contractAuthorities"] = new JsonObject
            {
                ["contracts"] = new JsonObject { ["test.v1"] = Contract.DeepClone() }
            }
        }
    };

    private static JsonObject Plan(string capabilityId, JsonArray bindings)
    {
        var plan = new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v2",
            ["target"] = "node",
            ["capabilityId"] = capabilityId,
            ["source"] = new JsonObject { ["capabilityAuthorityDigest"] = AuthorityDigest },
            ["rootNodeId"] = "root",
            ["nodes"] = new JsonArray
            {
                new JsonObject
                {
                    ["nodeId"] = "root",
                    ["scenario"] = new JsonObject
                    {
                        ["scenarioId"] = "root",
                        ["input"] = new JsonObject { ["inputId"] = "in", ["contract"] = new JsonObject { ["contractId"] = "test.v1" } },
                        ["event"] = new JsonObject { ["eventId"] = "event", ["executionAuthorityId"] = "root.v1" },
                        ["outcome"] = new JsonObject
                        {
                            ["outcomeId"] = "out",
                            ["contract"] = new JsonObject { ["contractId"] = "test.v1" },
                            ["terminal"] = true
                        }
                    },
                    ["operations"] = new JsonArray(
                        bindings.Select(item => (JsonNode)new JsonObject
                        {
                            ["operationId"] = "root." + item!["bindingId"]!.GetValue<string>(),
                            ["kind"] = "invoke-port",
                            ["mechanicBindingId"] = item["bindingId"]!.DeepClone()
                        }).ToArray()),
                    ["transition"] = null
                }
            },
            ["mechanicBindings"] = bindings
        };
        var bindingsWithContract = new JsonArray(ContractBinding());
        foreach (var binding in bindings) bindingsWithContract.Add(binding!.DeepClone());
        plan["mechanicBindings"] = bindingsWithContract;
        return plan;
    }

    private static JsonObject DeclaredApplication(JsonObject plan, JsonObject? nestedApplications = null)
    {
        var planText = plan.ToJsonString();
        var binding = new JsonObject
        {
            ["bindingType"] = "projected-consumer-application-binding.v2",
            ["executionPlan"] = "execution-plans/consumer-execution-plan.node.json",
            ["executionPlanDigest"] = "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(planText))).ToLowerInvariant(),
            ["fixtures"] = "fixtures/fixtures.json",
            ["mechanicalSterility"] = "projection-conformance.json"
        };
        var declared = new JsonObject
        {
            ["bindingDocument"] = binding.ToJsonString(),
            ["executionPlanDocument"] = planText,
            ["fixturesDocument"] = "{}",
            ["mechanicalSterilityDocument"] = "{}"
        };
        if (nestedApplications is not null) declared["nestedApplications"] = nestedApplications;
        return declared;
    }

    private static string CanonicalDigest(JsonNode value) => CanonicalDocumentDigest.Sha256(value);

    private const string AuthorityDigest = "sha256:" + "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";

    private static JsonObject Reference(string fixtureRef, JsonNode declared) => new()
    {
        ["ref"] = fixtureRef,
        ["digest"] = CanonicalDigest(declared)
    };

    private static JsonObject EchoPlan(string capabilityId) => Plan(capabilityId, new JsonArray(TransformationPort("port:echo", new JsonObject
    {
        ["op"] = "path",
        ["from"] = "input",
        ["path"] = ""
    })));

    private static string BindingDigest(JsonObject declared) =>
        CanonicalDigest(JsonNode.Parse(declared["bindingDocument"]!.GetValue<string>())!);

    [Fact]
    public async Task The_scheduler_provider_factory_receives_the_host_declared_application_resolver()
    {
        var child = DeclaredApplication(EchoPlan("child"));
        var resolved = new List<(string Ref, string Digest)>();
        var host = new KernelHostBindings
        {
            ResolveDeclaredApplication = (refValue, digest, _) =>
            {
                resolved.Add((refValue, digest));
                return ValueTask.FromResult<JsonObject?>(child);
            }
        };
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, host);
        var provider = providers["csharp:provider:sda-projected-capability-invocation-port.v2"];
        var configuration = new JsonObject
        {
            ["applicationRef"] = Reference("fixture:child", child),
            ["bindingDigest"] = BindingDigest(child),
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "request",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        };
        var context = new GraphExecutionContext(
            "graph:test", "cell:test", "cell:test:1", "execution:test", null, configuration, null, null);
        var outcome = await provider(
            new JsonObject { ["request"] = new JsonObject { ["value"] = 5 } }, context, CancellationToken.None);
        Assert.Equal(5, outcome.OutcomeValue!["result"]!["value"]!.GetValue<int>());
        Assert.Equal("fixture:child", resolved.Single().Ref);
    }
}
