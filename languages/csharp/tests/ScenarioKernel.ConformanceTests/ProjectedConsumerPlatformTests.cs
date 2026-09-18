using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The native composed-capability seam: a declared child application composes
/// from its declared documents, executes its linear plan, and resolves a nested
/// composed port through the declaring application's nested declarations -- the
/// same semantics the Node compatibility provider gives the graph scheduler.
/// </summary>
public sealed class ProjectedConsumerPlatformTests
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

    private static JsonObject V2Port(string bindingId, string bindingRef, string bindingDigest, string authorityDigest) => new()
    {
        ["bindingId"] = bindingId,
        ["mechanicType"] = "event-port",
        ["providerCapabilityId"] = "sda-projected-capability-invocation-port.v2",
        ["configuration"] = new JsonObject
        {
            ["bindingRef"] = bindingRef,
            ["bindingDigest"] = bindingDigest,
            ["capabilityAuthorityDigest"] = authorityDigest,
            ["requestPath"] = "name",
            ["resultPath"] = "childResult",
            ["lineageMode"] = "retain-nested-execution"
        }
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
            ["source"] = new JsonObject { ["capabilityAuthorityDigest"] = "sha256:" + new string('a', 64) },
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
                        bindings.Where(item => item!["mechanicType"]!.GetValue<string>() == "event-port")
                            .Select(item => (JsonNode)new JsonObject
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

    private static string CanonicalDigest(JsonNode value)
    {
        var canonical = Canonical(value).ToJsonString(new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
        return "sha256:" + Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant();
    }

    private static JsonNode Canonical(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(item => item is null ? null : Canonical(item)).ToArray());
        if (value is not JsonObject source) return value?.DeepClone() ?? JsonValue.Create((string?)null)!;
        var result = new JsonObject();
        foreach (var item in source.OrderBy(item => item.Key, StringComparer.Ordinal)) result[item.Key] = item.Value is null ? null : Canonical(item.Value);
        return result;
    }

    [Fact]
    public async Task Composed_application_executes_its_declared_linear_plan()
    {
        var plan = Plan("child", new JsonArray(TransformationPort("port:greet", new JsonObject
        {
            ["op"] = "object",
            ["fields"] = new JsonObject
            {
                ["greeting"] = new JsonObject
                {
                    ["op"] = "format",
                    ["template"] = "hello {name}",
                    ["values"] = new JsonObject { ["name"] = new JsonObject { ["op"] = "path", ["from"] = "input", ["path"] = "name" } }
                }
            }
        })));
        var application = ProjectedConsumerPlatform.ComposeApplication(DeclaredApplication(plan));

        var result = await new ProjectedConsumerPlatform().ExecutePlanAsync(
            application,
            new JsonObject { ["name"] = "world" },
            new ProjectedPlatformOptions { RootExecutionId = "execution:test" },
            CancellationToken.None);

        Assert.Equal("terminated", result.Disposition);
        Assert.Equal("hello world", result.Outcome!["greeting"]!.GetValue<string>());
    }

    [Fact]
    public async Task Composed_port_resolves_a_nested_declared_application_through_the_binding_ref()
    {
        var childPlan = Plan("child", new JsonArray(TransformationPort("port:greet", new JsonObject
        {
            ["op"] = "object",
            ["fields"] = new JsonObject
            {
                ["greeting"] = new JsonObject
                {
                    ["op"] = "format",
                    ["template"] = "hello {name}",
                    ["values"] = new JsonObject { ["name"] = new JsonObject { ["op"] = "path", ["from"] = "input", ["path"] = "" } }
                }
            }
        })));
        var childDeclared = DeclaredApplication(childPlan);
        var childBinding = JsonNode.Parse(childDeclared["bindingDocument"]!.GetValue<string>())!.AsObject();
        var parentPlan = Plan("parent", new JsonArray(V2Port(
            "port:child-call",
            "nested/child.json",
            CanonicalDigest(childBinding),
            childPlan["source"]!["capabilityAuthorityDigest"]!.GetValue<string>())));
        var parentDeclared = DeclaredApplication(parentPlan, new JsonObject { ["nested/child.json"] = childDeclared });
        var parentBinding = JsonNode.Parse(parentDeclared["bindingDocument"]!.GetValue<string>())!.AsObject();
        var declared = new JsonObject
        {
            ["declaredApplication"] = parentDeclared,
            ["bindingDigest"] = CanonicalDigest(parentBinding),
            ["capabilityAuthorityDigest"] = parentPlan["source"]!["capabilityAuthorityDigest"]!.GetValue<string>(),
            ["requestPath"] = "request",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        };

        var outcome = await new ProjectedConsumerPlatform().InvokeBindingV2Async(
            declared,
            new JsonObject { ["request"] = new JsonObject { ["name"] = "world" } },
            "execution:test",
            CancellationToken.None);

        Assert.Equal("hello world", outcome!["result"]!["childResult"]!["greeting"]!.GetValue<string>());
    }
}
