using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The host-selected declared-read provider the conformance host binds to
/// sda-kernel-declared-read-port.v1. It answers with whatever the test installs.
/// </summary>
public static class DeclaredReadPortFixtureProvider
{
    public static Func<JsonObject, BuiltInDeclaredRead, Task<JsonObject>>? Answer { get; set; }

    public static JsonObject? LastConfiguration { get; private set; }

    public static Task<JsonObject> Read(JsonObject configuration, JsonObject input, BuiltInDeclaredRead builtInRead)
    {
        LastConfiguration = (JsonObject)configuration.DeepClone();
        return (Answer ?? throw new InvalidOperationException("DECLARED_READ_FIXTURE_NOT_INSTALLED"))(input, builtInRead);
    }
}

/// <summary>
/// A host provider that keeps state of its own: it counts the reads it serves
/// and passes each one through to the delivery's session.
/// </summary>
public static class ProcessStateFixtureProvider
{
    private static int calls;

    public static int Calls => Volatile.Read(ref calls);

    public static Task<JsonObject> Read(JsonObject configuration, JsonObject input, BuiltInDeclaredRead builtInRead)
    {
        Interlocked.Increment(ref calls);
        return builtInRead(input);
    }
}

/// <summary>
/// The host-declared provider the conformance host binds through its provider
/// authority's declaredProviders: it returns its input and counts its calls.
/// </summary>
public static class HostRequestFixtureProvider
{
    public static int Calls { get; set; }

    public static ValueTask<GraphProviderOutcome> Invoke(JsonNode? input, GraphExecutionContext context, CancellationToken cancellationToken)
    {
        Calls++;
        return ValueTask.FromResult(new GraphProviderOutcome(input?.DeepClone()));
    }
}

/// <summary>
/// The kernel's declared reads as one generic operation on a host-selected
/// provider (ADR-0020; rules D1-D16): a provider bound through a host provider
/// authority resolves through the generic resolver, serves every declared read of
/// a delivery as declared-read-request.v1, and its result's identity is the
/// capability authority's identity. The kernel adds no statement and chooses no
/// source. The carrier path is the compile harness; no database is reached.
/// </summary>
public sealed class DeclaredReadPortConformanceTests : IDisposable
{
    private const string Pin = "sha256:2222222222222222222222222222222222222222222222222222222222222222";
    private readonly string directory = Path.Combine(Path.GetTempPath(), "sda-declared-read-port-" + Guid.NewGuid().ToString("N"));

    public DeclaredReadPortConformanceTests() => Directory.CreateDirectory(directory);

    public void Dispose()
    {
        DeclaredReadPortFixtureProvider.Answer = null;
        Directory.Delete(directory, true);
    }

    private KernelBootConfiguration Boot(bool bound, JsonObject? configuration = null,
        string providerModule = "DeclaredReadPortFixtureProvider.cs", string providerExport = "Read",
        JsonObject? sections = null)
    {
        string? providerAuthority = null;
        if (bound)
        {
            providerAuthority = Path.Combine(directory, "provider-authority-" + Guid.NewGuid().ToString("N") + ".json");
            var entry = new JsonObject
            {
                ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId,
                ["kind"] = "direct",
                ["invocation"] = "configuration",
                ["providerModule"] = providerModule,
                ["providerExport"] = providerExport
            };
            if (configuration is not null) entry["configuration"] = configuration.DeepClone();
            var authority = sections is null ? new JsonObject() : (JsonObject)sections.DeepClone();
            authority["eventPorts"] = new JsonArray(entry);
            File.WriteAllText(providerAuthority, authority.ToJsonString());
        }
        return new KernelBootConfiguration(
            RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
            new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
            1000, 600000, ProviderAuthorityPath: providerAuthority);
    }

    private sealed class LeaseSession(ResidentEnvelopeLease lease) : IResidentSession
    {
        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken) => Task.FromResult(lease);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static async Task<DataAccess> BuiltInAsync()
    {
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        return await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
    }

