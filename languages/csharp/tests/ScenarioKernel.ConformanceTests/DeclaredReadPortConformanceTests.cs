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
    public static Func<JsonObject, Task<JsonObject>>? Answer { get; set; }

    public static JsonObject? LastConfiguration { get; private set; }

    public static Task<JsonObject> Read(JsonObject configuration, JsonObject input)
    {
        LastConfiguration = (JsonObject)configuration.DeepClone();
        return (Answer ?? throw new InvalidOperationException("DECLARED_READ_FIXTURE_NOT_INSTALLED"))(input);
    }
}

/// <summary>
/// A host provider that keeps state of its own: it counts the reads it serves.
/// </summary>
public static class ProcessStateFixtureProvider
{
    private static int calls;

    public static int Calls => Volatile.Read(ref calls);

    public static Task<JsonObject> Read(JsonObject configuration, JsonObject input)
    {
        Interlocked.Increment(ref calls);
        return Task.FromResult(new JsonObject { ["recordsets"] = new JsonArray() });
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
            RepositoryPaths.RepositoryRoot,
            new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
            600000, ProviderAuthorityPath: providerAuthority);
    }

    private sealed class LeaseSession(ResidentEnvelopeLease lease) : IResidentSession
    {
        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken) => Task.FromResult(lease);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    // The estate the host's provider answers from, as the compile harness declares it.
    private static async Task<DeclaredReads> SourceAsync()
    {
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        return await DeclaredCompileHarness.DeclaredReadsAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
    }

    private static async Task<JsonObject> DeliverAsync(KernelBootConfiguration boot, DeclaredReads reads,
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
                Reads = reads,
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
        // declarations the compile harness declares, under the host's pin.
        var source = await SourceAsync();
        var requests = new List<JsonObject>();
        DeclaredReadPortFixtureProvider.Answer = request =>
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
        var served = new DeclaredReads(provider);

        var line = await DeliverAsync(boot, served);
        var direct = await DeliverAsync(Boot(bound: false), await SourceAsync());

        Assert.Equal("terminated", line["disposition"]!.GetValue<string>());
        Assert.True(JsonNode.DeepEquals(WithoutEvidence(direct), WithoutEvidence(line)));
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
        var source = await SourceAsync();
        DeclaredReadPortFixtureProvider.Answer = request =>
        {
            var answered = source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject).GetAwaiter().GetResult();
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return Task.FromResult(answered);
        };
        var served = new DeclaredReads(DeclaredReadPort.Resolve(Boot(bound: true)));

        var bundle = await AuthorityRead.ReadAuthorityAsync(served, new JsonObject { ["capabilityId"] = "port-served" });

        Assert.Equal(Pin, bundle.Authority["snapshotId"]!.GetValue<string>());
        Assert.Equal(Pin, bundle.Authority["projectionDigest"]!.GetValue<string>());
    }


    [Fact]
    public void Nothing_bound_resolves_no_provider()
    {
        Assert.Null(DeclaredReadPort.Resolve(Boot(bound: false)));
    }

    [Fact]
    public async Task A_read_with_nothing_bound_is_refused_by_its_identity()
    {
        var served = new DeclaredReads(DeclaredReadPort.Resolve(Boot(bound: false)));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("DECLARED_READ_PORT_NOT_BOUND:execution-delivery", refused.Message);
    }

    [Fact]
    public async Task A_result_without_recordsets_is_refused()
    {
        DeclaredReadPortFixtureProvider.Answer = _ => Task.FromResult(new JsonObject { ["snapshotId"] = Pin });
        var served = new DeclaredReads(DeclaredReadPort.Resolve(Boot(bound: true)));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("DECLARED_READ_RESULT_INVALID:execution-delivery", refused.Message);
    }

    [Fact]
    public async Task A_provider_failure_fails_the_read()
    {
        DeclaredReadPortFixtureProvider.Answer = _ => throw new InvalidOperationException("HOST_READ_FAILED");
        var served = new DeclaredReads(DeclaredReadPort.Resolve(Boot(bound: true)));

        var failed = await Assert.ThrowsAsync<InvalidOperationException>(
            () => served.ReadAsync("capability-authority", new JsonObject { ["capabilityId"] = "port-served" }));
        Assert.Equal("HOST_READ_FAILED", failed.Message);
    }

    // The host's routing (request section 6): one capability answered from its
    // pinned source, every other read through the delivery's own session.
    [Fact]
    public async Task The_binding_configuration_reaches_the_provider()
    {
        // D12: the port's binding declares its configuration, and the kernel
        // passes it to the provider unchanged.
        DeclaredReadPortFixtureProvider.Answer = _ => Task.FromResult(new JsonObject { ["recordsets"] = new JsonArray() });
        var configuration = new JsonObject { ["declared"] = new JsonObject { ["by"] = "the host binding" } };
        var served = new DeclaredReads(DeclaredReadPort.Resolve(Boot(bound: true, configuration)));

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
            Metadata = new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot }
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
            var reads = await DeclaredCompileHarness.DeclaredReadsAsync(sources, fixture["runDeclaredGraph"]!.AsObject());
            reads.Declarations = cache.Begin(new JsonObject { ["declarationGeneration"] = "g1", ["snapshotId"] = pin });
            await CommandCarrier.ReadOperationsAsync(reads);
            var read = reads.Declarations.ToJson()["read"]!.GetValue<int>();
            vocabularyReads += read;
            return read;
        }

        Assert.Equal(1, await EnvelopeAsync(Pin));
        Assert.Equal(0, await EnvelopeAsync(Pin));
        Assert.Equal(1, await EnvelopeAsync("sha256:" + new string('3', 64)));
        Assert.Equal(2, vocabularyReads);
    }

    [Fact]
    public async Task A_configured_capability_without_a_graph_source_is_refused()
    {
        var fixture = AtThePort();
        var served = new DeclaredReads(DeclaredReadPort.Resolve(HostBoot(fixture, null)));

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

    private static DeclaredReads WithoutSession(KernelBootConfiguration boot) =>
        new(DeclaredReadPort.Resolve(boot));

    [Fact]
    public async Task A_configured_capability_that_carries_its_runner_answers_from_a_pinned_document()
    {
        // D13: the runner the binding carries is never read, and the configured
        // form reads no execution delivery: the carrier's reads are bound to
        // nothing, so any read it made would refuse.
        var fixture = PinnedAtThePort();
        var served = WithoutSession(CarriedBoot(fixture));

        var answered = await served.ReadAsync("execution-delivery", null);

        Assert.True(JsonNode.DeepEquals(JsonNode.Parse(fixture["document"]!["text"]!.GetValue<string>()), answered),
            answered.ToJsonString());
    }

    [Fact]
    public async Task A_document_under_another_pin_answers_no_result()
    {
        // D13, D3: the graph's failed document cell leaves no declared-read result.
        var fixture = PinnedAtThePort();
        var capability = (JsonObject)fixture["hostCapability"]!.DeepClone();
        DocumentBinding(capability)["configuration"]!["sha256Base64"] = fixture["document"]!["notUtf8"]!["sha256Base64"]!.DeepClone();
        var served = WithoutSession(CarriedBoot(fixture, capability));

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
        var served = WithoutSession(CarriedBoot(fixture, runner: runner));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:conformance-composed", refused.Message);
    }

    [Fact]
    public async Task A_runner_graph_source_that_is_not_an_object_is_refused()
    {
        var fixture = PinnedAtThePort();
        var served = WithoutSession(CarriedBoot(fixture, runner: JsonValue.Create("run-declared-graph")));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID", refused.Message);
    }
}
