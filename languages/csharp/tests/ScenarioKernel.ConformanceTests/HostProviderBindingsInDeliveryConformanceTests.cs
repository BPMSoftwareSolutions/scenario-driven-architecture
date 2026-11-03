using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The host's provider bindings in a delivery (declared-read port rules D13-D15),
/// run the way the estate runs one: the execution delivery names the delivery
/// wrapper, and the graph runner compiles the delivered capability's SEJ sources
/// and executes the plan from its own overlay rules, which bind no mechanic of
/// the host's (conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json).
/// The host's provider authority declares its overlay rules and its providers,
/// every one a declared program as a host declares it. Each delivery is a full
/// invocation, executed, never a compile stop.
/// </summary>
public sealed class HostProviderBindingsInDeliveryConformanceTests : IDisposable
{
    private readonly string directory = Path.Combine(Path.GetTempPath(), "sda-host-provider-bindings-" + Guid.NewGuid().ToString("N"));

    public HostProviderBindingsInDeliveryConformanceTests() => Directory.CreateDirectory(directory);

    public void Dispose() => Directory.Delete(directory, true);

    private static JsonObject Fixture() => JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot,
        "conformance", "declared-read-port", "host-provider-bindings-in-delivery.v1.json")))!.AsObject();

    // A provider declared as a host declares one: a program over the platform's
    // own types, answering {"from": <from>}.
    private static JsonObject AnsweringProvider(string profileId, string from) => new()
    {
        ["providerProfileId"] = profileId,
        ["language"] = "csharp",
        ["type"] = "System.Text.Json.Nodes.JsonObject",
        ["method"] = ".ctor",
        ["assembly"] = "System.Text.Json",
        ["factory"] = true,
        ["effectClassification"] = "observation",
        ["operations"] = new JsonArray(new JsonObject
        {
            ["operationId"] = "answer",
            ["parameters"] = new JsonArray(),
            ["result"] = new JsonObject { ["from"] = "value" },
            ["program"] = new JsonArray(
                new JsonObject
                {
                    ["bind"] = "value",
                    ["invocation"] = "new System.Text.Json.Nodes.JsonObject, System.Text.Json",
                    ["arguments"] = new JsonArray(new JsonObject { ["op"] = "literal", ["value"] = null })
                },
                new JsonObject
                {
                    ["invocation"] = "value.Add",
                    ["arguments"] = new JsonArray(
                        new JsonObject { ["op"] = "literal", ["value"] = "from" },
                        new JsonObject { ["op"] = "literal", ["value"] = from })
                })
        })
    };

    // A declared program that answers its input unchanged.
    private static JsonObject PassingProvider(string profileId) => new()
    {
        ["providerProfileId"] = profileId,
        ["language"] = "csharp",
        ["type"] = "System.Text.Json.Nodes.JsonObject",
        ["method"] = ".ctor",
        ["assembly"] = "System.Text.Json",
        ["factory"] = true,
        ["effectClassification"] = "observation",
        ["operations"] = new JsonArray(new JsonObject
        {
            ["operationId"] = "pass",
            ["parameters"] = new JsonArray(new JsonObject { ["name"] = "request", ["source"] = "input", ["path"] = "" }),
            ["result"] = new JsonObject { ["from"] = "request" },
            ["program"] = new JsonArray()
        })
    };

    private static JsonArray HostProviders() => new(
        AnsweringProvider("conformance-host-echo", "host"),
        AnsweringProvider("conformance-shared.v2", "host"),
        PassingProvider("conformance-host-pass"));

    // The estate's runner, with its own copy of the shared provider among its providers.
    private static JsonObject Runner(JsonObject fixture)
    {
        var runner = (JsonObject)fixture["runDeclaredGraph"]!.DeepClone();
        ExecuteConfiguration(runner)["providers"]!.AsArray().Add(AnsweringProvider("conformance-shared", "estate"));
        return runner;
    }

    private static JsonObject ExecuteConfiguration(JsonObject runner) =>
        runner["interfaceAuthority"]!["portBindings"]!.AsArray().OfType<JsonObject>()
            .Single(binding => binding["portId"]!.GetValue<string>() == "execute")["configuration"]!.AsObject();

    // The host's provider authority: its overlay rules and declared providers (D15),
    // and, when a capability is bound at the port, the port's entry (D12, D13).
    private string ProviderAuthority(JsonArray overlayBindings, JsonArray declaredProviders, JsonObject? capabilityAtThePort = null)
    {
        var authority = new JsonObject
        {
            ["overlayBindings"] = overlayBindings.DeepClone(),
            ["declaredProviders"] = declaredProviders.DeepClone()
        };
        if (capabilityAtThePort is not null)
            authority["eventPorts"] = new JsonArray(new JsonObject
            {
                ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId,
                ["kind"] = "direct",
                ["invocation"] = "configuration",
                ["providerModule"] = "bootstrap/RequestNamedCapabilityInvocationProvider.cs",
                ["providerExport"] = "InvokeConfiguredCapability",
                ["configuration"] = new JsonObject { ["graphSource"] = capabilityAtThePort.DeepClone() }
            });
        var path = Path.Combine(directory, "provider-authority-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, authority.ToJsonString());
        return path;
    }

    private static KernelBootConfiguration Boot(string providerAuthorityPath) => new(
        RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
        new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
        1000, 600000, ProviderAuthorityPath: providerAuthorityPath);

    private static Task<DataAccess> SessionAsync(JsonObject fixture, JsonObject delivered, JsonObject runner,
        DeclaredReadProvider? atThePort = null, List<string>? authorityReads = null) =>
        DeclaredCompileHarness.DeclaredDataAccessAsync(delivered, runner, atThePort, null, authorityReads,
            fixture["executionDelivery"]!.AsObject());

    // A full invocation of the delivered capability, executed to its end.
    private static async Task<JsonObject> InvokeAsync(DataAccess session, string capabilityId, string providerAuthorityPath) =>
        await InvocationBoot.InvokeDeclaredCapabilityInSessionAsync(
            new JsonObject
            {
                ["object"] = "capability",
                ["verb"] = "invoke",
                ["subject"] = capabilityId,
                ["input"] = new JsonObject()
            },
            new ReadQuerySession(null!, null!, new JsonObject(), queryRowLimit: 1000),
            new ReadSessionEvidence(),
            session,
            RepositoryPaths.RepositoryRoot,
            new JsonObject(),
            providerAuthorityPath: providerAuthorityPath);

    private static async Task<string> FailureAsync(Func<Task<JsonObject>> invoke)
    {
        try
        {
            return (await invoke()).ToJsonString();
        }
        catch (Exception error)
        {
            return error.Message;
        }
    }

    // The delivered capability terminated with the expected output, and the
    // graph identity the delivery reports is the graph the run realized: one
    // overlay, from the runner's rules and the host's alike.
    private static void AssertTerminatedWith(JsonObject delivery, JsonNode expected)
    {
        var text = delivery.ToJsonString();
        Assert.True(delivery["disposition"]?.GetValue<string>() == "terminated", text);
        var result = delivery["outcome"]?["result"];
        Assert.True(JsonNode.DeepEquals(expected, result?["outcome"]), text);
        var realized = (result?["cellTestimony"] as JsonArray ?? [])
            .Select(entry => entry?["realizedGraphDigest"]?.GetValue<string>()).Distinct().ToArray();
        Assert.True(realized.Length == 1 && realized[0] is not null
            && realized[0] == delivery["outcome"]?["evidence"]?["graph"]?["realizedGraphDigest"]?.GetValue<string>(), text);
    }

    [Fact]
    public async Task A_delivered_capability_that_binds_a_host_declared_mechanic_runs()
    {
        // D15 in the delivery, not only at the port: the delivered capability's
        // own port binds the host's mechanic. The runner binds none of the host's
        // mechanics, so the plan is realized from the host's overlay rule and the
        // host's declared program, wherever the delivery realizes an overlay.
        var fixture = Fixture();
        var delivered = fixture["deliveredHostMechanic"]!.AsObject();
        var authority = ProviderAuthority(fixture["hostOverlayBindings"]!.AsArray(), HostProviders());
        var session = await SessionAsync(fixture, delivered, Runner(fixture));

        var outcome = await InvokeAsync(session, "conformance-host-echo", authority);

        AssertTerminatedWith(outcome, fixture["hostOutput"]!);
    }

    [Fact]
    public async Task A_host_declared_provider_that_is_a_declared_program_runs_at_the_port()
    {
        // D13-D15: the capability bound at the port binds a host mechanic whose
        // provider is a declared program, the form every host provider takes. The
        // program passes the read request on, and the built-in read step answers
        // it in the delivery's session: the port answers as the built-in reads do.
        var fixture = Fixture();
        var runner = Runner(fixture);
        var delivered = fixture["deliveredHostMechanic"]!.AsObject();
        var authority = ProviderAuthority(fixture["hostOverlayBindings"]!.AsArray(), HostProviders(),
            fixture["atThePortDeclaredProgram"]!.AsObject());
        var reads = new List<string>();
        var served = await SessionAsync(fixture, delivered, runner, DeclaredReadPort.Resolve(Boot(authority)), reads);
        var builtIn = await SessionAsync(fixture, delivered, runner);

        Assert.True(JsonNode.DeepEquals(
            await builtIn.ReadAsync("execution-delivery", null), await served.ReadAsync("execution-delivery", null)));
        var selection = new JsonObject { ["capabilityId"] = "conformance-host-echo" };
        Assert.True(JsonNode.DeepEquals(
            await builtIn.ReadAsync("capability-authority", selection), await served.ReadAsync("capability-authority", selection)));
        // The port ran the capability through the runner, and the read it passed
        // on reached the delivery's session.
        Assert.Contains("run-declared-graph", reads);
        Assert.Contains("conformance-host-echo", reads);
    }

    [Fact]
    public async Task A_host_identity_runs_beside_the_estate_runners_copy_of_its_provider()
    {
        // The host's own version of a provider whose copy the estate's runner
        // already binds: under a new identity it is no duplicate, the capability
        // bound to it runs the host's program, and the capability bound to the
        // estate's copy still runs the estate's.
        var fixture = Fixture();
        var runner = Runner(fixture);
        var authority = ProviderAuthority(fixture["hostOverlayBindings"]!.AsArray(), HostProviders());

        var estates = await InvokeAsync(await SessionAsync(fixture, fixture["deliveredSharedV1"]!.AsObject(), runner),
            "conformance-shared-v1", authority);
        AssertTerminatedWith(estates, fixture["estateOutput"]!);

        var hosts = await InvokeAsync(await SessionAsync(fixture, fixture["deliveredSharedV2"]!.AsObject(), runner),
            "conformance-shared-v2", authority);
        AssertTerminatedWith(hosts, fixture["hostOutput"]!);
    }

    [Fact]
    public async Task A_host_rule_for_a_mechanic_the_estate_runner_binds_is_refused()
    {
        // D15: the host never overrides the estate's runner. A host rule for the
        // mechanic the runner binds, or a host provider under the runner's
        // profile, is refused by name when a delivery runs.
        var fixture = Fixture();
        var runner = Runner(fixture);
        var delivered = fixture["deliveredSharedV1"]!.AsObject();

        var rules = fixture["hostOverlayBindings"]!.AsArray().DeepClone().AsArray();
        rules.Add(fixture["hostRuleForTheEstateCopy"]!.DeepClone());
        var ruleRefused = await FailureAsync(async () =>
            await InvokeAsync(await SessionAsync(fixture, delivered, runner), "conformance-shared-v1",
                ProviderAuthority(rules, HostProviders())));

        var providers = HostProviders();
        providers.Add(AnsweringProvider("conformance-shared", "host"));
        var providerRefused = await FailureAsync(async () =>
            await InvokeAsync(await SessionAsync(fixture, delivered, runner), "conformance-shared-v1",
                ProviderAuthority(fixture["hostOverlayBindings"]!.AsArray(), providers)));

        Assert.Equal("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-shared-port.v1", ruleRefused);
        Assert.Equal("PROVIDER_AUTHORITY_DUPLICATE:conformance-shared", providerRefused);
    }

    [Fact]
    public async Task A_capability_answered_from_the_hosts_own_source_runs_its_host_mechanic_and_reports_the_pin()
    {
        // The host's whole shape: the capability bound at the port answers the
        // owned capability's reads from its own source under the pin, and passes
        // every other read to the built-in read step through a selection. The
        // delivered capability is the owned one, and it binds a host mechanic.
        // Its own reads never reach the estate; the runner's do, in the session.
        var fixture = Fixture();
        var runner = Runner(fixture);
        var authority = ProviderAuthority(fixture["hostOverlayBindings"]!.AsArray(), HostProviders(),
            fixture["hostDeclaredRead"]!.AsObject());
        var authorityReads = new List<string>();
        var session = await SessionAsync(fixture, fixture["deliveredHostMechanic"]!.AsObject(), runner,
            DeclaredReadPort.Resolve(Boot(authority)), authorityReads);

        var outcome = await InvokeAsync(session, "conformance-owned", authority);

        AssertTerminatedWith(outcome, fixture["hostOutput"]!);
        AssertAuthorities(outcome, fixture["pin"]!.GetValue<string>());
        Assert.DoesNotContain("conformance-owned", authorityReads);
        Assert.Contains("run-declared-graph", authorityReads);
    }

    // The delivery reports the pin for the owned capability's authority and the
    // session's identity for the runner's.
    private static void AssertAuthorities(JsonObject delivery, string pin)
    {
        var text = delivery.ToJsonString();
        var authorities = (delivery["outcome"]?["evidence"]?["authorities"] as JsonArray ?? []).OfType<JsonObject>().ToArray();
        JsonObject[] Of(string capabilityId) =>
            authorities.Where(identity => identity["capabilityId"]?.GetValue<string>() == capabilityId).ToArray();
        var owned = Of("conformance-owned");
        Assert.True(owned.Length > 0 && owned.All(identity =>
            identity["snapshotId"]?.GetValue<string>() == pin
            && identity["projectionDigest"]?.GetValue<string>() == pin
            && identity["viewDefinitionDigest"]?.GetValue<string>() == pin), text);
        var graphRunner = Of("run-declared-graph");
        Assert.True(graphRunner.Length > 0 && graphRunner.All(identity =>
            identity["snapshotId"]?.GetValue<string>() == DeclaredCompileHarness.SessionSnapshotId), text);
    }
}
