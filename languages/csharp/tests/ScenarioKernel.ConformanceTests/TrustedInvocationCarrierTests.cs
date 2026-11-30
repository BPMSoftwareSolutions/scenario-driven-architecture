using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Lane C1: the carrier-level trusting tests for the declared trusted
/// invocation authority
/// (kernel/semantic-authority/execution/trusted-invocation-authority.semantic-authority.json;
/// C# binding <see cref="TrustedInvocationAuthority"/>). The carrier seams are
/// <see cref="InvocationBoot.InvokeDeclaredCapabilityInSessionAsync"/> (the
/// context is verified against the resolved framing before any operation) and
/// <see cref="RequestNamedCapabilityInvocationProvider"/> (a nested invocation
/// inherits a narrowed wrapper). A request with no trusted context keeps the
/// unchanged path; a carried context with no channel material is refused
/// fail-closed; a verified carrier narrows into the child's inheritance wrapper;
/// a child framed outside the parent's grant refuses before any child
/// execution.
/// </summary>
public sealed class TrustedInvocationCarrierTests
{
    private const string ChannelKey = "conformance-carrier-channel-key-0001";
    private const string KeyId = "conformance-carrier-channel";
    private const string ParentContextRef = "context:subject-alpha:session-1";
    private const string ParentGeneration = "generation:7";
    private static readonly DateTimeOffset Now = DateTimeOffset.Parse("2026-10-14T00:30:00.000Z");

