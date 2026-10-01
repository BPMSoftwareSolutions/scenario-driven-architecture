using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The native composed-capability seam: a declared child application composes
/// from its declared documents, executes its linear plan, and resolves a nested
/// composed port through the declaring application's nested declarations -- the
/// same semantics the Node compatibility provider gives the graph scheduler.
/// The reference form (`configuration.applicationRef = { ref, digest }`) is
/// resolved through the host's `resolveDeclaredApplication` seam, verified
/// before composition and memoized by digest for the invocation.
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

    private static JsonObject V2Port(string bindingId, JsonObject configuration) => new()
    {
        ["bindingId"] = bindingId,
        ["mechanicType"] = "event-port",
        ["providerCapabilityId"] = "sda-projected-capability-invocation-port.v2",
        ["configuration"] = configuration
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

    private static JsonObject Configuration(JsonObject declared) => new()
    {
        ["declaredApplication"] = declared,
        ["bindingDigest"] = BindingDigest(declared),
        ["capabilityAuthorityDigest"] = AuthorityDigest,
        ["requestPath"] = "request",
        ["resultPath"] = "result",
        ["lineageMode"] = "retain-nested-execution"
    };

    [Fact]
    public async Task Composed_application_executes_its_declared_linear_plan()
    {
        var application = ProjectedConsumerPlatform.ComposeApplication(DeclaredApplication(EchoPlan("child")));

        var result = await new ProjectedConsumerPlatform().ExecutePlanAsync(
            application,
            new JsonObject { ["value"] = 5 },
            new ProjectedPlatformOptions { RootExecutionId = "execution:test" },
            CancellationToken.None);

        Assert.Equal("terminated", result.Disposition);
        Assert.Equal(5, result.Outcome!["value"]!.GetValue<int>());
    }

    [Fact]
    public async Task An_application_ref_resolves_through_the_host_seam_and_matches_the_inline_form()
    {
        var child = DeclaredApplication(EchoPlan("child"));
        var reference = Reference("fixture:child", child);
        var resolvedRefs = new List<(string Ref, string Digest)>();
        var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (refValue, digest, _) =>
        {
            resolvedRefs.Add((refValue, digest));
            return ValueTask.FromResult<JsonObject?>(child);
        });
        var carrier = new JsonObject { ["request"] = new JsonObject { ["value"] = 5 } };
        var referenced = await platform.InvokeBindingV2Async(new JsonObject
        {
            ["applicationRef"] = reference,
            ["bindingDigest"] = BindingDigest(child),
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "request",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        }, carrier.DeepClone(), "execution:test", CancellationToken.None);
        Assert.Equal(5, referenced!["result"]!["value"]!.GetValue<int>());
        Assert.Equal("fixture:child", resolvedRefs.Single().Ref);
        Assert.Equal(reference["digest"]!.GetValue<string>(), resolvedRefs.Single().Digest);

        var inline = await platform.InvokeBindingV2Async(Configuration(child), carrier.DeepClone(), "execution:test", CancellationToken.None);
        Assert.True(JsonNode.DeepEquals(referenced, inline));
    }

    [Fact]
    public async Task A_reference_shared_across_two_levels_resolves_and_composes_once()
    {
        var grandchild = DeclaredApplication(EchoPlan("grandchild"));
        var grandchildReference = Reference("fixture:grandchild", grandchild);
        var child = DeclaredApplication(EchoPlan("child"), new JsonObject
        {
            ["grandchild.json"] = new JsonObject { ["applicationRef"] = grandchildReference.DeepClone() }
        });
        var childReference = Reference("fixture:child", child);
        var parentPort = V2Port("port:child-call", new JsonObject
        {
            ["bindingRef"] = "first.json",
            ["bindingDigest"] = BindingDigest(child),
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "value",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        });
        var parent = DeclaredApplication(Plan("parent", new JsonArray(parentPort)), new JsonObject
        {
            ["first.json"] = new JsonObject { ["applicationRef"] = childReference.DeepClone() },
            ["second.json"] = new JsonObject { ["applicationRef"] = grandchildReference.DeepClone() }
        });
        var resolvedRefs = new List<string>();
        var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (refValue, _, _) =>
        {
            resolvedRefs.Add(refValue);
            return ValueTask.FromResult<JsonObject?>(refValue == "fixture:child" ? child : grandchild);
        });
        var outcome = await platform.InvokeBindingV2Async(Configuration(parent),
            new JsonObject { ["request"] = new JsonObject { ["value"] = 5 } }, "execution:test", CancellationToken.None);
        Assert.Equal(5, outcome!["result"]!["result"]!.GetValue<int>());
        Assert.Equal(new[] { "fixture:child", "fixture:grandchild" }, resolvedRefs);
    }

    [Fact]
    public async Task A_chain_that_revisits_a_composed_digest_refuses_with_an_application_cycle()
    {
        var document = DeclaredApplication(EchoPlan("child"), new JsonObject
        {
            ["b.json"] = new JsonObject
            {
                ["applicationRef"] = new JsonObject
                {
                    ["ref"] = "fixture:b",
                    ["digest"] = "sha256:" + new string('1', 64)
                }
            }
        });
        var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
            ValueTask.FromResult<JsonObject?>(document));
        var configuration = new JsonObject
        {
            ["applicationRef"] = Reference("fixture:a", document),
            ["bindingDigest"] = "sha256:" + new string('b', 64),
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "request",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        };
        var failure = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            platform.InvokeBindingV2Async(configuration, new JsonObject(), "execution:test", CancellationToken.None).AsTask());
        Assert.Contains("PROJECTED_CAPABILITY_APPLICATION_CYCLE", failure.Message);
    }

    [Fact]
    public async Task An_unresolved_reference_refuses_and_a_divergent_digest_refuses_before_composition()
    {
        var child = DeclaredApplication(EchoPlan("child"));
        var digest = "sha256:" + new string('c', 64);
        var configuration = new JsonObject
        {
            ["applicationRef"] = new JsonObject { ["ref"] = "fixture:missing", ["digest"] = digest },
            ["bindingDigest"] = digest,
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "request",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        };
        var unresolved = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
            ValueTask.FromResult<JsonObject?>(null));
        var unresolvedFailure = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            unresolved.InvokeBindingV2Async(configuration, new JsonObject(), "execution:test", CancellationToken.None).AsTask());
        Assert.Contains("PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED", unresolvedFailure.Message);

        var divergent = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
            ValueTask.FromResult<JsonObject?>(child));
        var divergentFailure = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            divergent.InvokeBindingV2Async(configuration, new JsonObject(), "execution:test", CancellationToken.None).AsTask());
        Assert.Contains("PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH", divergentFailure.Message);
    }

    [Fact]
    public async Task A_reference_form_with_no_resolver_bound_fails_closed()
    {
        var child = DeclaredApplication(EchoPlan("child"));
        var platform = new ProjectedConsumerPlatform();
        var configuration = new JsonObject
        {
            ["applicationRef"] = Reference("fixture:child", child),
            ["bindingDigest"] = "sha256:" + new string('b', 64),
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "request",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        };
        var failure = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            platform.InvokeBindingV2Async(configuration, new JsonObject(), "execution:test", CancellationToken.None).AsTask());
        Assert.Contains("PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING", failure.Message);
    }

    [Fact]
    public async Task A_port_application_ref_in_a_declared_plan_resolves_through_the_invocation_session()
    {
        var child = DeclaredApplication(EchoPlan("child"));
        var referencePort = V2Port("port:child-call", new JsonObject
        {
            ["applicationRef"] = Reference("fixture:child", child),
            ["bindingDigest"] = BindingDigest(child),
            ["capabilityAuthorityDigest"] = AuthorityDigest,
            ["requestPath"] = "value",
            ["resultPath"] = "result",
            ["lineageMode"] = "retain-nested-execution"
        });
        var parent = DeclaredApplication(Plan("parent", new JsonArray(referencePort)));
        var resolvedRefs = new List<string>();
        var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (refValue, _, _) =>
        {
            resolvedRefs.Add(refValue);
            return ValueTask.FromResult<JsonObject?>(child);
        });
        var outcome = await platform.InvokeBindingV2Async(Configuration(parent),
            new JsonObject { ["request"] = new JsonObject { ["value"] = 5 } }, "execution:test", CancellationToken.None);
        Assert.Equal(5, outcome!["result"]!["result"]!.GetValue<int>());
        Assert.Equal(new[] { "fixture:child" }, resolvedRefs);
    }

    private static JsonObject ReferenceConfiguration(JsonObject reference, string bindingDigest) => new()
    {
        ["applicationRef"] = reference,
        ["bindingDigest"] = bindingDigest,
        ["capabilityAuthorityDigest"] = AuthorityDigest,
        ["requestPath"] = "request",
        ["resultPath"] = "result",
        ["lineageMode"] = "retain-nested-execution"
    };

    [Fact]
    public async Task Shared_projected_application_reference_corpus_vectors()
    {
        var corpusPath = Path.Combine(RepositoryPaths.RepositoryRoot, "conformance", "corpus",
            "projected-capability-invocation", "application-reference.v1.json");
        var corpus = (JsonObject)JsonNode.Parse(File.ReadAllText(corpusPath))!;
        foreach (var vectorNode in (JsonArray)corpus["vectors"]!)
        {
            var vector = (JsonObject)vectorNode!;
            var vectorId = vector["vectorId"]!.GetValue<string>();
            var child = DeclaredApplication(EchoPlan("child"));
            var request = new JsonObject { ["request"] = corpus["request"]!.DeepClone() };
            var assertion = vector["assertion"]!.GetValue<string>();
            switch (assertion)
            {
                case "inline-outcome":
                {
                    var outcome = await new ProjectedConsumerPlatform().InvokeBindingV2Async(
                        Configuration(child), request.DeepClone(), "execution:test", CancellationToken.None);
                    Assert.True(JsonNode.DeepEquals(outcome, corpus["inlineOutcome"]), vectorId);
                    break;
                }
                case "reference-equivalence":
                {
                    var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
                        ValueTask.FromResult<JsonObject?>(child));
                    var referenced = await platform.InvokeBindingV2Async(
                        ReferenceConfiguration(Reference("fixture:child", child), BindingDigest(child)),
                        request.DeepClone(), "execution:test", CancellationToken.None);
                    var inline = await new ProjectedConsumerPlatform().InvokeBindingV2Async(
                        Configuration(child), request.DeepClone(), "execution:test", CancellationToken.None);
                    Assert.True(JsonNode.DeepEquals(referenced, inline), vectorId);
                    break;
                }
                case "resolved-once":
                {
                    var grandchild = child;
                    var grandchildReference = Reference("fixture:grandchild", grandchild);
                    var childDocument = DeclaredApplication(EchoPlan("child"), new JsonObject
                    {
                        ["grandchild.json"] = new JsonObject { ["applicationRef"] = grandchildReference.DeepClone() }
                    });
                    var childReference = Reference("fixture:child", childDocument);
                    var parent = DeclaredApplication(EchoPlan("child"), new JsonObject
                    {
                        ["first.json"] = new JsonObject { ["applicationRef"] = childReference.DeepClone() },
                        ["second.json"] = new JsonObject { ["applicationRef"] = grandchildReference.DeepClone() }
                    });
                    var resolvedRefs = new List<string>();
                    var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (refValue, _, _) =>
                    {
                        resolvedRefs.Add(refValue);
                        return ValueTask.FromResult<JsonObject?>(refValue == "fixture:child" ? childDocument : grandchild);
                    });
                    await platform.InvokeBindingV2Async(
                        Configuration(parent), request.DeepClone(), "execution:test", CancellationToken.None);
                    Assert.Equal(((JsonArray)vector["resolvedRefs"]!).Select(item => item!.GetValue<string>()), resolvedRefs);
                    break;
                }
                case "refusal":
                {
                    var code = vector["refusalCode"]!.GetValue<string>();
                    var failure = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
                    {
                        if (code.EndsWith("_DIGEST_MISMATCH", StringComparison.Ordinal))
                        {
                            var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
                                ValueTask.FromResult<JsonObject?>(child));
                            await platform.InvokeBindingV2Async(ReferenceConfiguration(
                                new JsonObject { ["ref"] = "fixture:child", ["digest"] = "sha256:" + new string('0', 64) },
                                BindingDigest(child)), request.DeepClone(), "execution:test", CancellationToken.None);
                        }
                        else if (code.EndsWith("_UNRESOLVED", StringComparison.Ordinal))
                        {
                            var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
                                ValueTask.FromResult<JsonObject?>(null));
                            await platform.InvokeBindingV2Async(
                                ReferenceConfiguration(Reference("fixture:child", child), BindingDigest(child)),
                                request.DeepClone(), "execution:test", CancellationToken.None);
                        }
                        else if (code.EndsWith("_CYCLE", StringComparison.Ordinal))
                        {
                            var document = DeclaredApplication(EchoPlan("child"), new JsonObject
                            {
                                ["b.json"] = new JsonObject
                                {
                                    ["applicationRef"] = new JsonObject
                                    {
                                        ["ref"] = "fixture:b",
                                        ["digest"] = "sha256:" + new string('1', 64)
                                    }
                                }
                            });
                            var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
                                ValueTask.FromResult<JsonObject?>(document));
                            await platform.InvokeBindingV2Async(
                                ReferenceConfiguration(Reference("fixture:a", document), BindingDigest(child)),
                                request.DeepClone(), "execution:test", CancellationToken.None);
                        }
                        else
                        {
                            Assert.EndsWith("_REFERENCE_MISSING", code);
                            await new ProjectedConsumerPlatform().InvokeBindingV2Async(
                                ReferenceConfiguration(Reference("fixture:child", child), BindingDigest(child)),
                                request.DeepClone(), "execution:test", CancellationToken.None);
                        }
                    });
                    Assert.Contains(code, failure.Message, StringComparison.Ordinal);
                    break;
                }
                default:
                    Assert.Fail($"Unknown corpus assertion '{assertion}' for '{vectorId}'.");
                    break;
            }
        }
    }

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

    [Fact]
    public async Task An_application_ref_combined_with_an_inline_declaration_is_invalid()
    {
        var child = DeclaredApplication(EchoPlan("child"));
        var platform = new ProjectedConsumerPlatform(resolveDeclaredApplication: (_, _, _) =>
            ValueTask.FromResult<JsonObject?>(child));
        var configuration = Configuration(child);
        configuration["applicationRef"] = Reference("fixture:child", child);
        var failure = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            platform.InvokeBindingV2Async(configuration, new JsonObject(), "execution:test", CancellationToken.None).AsTask());
        Assert.Contains("PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID", failure.Message);
    }
}