    private static async Task<JsonObject> DeliverAsync(KernelBootConfiguration boot, DataAccess dataAccess,
        JsonObject? commandOperations = null)
    {
        var output = new StringWriter();
        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = boot,
            Input = new StringReader(new JsonObject
            {
                ["deliveryType"] = "sfx-command-delivery.v1",
                ["operation"] = "capability compile",
                ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = "port-served" }
            }.ToJsonString() + "\n"),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = 60000,
            Session = new LeaseSession(new ResidentEnvelopeLease
            {
                Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                Evidence = new ReadSessionEvidence(),
                DataAccess = dataAccess,
                SetupMs = 0,
                CompleteAsync = _ => Task.CompletedTask
            }),
            CommandOperations = commandOperations ?? DeclaredCompileHarness.CompileVocabulary(),
            OutputContext = new JsonObject
            {
                ["json"] = false, ["envelope"] = true, ["developerEvidence"] = true,
                ["displayExplicit"] = false, ["compactOutput"] = true
            }
        });
        Assert.Equal(0, exit);
        return JsonNode.Parse(output.ToString().Trim())!.AsObject();
    }

    private static JsonObject WithoutEvidence(JsonObject line)
    {
        var outcome = (JsonObject)line["outcome"]!.DeepClone();
        outcome.Remove("evidence");
        return outcome;
    }

    [Fact]
    public async Task Every_declared_read_of_a_delivery_reaches_the_bound_provider()
    {
        // The host's provider answers from its own source: here the same
        // declarations the built-in harness reads, under the host's pin.
        var source = await BuiltInAsync();
        var requests = new List<JsonObject>();
        DeclaredReadPortFixtureProvider.Answer = (request, _) =>
        {
            requests.Add((JsonObject)request.DeepClone());
            var answered = source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject).GetAwaiter().GetResult();
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return Task.FromResult(answered);
        };
        var boot = Boot(bound: true);
        var provider = DeclaredReadPort.Resolve(boot);
        Assert.NotNull(provider);
        var served = await DataAccess.CreateAsync(
            (_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: provider);

        var line = await DeliverAsync(boot, served);
        var builtIn = await DeliverAsync(Boot(bound: false), await BuiltInAsync());

        Assert.Equal("terminated", line["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(WithoutEvidence(builtIn), WithoutEvidence(line)));
        Assert.NotEmpty(requests);
        foreach (var request in requests)
        {
            Assert.All(request.Select(member => member.Key), key => Assert.Contains(key, new[] { "readId", "input", "options" }));
            if (request["options"] is JsonObject options)
                Assert.All(options.Select(member => member.Key), key => Assert.Contains(key, new[] { "rowLimit", "retainObjects" }));
        }
        Assert.Contains(requests, request => request["readId"]!.GetValue<string>() == "capability-authority");
        Assert.Contains(requests, request => request["readId"]!.GetValue<string>() == "execution-delivery"
            && !request.ContainsKey("input"));
    }

    [Fact]
    public async Task The_provider_identity_is_the_capability_authority_identity()
    {
        // The identity a delivery reports for the capability it ran is the
        // assembled authority's (D6); a provider answering from a pinned bundle
        // names its pin there.
        var source = await BuiltInAsync();
        DeclaredReadPortFixtureProvider.Answer = (request, _) =>
        {
            var answered = source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject).GetAwaiter().GetResult();
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return Task.FromResult(answered);
        };
        var served = await DataAccess.CreateAsync((_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: DeclaredReadPort.Resolve(Boot(bound: true)));

        var bundle = await AuthorityRead.ReadAuthorityAsync(served, new JsonObject { ["capabilityId"] = "port-served" });

        Assert.Equal(Pin, bundle.Authority["snapshotId"]!.GetValue<string>());
        Assert.Equal(Pin, bundle.Authority["projectionDigest"]!.GetValue<string>());
    }

    private static async Task<DataAccess> HarnessAsync(DeclaredReadProvider? declaredRead, Action? onBuiltInRead,
        JsonObject? runDeclaredGraphSource = null, List<string>? authorityReads = null, JsonObject? executionDelivery = null)
    {
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        return await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), runDeclaredGraphSource ?? DeclaredCompileHarness.RunDeclaredGraphSource(),
            declaredRead, onBuiltInRead, authorityReads, executionDelivery);
    }

    [Fact]
    public async Task A_provider_that_passes_every_read_through_serves_the_delivery_from_its_own_session()
    {
        // D9: every read the provider sends on is answered by the built-in reads
        // of the delivery's own data access, so the delivery keeps one session.
        var passed = 0;
        DeclaredReadPortFixtureProvider.Answer = (request, builtInRead) =>
        {
            passed++;
            return builtInRead(request);
        };
        var builtInReads = 0;
        var boot = Boot(bound: true);
        var served = await HarnessAsync(DeclaredReadPort.Resolve(boot), () => builtInReads++);

        var line = await DeliverAsync(boot, served);
        var builtIn = await DeliverAsync(Boot(bound: false), await BuiltInAsync());

        Assert.Equal("terminated", line["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(WithoutEvidence(builtIn), WithoutEvidence(line)));
        Assert.True(passed > 0);
        Assert.Equal(passed, builtInReads);
    }

    [Fact]
    public async Task A_provider_routes_each_read_to_its_bundle_or_through_the_delivery_session()
    {
        var source = await BuiltInAsync();
        DeclaredReadPortFixtureProvider.Answer = async (request, builtInRead) =>
        {
            if (request["readId"]!.GetValue<string>() == "execution-delivery") return await builtInRead(request);
            var answered = await source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject);
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return answered;
        };
        var builtInReads = 0;
        var served = await HarnessAsync(DeclaredReadPort.Resolve(Boot(bound: true)), () => builtInReads++);

        var delivery = await served.ReadAsync("execution-delivery", null);
        var bundle = await AuthorityRead.ReadAuthorityAsync(served, new JsonObject { ["capabilityId"] = "port-served" });

        Assert.NotEqual(Pin, delivery["snapshotId"]!.GetValue<string>());
        Assert.Equal(1, builtInReads);
        Assert.Equal(Pin, bundle.Authority["snapshotId"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_pass_through_serves_only_reads_the_delivery_declares()
    {
        DeclaredReadPortFixtureProvider.Answer = (request, builtInRead) => builtInRead(new JsonObject { ["readId"] = "undeclared-read" });
        var served = await HarnessAsync(DeclaredReadPort.Resolve(Boot(bound: true)), null);

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("DATA_ACCESS_READ_NOT_DECLARED:undeclared-read", refused.Message);
    }

    [Fact]
    public void Nothing_bound_resolves_no_provider()
    {
        Assert.Null(DeclaredReadPort.Resolve(Boot(bound: false)));
    }

    [Fact]
    public async Task A_result_without_recordsets_is_refused()
    {
        var source = await BuiltInAsync();
        DeclaredReadPortFixtureProvider.Answer = (_, _) => Task.FromResult(new JsonObject { ["snapshotId"] = Pin });
        var served = await DataAccess.CreateAsync((_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: DeclaredReadPort.Resolve(Boot(bound: true)));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("DECLARED_READ_RESULT_INVALID:execution-delivery", refused.Message);
    }

    [Fact]
    public async Task A_provider_failure_fails_the_read()
    {
        var source = await BuiltInAsync();
        DeclaredReadPortFixtureProvider.Answer = (_, _) => throw new InvalidOperationException("HOST_READ_FAILED");
        var served = await DataAccess.CreateAsync((_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: DeclaredReadPort.Resolve(Boot(bound: true)));

        var failed = await Assert.ThrowsAsync<InvalidOperationException>(
            () => served.ReadAsync("capability-authority", new JsonObject { ["capabilityId"] = "port-served" }));
        Assert.Equal("HOST_READ_FAILED", failed.Message);
    }

    // The host's routing (request section 6): one capability answered from its
    // pinned source, every other read through the delivery's own session.
    private static Func<JsonObject, BuiltInDeclaredRead, Task<JsonObject>> PinOwned(DataAccess source, string owned) =>
        async (request, builtInRead) =>
        {
            if (request["input"]?["capabilityId"]?.GetValue<string>() != owned) return await builtInRead(request);
            var answered = await source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject);
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return answered;
        };

    // The compile operation without its declared stop: the delivery runs
    // run-declared-graph to the end and reports its evidence.
    private static JsonObject RunVocabulary()
    {
        var vocabulary = DeclaredCompileHarness.CompileVocabulary();
        vocabulary["operations"]!["compile"]!.AsObject().Remove("stopWhen");
        return vocabulary;
    }

    [Fact]
    public async Task One_delivery_runs_capabilities_from_two_sources()
    {
        // D10: the delivered capability comes from the pinned source and
        // run-declared-graph through the delivery's own session. Each is
        // coherent with its own reads, and the evidence names each one's source.
        DeclaredReadPortFixtureProvider.Answer = PinOwned(await BuiltInAsync(), "port-served");
        var boot = Boot(bound: true);
        var served = await HarnessAsync(DeclaredReadPort.Resolve(boot), null);

        var line = await DeliverAsync(boot, served, RunVocabulary());
        var builtIn = await DeliverAsync(Boot(bound: false), await BuiltInAsync(), RunVocabulary());

        Assert.Equal("terminated", line["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(WithoutEvidence(builtIn), WithoutEvidence(line)));
        var evidence = line["outcome"]!["evidence"]!;
        Assert.Equal(Pin, evidence["snapshotId"]!.GetValue<string>());
        var authorities = evidence["authorities"]!.AsArray();
        Assert.Equal(new[] { "port-served", "run-declared-graph" },
            authorities.Select(identity => identity!["capabilityId"]!.GetValue<string>()));
        Assert.Equal(Pin, authorities[0]!["snapshotId"]!.GetValue<string>());
        Assert.Equal(DeclaredCompileHarness.SessionSnapshotId, authorities[1]!["snapshotId"]!.GetValue<string>());
    }

    [Fact]
    public async Task Mechanics_stand_in_only_for_a_capability_of_the_same_source()
    {
        // D10: a capability reads its own mechanics unless the carried ones
        // share its authority identity; same-source mechanics still save the read.
        var routed = PinOwned(await BuiltInAsync(), "port-served");
        var reads = new List<string>();
        DeclaredReadPortFixtureProvider.Answer = (request, builtInRead) =>
        {
            reads.Add(request["readId"]!.GetValue<string>() + ":" + request["input"]?["capabilityId"]?.GetValue<string>());
            return routed(request, builtInRead);
        };
        var served = await HarnessAsync(DeclaredReadPort.Resolve(Boot(bound: true)), null);
        var pinned = await AuthorityRead.ReadAuthorityAsync(served, new JsonObject { ["capabilityId"] = "port-served" });

        reads.Clear();
        var runner = await AuthorityRead.ReadAuthorityAsync(
            served, new JsonObject { ["capabilityId"] = "run-declared-graph" }, mechanics: pinned.Mechanics);
        Assert.Contains("mechanic-definitions:run-declared-graph", reads);
        Assert.Equal(DeclaredCompileHarness.SessionSnapshotId, runner.Mechanics["snapshotId"]!.GetValue<string>());

        reads.Clear();
        var again = await AuthorityRead.ReadAuthorityAsync(
            served, new JsonObject { ["capabilityId"] = "port-served" }, mechanics: pinned.Mechanics);
        Assert.DoesNotContain("mechanic-definitions:port-served", reads);
        Assert.Same(pinned.Mechanics, again.Mechanics);
    }

    [Fact]
    public async Task A_request_named_dispatch_assembles_its_capability_from_its_own_source()
    {
        // D10: a carrier holding the pinned source's mechanics dispatches a
        // capability the delivery's session serves. The declared-operations
        // route carries the mechanics; the dispatched capability is assembled
        // from its own reads and runs.
        DeclaredReadPortFixtureProvider.Answer = PinOwned(await BuiltInAsync(), "port-served");
        var served = await HarnessAsync(DeclaredReadPort.Resolve(Boot(bound: true)), null);
        var pinned = await AuthorityRead.ReadAuthorityAsync(
            served, new JsonObject { ["capabilityId"] = "port-served" }, retainObjects: false, documents: false);
        var carrier = new CarrierContext
        {
            SdaRoot = RepositoryPaths.RepositoryRoot,
            DataAccess = served,
            Mechanics = pinned.Mechanics,
            InvocationChain = ["port-served"]
        };

        var envelope = await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(
            new JsonObject
            {
                ["capabilityIdPath"] = "capabilityId", ["requestPath"] = "input", ["namespacePath"] = "namespace",
                ["scenarioPath"] = "scenario", ["resultPath"] = "result",
                ["authoritySource"] = "DATABASE", ["lineageMode"] = "retain-nested-execution"
            },
            new JsonObject { ["capabilityId"] = "run-declared-graph", ["input"] = pinned.GraphSource.DeepClone() },
            null, carrier, CancellationToken.None);

        Assert.Equal("terminated", envelope!["disposition"]!.GetValue<string>());
        Assert.NotNull(envelope["result"]?["canonicalGraph"]);
        var dispatched = AuthorityRead.AuthoritiesSince(served, 0)
            .Single(identity => identity!["capabilityId"]!.GetValue<string>() == "run-declared-graph")!;
        Assert.Equal(DeclaredCompileHarness.SessionSnapshotId, dispatched["snapshotId"]!.GetValue<string>());
    }

    [Fact]
    public async Task The_binding_configuration_reaches_the_provider()
    {
        // D12: the port's binding declares its configuration, and the kernel
        // passes it to the provider unchanged.
        DeclaredReadPortFixtureProvider.Answer = (request, builtInRead) => builtInRead(request);
        var configuration = new JsonObject { ["declared"] = new JsonObject { ["by"] = "the host binding" } };
        var served = await HarnessAsync(DeclaredReadPort.Resolve(Boot(bound: true, configuration)), null);

        await served.ReadAsync("execution-delivery", null);

        Assert.True(JsonNode.DeepEquals(configuration, DeclaredReadPortFixtureProvider.LastConfiguration));
    }

    [Fact]
    public async Task A_provider_module_s_state_lives_as_long_as_the_process()
    {
        // Resident delivery R1: the resolver loads a provider module once per
        // process, so a later resolution sees the state an earlier one left.
        var boot = Boot(bound: true, providerModule: "ProcessStateFixtureProvider.cs");
        var before = ProcessStateFixtureProvider.Calls;
        var host = new KernelHostBindings
        {
            Metadata = new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot },
            BuiltInDeclaredRead = _ => Task.FromResult(new JsonObject { ["recordsets"] = new JsonArray() })
        };
        foreach (var expected in new[] { 1, 2 })
        {
            var (mechanic, _) = MechanicRegistry.ResolvePlatformBinding(
                new JsonObject { ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId },
                RepositoryPaths.RepositoryRoot, new Dictionary<string, GraphProvider>(), host: host,
                providerAuthorityPath: boot.ProviderAuthorityPath) ?? throw new InvalidOperationException("NOT_BOUND");
            await mechanic(new JsonObject(), new JsonObject { ["readId"] = "execution-delivery" }, null);
            Assert.Equal(before + expected, ProcessStateFixtureProvider.Calls);
        }
    }

    // The estate's shape (conformance/declared-read-port/declared-capability-at-the-port.v1.json):
    // the execution delivery names the delivery wrapper, and the graph runner
    // compiles the capability's sources and executes them from its own overlay
    // rules, which bind neither the host's mechanic nor the built-in read step.
    private static JsonObject AtThePort() => JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot,
        "conformance", "declared-read-port", "declared-capability-at-the-port.v1.json")))!.AsObject();

    private static JsonObject HostProvider(JsonObject fixture) => new()
    {
        ["providerProfileId"] = fixture["hostProviderProfileId"]!.DeepClone(),
        ["type"] = typeof(HostRequestFixtureProvider).FullName,
        ["method"] = nameof(HostRequestFixtureProvider.Invoke)
    };

    // The host's provider authority: the port bound to the generic
    // capability-invocation provider with the host capability's sources, and
    // the host's own overlay rule and provider (D15).
    private KernelBootConfiguration HostBoot(JsonObject fixture, JsonObject? graphSource) => Boot(bound: true,
        graphSource is null ? new JsonObject() : new JsonObject { ["graphSource"] = graphSource.DeepClone() },
        providerModule: "bootstrap/RequestNamedCapabilityInvocationProvider.cs", providerExport: "InvokeConfiguredCapability",
        sections: new JsonObject
        {
            ["overlayBindings"] = fixture["hostOverlayBindings"]!.DeepClone(),
            ["declaredProviders"] = new JsonArray(HostProvider(fixture))
        });

    private static JsonObject ExecuteConfiguration(JsonObject runDeclaredGraph) =>
        runDeclaredGraph["interfaceAuthority"]!["portBindings"]!.AsArray().OfType<JsonObject>()
            .Single(binding => binding["portId"]!.GetValue<string>() == "execute")["configuration"]!.AsObject();

    [Fact]
    public async Task A_declared_capability_bound_at_the_port_answers_every_read()
    {
        // D13-D15, as the estate runs it: the bound capability's sources run
        // through the declared graph runner, never the delivery wrapper the
        // execution delivery names; its host mechanic is realized from the
        // host's overlay rule and provider, and its built-in read step from the
        // kernel's own rule. Its answers equal the built-in reads, and its own
        // reads are served by the delivery's session, never the port.
        var fixture = AtThePort();
        var runner = fixture["runDeclaredGraph"]!.AsObject();
        var delivery = fixture["executionDelivery"]!.AsObject();
        HostRequestFixtureProvider.Calls = 0;
        var authorityReads = new List<string>();
        var served = await HarnessAsync(DeclaredReadPort.Resolve(HostBoot(fixture, fixture["hostCapability"]!.AsObject())),
            null, runner, authorityReads, delivery);
        var builtIn = await HarnessAsync(null, null, runner, executionDelivery: delivery);

        Assert.True(JsonNode.DeepEquals(
            await builtIn.ReadAsync("execution-delivery", null), await served.ReadAsync("execution-delivery", null)));
        var selection = new JsonObject { ["capabilityId"] = "port-served" };
        Assert.True(JsonNode.DeepEquals(
            await builtIn.ReadAsync("capability-authority", selection), await served.ReadAsync("capability-authority", selection)));
        Assert.Equal(2, HostRequestFixtureProvider.Calls);
        Assert.Contains("run-declared-graph", authorityReads);
        Assert.Contains("port-served", authorityReads);
    }

    // ---- A warm envelope pays no extra round trips for a provider at the port. ----

    // A resident session's envelopes: each one a fresh data access on the same
    // stub session, under the declaration generation and pin the test holds,
    // counting the queries the session serves.
    private sealed class CountingSession(Func<Action, Task<DataAccess>> create, DeclarationCache cache) : IResidentSession
    {
        public List<int> Queries { get; } = [];

        public JsonObject Generation { get; set; } = new() { ["declarationGeneration"] = "g1", ["snapshotId"] = Pin };

        public async Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
        {
            var envelope = Queries.Count;
            Queries.Add(0);
            var dataAccess = await create(() => Queries[envelope]++);
            dataAccess.Declarations = cache.Begin((JsonObject)Generation.DeepClone());
            return new ResidentEnvelopeLease
            {
                Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                Evidence = new ReadSessionEvidence(),
                DataAccess = dataAccess,
                SetupMs = 0,
                CompleteAsync = _ => Task.CompletedTask
            };
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static async Task<List<JsonObject>> DeliverEnvelopesAsync(KernelBootConfiguration boot, IResidentSession session, int envelopes)
    {
        var line = new JsonObject
        {
            ["deliveryType"] = "sfx-command-delivery.v1",
            ["operation"] = "capability compile",
            ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = "port-served" }
        }.ToJsonString() + "\n";
        var output = new StringWriter();
        // No vocabulary is supplied: the resident loop reads it, as the host's does.
        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = boot,
            Input = new StringReader(string.Concat(Enumerable.Repeat(line, envelopes))),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = 60000,
            Session = session,
            OutputContext = new JsonObject
            {
                ["json"] = false, ["envelope"] = true, ["developerEvidence"] = true,
                ["displayExplicit"] = false, ["compactOutput"] = true
            }
        });
        Assert.Equal(0, exit);
        return output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries)
            .Select(text => JsonNode.Parse(text)!.AsObject()).ToList();
    }

    private async Task<(CountingSession Session, List<JsonObject> Lines)> WarmDeliveryAsync(bool bound, int envelopes = 3)
    {
        var fixture = AtThePort();
        var runner = fixture["runDeclaredGraph"]!.AsObject();
        var delivery = fixture["executionDelivery"]!.AsObject();
        var sources = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!["sources"]!.AsObject();
        var boot = bound ? HostBoot(fixture, fixture["hostCapability"]!.AsObject()) : Boot(bound: false);
        var declaredRead = bound ? DeclaredReadPort.Resolve(boot) : null;
        var session = new CountingSession(onQuery => DeclaredCompileHarness.DeclaredDataAccessAsync(
            sources, runner, declaredRead, onQuery, executionDelivery: delivery), new DeclarationCache());
        return (session, await DeliverEnvelopesAsync(boot, session, envelopes));
    }

    [Fact]
    public async Task A_warm_envelope_makes_the_same_queries_bound_or_unbound()
    {
        // A warm envelope makes no read the declaration cache could serve, with
        // or without a provider at the port: the command vocabulary, and the
        // configured capability's execution delivery and runner, resolve once
        // per generation and pin. Its answer is the cold envelope's.
        var (unbound, unboundLines) = await WarmDeliveryAsync(bound: false);
        HostRequestFixtureProvider.Calls = 0;
        var (bound, boundLines) = await WarmDeliveryAsync(bound: true);

        Assert.True(unbound.Queries[0] > 0);
        Assert.Equal([0, 0], unbound.Queries.Skip(1));
        Assert.Equal(unbound.Queries.Skip(1), bound.Queries.Skip(1));
        foreach (var line in unboundLines.Concat(boundLines))
            Assert.True(JsonNode.DeepEquals(WithoutEvidence(unboundLines[0]), WithoutEvidence(line)));
        foreach (var line in boundLines.Skip(1))
            Assert.Equal(0, line["outcome"]!["evidence"]!["declarations"]!["read"]!.GetValue<int>());
        Assert.True(HostRequestFixtureProvider.Calls > 0);
    }

    [Fact]
    public async Task A_changed_generation_reads_the_vocabulary_again()
    {
        // Once per generation, not once per process: a new pin reads again.
        var fixture = AtThePort();
        var sources = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!["sources"]!.AsObject();
        var cache = new DeclarationCache();
        var vocabularyReads = 0;
        async Task<int> EnvelopeAsync(string pin)
        {
            var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(sources, fixture["runDeclaredGraph"]!.AsObject());
            dataAccess.Declarations = cache.Begin(new JsonObject { ["declarationGeneration"] = "g1", ["snapshotId"] = pin });
            await CommandCarrier.ReadOperationsAsync(dataAccess);
            var read = dataAccess.Declarations.ToJson()["read"]!.GetValue<int>();
            vocabularyReads += read;
            return read;
        }

        Assert.Equal(1, await EnvelopeAsync(Pin));
        Assert.Equal(0, await EnvelopeAsync(Pin));
        Assert.Equal(1, await EnvelopeAsync("sha256:" + new string('3', 64)));
        Assert.Equal(2, vocabularyReads);
    }

    [Fact]
    public async Task A_port_read_on_a_warm_envelope_queries_only_what_it_answers()
    {
        // The configured capability's own declarations resolve once per
        // generation in the built-in scope: a warm read through the port makes
        // the one query its built-in read step answers, as the built-in read does.
        var fixture = AtThePort();
        var runner = fixture["runDeclaredGraph"]!.AsObject();
        var delivery = fixture["executionDelivery"]!.AsObject();
        var declaredRead = DeclaredReadPort.Resolve(HostBoot(fixture, fixture["hostCapability"]!.AsObject()));
        var cache = new DeclarationCache();
        async Task<int> RawReadAsync(DeclaredReadProvider? provider)
        {
            var queries = 0;
            var dataAccess = await HarnessAsync(provider, () => queries++, runner, executionDelivery: delivery);
            dataAccess.Declarations = cache.Begin(new JsonObject { ["declarationGeneration"] = "g1", ["snapshotId"] = Pin });
            await dataAccess.ReadAsync("capability-authority", new JsonObject { ["capabilityId"] = "port-served" });
            return queries;
        }

        var cold = await RawReadAsync(declaredRead);
        Assert.True(cold > 1);
        Assert.Equal(await RawReadAsync(null), await RawReadAsync(declaredRead));
        Assert.Equal(1, await RawReadAsync(declaredRead));
    }

    [Fact]
    public async Task A_built_in_answer_is_never_served_for_the_port()
    {
        // The configured capability's resolutions are keyed in their own scope:
        // the execution delivery it resolved on the session is never the
        // delivery's answer, which only the port gives.
        var fixture = AtThePort();
        var declaredRead = DeclaredReadPort.Resolve(HostBoot(fixture, fixture["hostCapability"]!.AsObject()));
        var dataAccess = await HarnessAsync(declaredRead, null, fixture["runDeclaredGraph"]!.AsObject(),
            executionDelivery: fixture["executionDelivery"]!.AsObject());
        dataAccess.Declarations = new DeclarationCache().Begin(new JsonObject { ["declarationGeneration"] = "g1", ["snapshotId"] = Pin });
        HostRequestFixtureProvider.Calls = 0;

        await dataAccess.ReadAsync("capability-authority", new JsonObject { ["capabilityId"] = "port-served" });
        var afterRaw = HostRequestFixtureProvider.Calls;
        await DeliveryRead.ReadExecutionDeliveryAsync(dataAccess);
        Assert.Equal(afterRaw + 1, HostRequestFixtureProvider.Calls);
        await DeliveryRead.ReadExecutionDeliveryAsync(dataAccess);
        Assert.Equal(afterRaw + 1, HostRequestFixtureProvider.Calls);
    }

    [Fact]
    public async Task A_mechanic_the_runner_and_the_registry_both_bind_is_refused()
    {
        // D15: a host rule never overrides the runner's; both binding one
        // mechanic is a conflict.
        var fixture = AtThePort();
        var runner = fixture["runDeclaredGraph"]!.AsObject();
        ExecuteConfiguration(runner)["overlayBindings"]!.AsArray().Add(fixture["hostOverlayBindings"]![0]!.DeepClone());
        var served = await HarnessAsync(DeclaredReadPort.Resolve(HostBoot(fixture, fixture["hostCapability"]!.AsObject())),
            null, runner, executionDelivery: fixture["executionDelivery"]!.AsObject());

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-host-request-port.v1", refused.Message);
    }

    [Fact]
    public async Task A_provider_the_runner_and_the_registry_both_declare_is_refused()
    {
        // D15: a host provider never replaces the runner's; both declaring one
        // profile is a conflict.
        var fixture = AtThePort();
        var runner = fixture["runDeclaredGraph"]!.AsObject();
        ExecuteConfiguration(runner)["providers"]!.AsArray().Add(HostProvider(fixture));
        var served = await HarnessAsync(DeclaredReadPort.Resolve(HostBoot(fixture, fixture["hostCapability"]!.AsObject())),
            null, runner, executionDelivery: fixture["executionDelivery"]!.AsObject());

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("PROVIDER_AUTHORITY_DUPLICATE:conformance-host-request", refused.Message);
    }

    [Fact]
    public async Task The_built_in_read_step_refuses_outside_the_port_provider()
    {
        // D14: a graph that is not the declared-read port's provider has no
        // builtInRead, so the step refuses.
        var carrier = new CarrierContext { SdaRoot = RepositoryPaths.RepositoryRoot, DataAccess = await BuiltInAsync() };
        var step = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, carrier.Host, carrier)["sda-kernel-built-in-read.v1"];

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await step(new JsonObject { ["readId"] = "execution-delivery" }, null!, CancellationToken.None));
        Assert.Equal("BUILT_IN_READ_NOT_BOUND", refused.Message);
    }

    [Fact]
    public async Task A_configured_capability_without_a_graph_source_is_refused()
    {
        var fixture = AtThePort();
        var served = await HarnessAsync(DeclaredReadPort.Resolve(HostBoot(fixture, null)), null,
            fixture["runDeclaredGraph"]!.AsObject(), executionDelivery: fixture["executionDelivery"]!.AsObject());

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED", refused.Message);
    }

    // ---- The runner carried beside the graph source (pinned-document-at-the-port.v1.json). ----

    private static JsonObject PinnedAtThePort() => JsonNode.Parse(File.ReadAllText(Path.Combine(RepositoryPaths.RepositoryRoot,
        "conformance", "declared-read-port", "pinned-document-at-the-port.v1.json")))!.AsObject();

    private static JsonObject DocumentBinding(JsonObject graphSource) =>
        graphSource["interfaceAuthority"]!["portBindings"]![0]!.AsObject();

    // The host's provider authority: the port bound to the configured
    // capability with the host capability's sources (its document port bound
    // to a file the case writes) and the runner carried beside them, and the
    // host's overlay rule and csharp provider program (D15).
    private KernelBootConfiguration CarriedBoot(JsonObject fixture, JsonObject? capability = null, JsonNode? runner = null)
    {
        var document = Path.Combine(directory, "pinned-document.json");
        File.WriteAllBytes(document, System.Text.Encoding.UTF8.GetBytes(fixture["document"]!["text"]!.GetValue<string>()));
        var graphSource = (JsonObject)(capability ?? fixture["hostCapability"]!).DeepClone();
        DocumentBinding(graphSource)["configuration"]!["path"] = document;
        var program = fixture["programs"]!["csharp"]!.AsObject();
        var provider = (JsonObject)program["entry"]!.DeepClone();
        provider["providerProfileId"] = fixture["hostProviderProfileId"]!.DeepClone();
        var operation = (JsonObject)fixture["atThePort"]!.DeepClone();
        operation["operationId"] = "read-document";
        operation["program"] = program["program"]!.DeepClone();
        provider["operations"] = new JsonArray(operation);
        return Boot(bound: true,
            new JsonObject
            {
                ["graphSource"] = graphSource,
                ["runnerGraphSource"] = (runner ?? fixture["runnerGraphSource"])!.DeepClone()
            },
            providerModule: "bootstrap/RequestNamedCapabilityInvocationProvider.cs", providerExport: "InvokeConfiguredCapability",
            sections: new JsonObject
            {
                ["overlayBindings"] = fixture["hostOverlayBindings"]!.DeepClone(),
                ["declaredProviders"] = new JsonArray(provider)
            });
    }

    private static async Task<(DataAccess Served, Func<int> SessionReads, List<string> AuthorityReads)> WithoutSessionAsync(
        KernelBootConfiguration boot)
    {
        var sessionReads = 0;
        var authorityReads = new List<string>();
        var served = await HarnessAsync(DeclaredReadPort.Resolve(boot), () => sessionReads++, authorityReads: authorityReads);
        return (served, () => sessionReads, authorityReads);
    }

    [Fact]
    public async Task A_configured_capability_that_carries_its_runner_answers_from_a_pinned_document()
    {
        // D13: the runner the binding carries is never read, and the configured
        // form reads no execution delivery; the delivery's session is never reached.
        var fixture = PinnedAtThePort();
        var (served, sessionReads, authorityReads) = await WithoutSessionAsync(CarriedBoot(fixture));

        var answered = await served.ReadAsync("execution-delivery", null);

        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(fixture["document"]!["text"]!.GetValue<string>()), answered),
            answered.ToJsonString());
        Assert.Equal(0, sessionReads());
        Assert.Empty(authorityReads);
    }

    [Fact]
    public async Task A_document_under_another_pin_answers_no_result()
    {
        // D13, D3: the graph's failed document cell leaves no declared-read result.
        var fixture = PinnedAtThePort();
        var capability = (JsonObject)fixture["hostCapability"]!.DeepClone();
        DocumentBinding(capability)["configuration"]!["sha256Base64"] = fixture["document"]!["notUtf8"]!["sha256Base64"]!.DeepClone();
        var (served, _, _) = await WithoutSessionAsync(CarriedBoot(fixture, capability));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("DECLARED_READ_RESULT_INVALID:execution-delivery", refused.Message);
    }

    [Fact]
    public async Task A_carried_runner_composes_no_other_scenario()
    {
        var fixture = PinnedAtThePort();
        var runner = (JsonObject)fixture["runnerGraphSource"]!.DeepClone();
        runner["executionAuthorities"]![0]!["operations"]!.AsArray()
            .Insert(0, new JsonObject { ["kind"] = "invoke-scenario", ["scenarioId"] = "conformance-composed" });
        var (served, _, _) = await WithoutSessionAsync(CarriedBoot(fixture, runner: runner));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:conformance-composed", refused.Message);
    }

    [Fact]
    public async Task A_runner_graph_source_that_is_not_an_object_is_refused()
    {
        var fixture = PinnedAtThePort();
        var (served, _, _) = await WithoutSessionAsync(CarriedBoot(fixture, runner: JsonValue.Create("run-declared-graph")));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID", refused.Message);
    }
}