    private static readonly Lazy<JsonObject> CapabilityShapedFixture = new(() =>
        JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
            "graph-compilation-capability-shaped.sources.json")))!.AsObject());

    private static readonly JsonObject ParentBusinessRequest = new()
    {
        ["object"] = "capability",
        ["verb"] = "invoke",
        ["subject"] = "read-project-tracker",
        ["namespace"] = "sidefx:capabilities",
        ["input"] = new JsonObject { ["view"] = "active" }
    };

    [Fact]
    public async Task A_request_without_a_trusted_context_executes_the_unchanged_compile_path()
    {
        var (dataAccess, request) = await CompileBootFixtureAsync();
        JsonObject? plan = null;

        var result = await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            request,
            new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            new ReadSessionEvidence(),
            dataAccess,
            RepositoryPaths.RepositoryRoot,
            new JsonObject(),
            onPlan: graph => plan = graph,
            stopWhenStateMember: "canonicalGraph");

        // The verification gate is on the carried-context path only: no channel
        // material is configured in this process, yet the request runs to the
        // declared compile stop (an unconditional gate would refuse
        // TRUSTED_CONTEXT_MISSING or TRUSTED_CONTEXT_INVALID here).
        Assert.NotNull(plan);
        Assert.Equal("terminated", result["disposition"]!.GetValue<string>());
        Assert.False(string.IsNullOrEmpty(
            result["outcome"]!["result"]!["canonicalGraphDigest"]!.GetValue<string>()));
    }

    [Fact]
    public async Task A_boot_request_with_a_trusted_context_refuses_when_no_channel_material_is_configured()
    {
        // Deterministic precondition: this process configures no channel
        // material, so a carried context cannot verify and is refused
        // fail-closed - possession alone proves nothing.
        Assert.True(TrustedInvocationAuthority.VerificationFromEnvironment() is null,
            "Precondition: SDA_TRUSTED_INVOCATION_CHANNEL_KEY must not be configured in the test process.");
        var (dataAccess, request) = await CompileBootFixtureAsync(SealedParent());
        JsonObject? plan = null;

        var error = await Assert.ThrowsAsync<InvalidOperationException>(() =>
            InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
                request,
                new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
                new ReadSessionEvidence(),
                dataAccess,
                RepositoryPaths.RepositoryRoot,
                new JsonObject(),
                onPlan: graph => plan = graph,
                stopWhenStateMember: "canonicalGraph"));

        Assert.Equal(TrustedInvocationAuthority.ContextInvalid, error.Message);
        Assert.Null(plan);
    }

    [Fact]
    public async Task A_carrier_without_a_verified_context_passes_no_trusted_context_to_the_child()
    {
        JsonObject? childRequest = null;
        var envelope = await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            ProviderConfiguration(),
            new JsonObject
            {
                ["capabilityId"] = "child-capability",
                ["namespace"] = "sidefx:capabilities",
                ["input"] = new JsonObject { ["greeting"] = "hello" }
            },
            null,
            Carrier(),
            CancellationToken.None,
            (request, _, _, _, _, _) =>
            {
                childRequest = (JsonObject)request.DeepClone();
                return Task.FromResult(new JsonObject { ["outcome"] = new JsonObject { ["result"] = 7 } });
            });

        Assert.NotNull(childRequest);
        Assert.Null(childRequest!["trustedContext"]);
        Assert.Equal("child-capability", childRequest["subject"]!.GetValue<string>());
        Assert.Equal("terminated", envelope!["disposition"]!.GetValue<string>());
        Assert.Equal(7, envelope["result"]!.GetValue<int>());
    }

    [Fact]
    public async Task A_verified_carrier_narrows_the_parent_context_into_a_child_inheritance_wrapper()
    {
        var parent = SealedParent();
        var decision = ParentDecision(parent);
        Assert.Equal(TrustedInvocationAuthority.Allow, decision["disposition"]!.GetValue<string>());
        JsonObject? childRequest = null;

        await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            ProviderConfiguration(),
            new JsonObject
            {
                ["capabilityId"] = "apply-declared-change",
                ["namespace"] = "sidefx:capabilities",
                ["input"] = new JsonObject { ["greeting"] = "hello" }
            },
            null,
            Carrier(parent, decision),
            CancellationToken.None,
            (request, _, _, _, _, _) =>
            {
                childRequest = (JsonObject)request.DeepClone();
                return Task.FromResult(new JsonObject { ["outcome"] = new JsonObject { ["result"] = "child" } });
            });

        var wrapper = Assert.IsType<JsonObject>(childRequest!["trustedContext"]);
        Assert.Equal(
            ["authority", "budgets", "delegationType", "inheritedFrom", "parent", "scope"],
            wrapper.Select(member => member.Key).OrderBy(key => key, StringComparer.Ordinal));
        Assert.Equal(TrustedInvocationAuthority.InheritanceVersion, wrapper["delegationType"]!.GetValue<string>());
        Assert.Equal(ParentContextRef, wrapper["inheritedFrom"]!.GetValue<string>());
        var scope = wrapper["scope"]!.AsObject();
        Assert.Equal("sidefx:capabilities", scope["namespace"]!.GetValue<string>());
        Assert.Equal("apply-declared-change", scope["capabilityId"]!.GetValue<string>());
        Assert.Null(scope["scenarioId"]);
        Assert.Equal("invoke", scope["operation"]!.GetValue<string>());
        Assert.Equal(1, wrapper["budgets"]!["effects"]!.GetValue<long>());
        Assert.Equal(5, wrapper["budgets"]!["steps"]!.GetValue<long>());
        Assert.Equal(30000, wrapper["budgets"]!["timeMs"]!.GetValue<long>());
        Assert.Equal(ParentGeneration, wrapper["authority"]!["generation"]!.GetValue<string>());
        Assert.Equal(TrustedInvocationAuthority.RequestDigest(childRequest!),
            wrapper["authority"]!["requestDigest"]!.GetValue<string>());
        // The child carries the inheritance wrapper, never the raw parent context.
        Assert.Null(wrapper["seal"]);
        Assert.Null(wrapper["contextRef"]);
        Assert.True(JsonNode.DeepEquals(parent, wrapper["parent"]));

        // The child boot re-verifies the inherited wrapper against the child
        // framing and admits it, carrying the parent reference forward.
        var childFraming = TrustedInvocationAuthority.InvocationFraming(
            "apply-declared-change", "sidefx:capabilities", null, "invoke");
        var childDecision = TrustedInvocationAuthority.VerifyTrustedInvocation(
            wrapper,
            childFraming,
            new JsonObject
            {
                ["generation"] = ParentGeneration,
                ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(childRequest!)
            },
            Verification(),
            Now);
        Assert.Equal(TrustedInvocationAuthority.Allow, childDecision["disposition"]!.GetValue<string>());
        Assert.Equal(ParentContextRef, childDecision["inheritedFrom"]!.GetValue<string>());
        Assert.Equal("apply-declared-change", childDecision["capabilityId"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_crossing_under_a_verified_context_carries_the_narrowed_context_to_the_host()
    {
        // Resident delivery R6: a crossed request inherits the narrowed wrapper an
        // in-process nested request inherits, so the executing kernel verifies it.
        var parent = SealedParent();
        var decision = ParentDecision(parent);
        JsonObject? crossed = null;
        var scope = new DeliveryScope
        {
            WritePart = _ => 0,
            Detach = declared => declared,
            Crossings = new JsonArray(new JsonObject { ["capabilityId"] = "apply-declared-change", ["language"] = "python" }),
            Invoke = (declared, _) =>
            {
                crossed = (JsonObject)declared.DeepClone();
                return Task.FromResult<JsonNode?>(JsonValue.Create("child"));
            }
        };
        JsonNode? value;
        using (DeliveryScope.Enter(scope))
            value = await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
                ProviderConfiguration(),
                new JsonObject
                {
                    ["capabilityId"] = "apply-declared-change",
                    ["namespace"] = "sidefx:capabilities",
                    ["input"] = new JsonObject { ["greeting"] = "hello" }
                },
                null,
                Carrier(parent, decision),
                CancellationToken.None);

        Assert.Equal("child", value!["result"]!.GetValue<string>());
        Assert.Equal("python", crossed!["language"]!.GetValue<string>());
        var request = crossed["envelope"]!["request"]!.AsObject();
        Assert.Equal("apply-declared-change", request["subject"]!.GetValue<string>());
        var wrapper = Assert.IsType<JsonObject>(request["trustedContext"]);
        Assert.Equal(TrustedInvocationAuthority.InheritanceVersion, wrapper["delegationType"]!.GetValue<string>());
        Assert.Equal(ParentContextRef, wrapper["inheritedFrom"]!.GetValue<string>());
        Assert.Equal(TrustedInvocationAuthority.RequestDigest(request),
            wrapper["authority"]!["requestDigest"]!.GetValue<string>());
        var crossedDecision = TrustedInvocationAuthority.VerifyTrustedInvocation(
            wrapper,
            TrustedInvocationAuthority.InvocationFraming("apply-declared-change", "sidefx:capabilities", null, "invoke"),
            new JsonObject
            {
                ["generation"] = ParentGeneration,
                ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(request)
            },
            Verification(),
            Now);
        Assert.Equal(TrustedInvocationAuthority.Allow, crossedDecision["disposition"]!.GetValue<string>());
    }

    [Fact]
    public async Task A_child_framing_outside_the_parent_grant_refuses_before_any_child_execution()
    {
        var parent = SealedParent();
        var decision = ParentDecision(parent);
        var executed = false;

        async Task<JsonNode?> InvokeChildAsync(JsonObject input) =>
            await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
                ProviderConfiguration(), input, null, Carrier(parent, decision), CancellationToken.None,
                (_, _, _, _, _, _) =>
                {
                    executed = true;
                    return Task.FromResult(new JsonObject());
                });

        var notGranted = await Assert.ThrowsAsync<InvalidOperationException>(async () => await InvokeChildAsync(
            new JsonObject
            {
                ["capabilityId"] = "not-granted-capability",
                ["namespace"] = "sidefx:capabilities",
                ["input"] = new JsonObject()
            }));
        Assert.Equal(TrustedInvocationAuthority.ContextScopeMismatch, notGranted.Message);

        var namespaceOutside = await Assert.ThrowsAsync<InvalidOperationException>(async () => await InvokeChildAsync(
            new JsonObject
            {
                ["capabilityId"] = "apply-declared-change",
                ["namespace"] = "other:capabilities",
                ["input"] = new JsonObject()
            }));
        Assert.Equal(TrustedInvocationAuthority.ContextScopeMismatch, namespaceOutside.Message);
        Assert.False(executed);
    }

    private static async Task<(DataAccess DataAccess, JsonObject Request)> CompileBootFixtureAsync(
        JsonObject? trustedContext = null)
    {
        var sources = CapabilityShapedFixture.Value["sources"]!.AsObject();
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            sources, DeclaredCompileHarness.RunDeclaredGraphSource());
        var request = new JsonObject
        {
            ["object"] = "capability",
            ["verb"] = "compile",
            ["subject"] = DeclaredCompileHarness.CapabilityId(sources)
        };
        if (trustedContext is not null) request["trustedContext"] = trustedContext;
        return (dataAccess, request);
    }

    private static CarrierContext Carrier(JsonObject? trustedContext = null, JsonObject? trustedDecision = null)
    {
        var dataAccess = DataAccess.CreateAsync(
            (statement, input, options) => Task.FromResult<JsonNode?>(new JsonObject { ["recordsets"] = new JsonArray() }),
            new JsonObject { ["reads"] = new JsonArray() }).GetAwaiter().GetResult();
        return new CarrierContext
        {
            SdaRoot = RepositoryPaths.RepositoryRoot,
            DataAccess = dataAccess,
            InvocationChain = [],
            Host = KernelHostBindings.Empty,
            ReadQuery = new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            SessionEvidence = new ReadSessionEvidence(),
            TrustedContext = trustedContext,
            TrustedDecision = trustedDecision
        };
    }

    private static JsonObject ProviderConfiguration() => new()
    {
        ["capabilityIdPath"] = "capabilityId",
        ["requestPath"] = "input",
        ["namespacePath"] = "namespace",
        ["scenarioPath"] = "scenario",
        ["resultPath"] = "result",
        ["authoritySource"] = "DATABASE",
        ["lineageMode"] = "retain-nested-execution"
    };

    private static JsonObject ParentClaim() => new()
    {
        ["contextRef"] = ParentContextRef,
        ["version"] = TrustedInvocationAuthority.ContextVersion,
        ["subject"] = "subject:alpha",
        ["session"] = "session:alpha:1",
        ["issuer"] = "https://identity.example.test",
        ["audience"] = "sda-public-api",
        ["issuedAt"] = "2026-10-14T00:00:00.000Z",
        ["expiresAt"] = "2026-10-14T01:00:00.000Z",
        ["scope"] = new JsonObject
        {
            ["namespace"] = "sidefx:capabilities",
            ["capabilityId"] = "read-project-tracker",
            ["scenarioId"] = null,
            ["operation"] = "invoke"
        },
        ["authority"] = new JsonObject
        {
            ["generation"] = ParentGeneration,
            ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(ParentBusinessRequest)
        },
        ["budgets"] = new JsonObject { ["effects"] = 2, ["steps"] = 10, ["timeMs"] = 60000 },
        ["policy"] = new JsonObject { ["policyId"] = "policy:conformance", ["revision"] = "1" },
        ["delegation"] = new JsonObject
        {
            ["scope"] = new JsonObject
            {
                ["namespace"] = "sidefx:capabilities",
                ["capabilityId"] = new JsonArray("read-project-tracker", "apply-declared-change"),
                ["scenarioId"] = null,
                ["operation"] = "invoke"
            },
            ["budgets"] = new JsonObject { ["effects"] = 1, ["steps"] = 5, ["timeMs"] = 30000 }
        }
    };

    private static JsonObject SealedParent() =>
        TrustedInvocationAuthority.SealTrustedInvocationContext(ParentClaim(), ChannelKey, KeyId);

    private static JsonObject ParentDecision(JsonObject sealedParent) =>
        TrustedInvocationAuthority.VerifyTrustedInvocation(
            sealedParent,
            TrustedInvocationAuthority.InvocationFraming("read-project-tracker", "sidefx:capabilities", null, "invoke"),
            new JsonObject
            {
                ["generation"] = ParentGeneration,
                ["requestDigest"] = TrustedInvocationAuthority.RequestDigest(ParentBusinessRequest)
            },
            Verification(),
            Now);

    private static JsonObject Verification() => new()
    {
        ["channelKey"] = ChannelKey,
        ["keyId"] = KeyId
    };
}
