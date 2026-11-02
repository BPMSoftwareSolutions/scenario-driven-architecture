using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The host-selected declared-read provider the conformance host binds to
/// sda-kernel-declared-read-port.v1. It answers with whatever the test installs.
/// </summary>
public static class DeclaredReadPortFixtureProvider
{
    public static Func<JsonObject, JsonObject>? Answer { get; set; }

    public static JsonObject Read(JsonObject input) =>
        (Answer ?? throw new InvalidOperationException("DECLARED_READ_FIXTURE_NOT_INSTALLED"))(input);
}

/// <summary>
/// The kernel's declared reads as one generic operation on a host-selected
/// provider (ADR-0020; rules D1-D8): a provider bound through a host provider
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

    private KernelBootConfiguration Boot(bool bound)
    {
        string? providerAuthority = null;
        if (bound)
        {
            providerAuthority = Path.Combine(directory, "provider-authority.json");
            File.WriteAllText(providerAuthority, new JsonObject
            {
                ["eventPorts"] = new JsonArray(new JsonObject
                {
                    ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId,
                    ["kind"] = "direct",
                    ["invocation"] = "configuration",
                    ["providerModule"] = "DeclaredReadPortFixtureProvider.cs",
                    ["providerExport"] = "Read"
                })
            }.ToJsonString());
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

    private static async Task<JsonObject> DeliverAsync(KernelBootConfiguration boot, DataAccess dataAccess)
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
            CommandOperations = DeclaredCompileHarness.CompileVocabulary(),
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
        DeclaredReadPortFixtureProvider.Answer = request =>
        {
            requests.Add((JsonObject)request.DeepClone());
            var answered = source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject).GetAwaiter().GetResult();
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return answered;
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
        DeclaredReadPortFixtureProvider.Answer = request =>
        {
            var answered = source.ReadAsync(request["readId"]!.GetValue<string>(), request["input"]?.DeepClone(),
                request["options"]?.DeepClone() as JsonObject).GetAwaiter().GetResult();
            answered["snapshotId"] = Pin;
            answered["projectionDigest"] = Pin;
            return answered;
        };
        var served = await DataAccess.CreateAsync((_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: DeclaredReadPort.Resolve(Boot(bound: true)));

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
    public async Task A_result_without_recordsets_is_refused()
    {
        var source = await BuiltInAsync();
        DeclaredReadPortFixtureProvider.Answer = _ => new JsonObject { ["snapshotId"] = Pin };
        var served = await DataAccess.CreateAsync((_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: DeclaredReadPort.Resolve(Boot(bound: true)));

        var refused = await Assert.ThrowsAsync<InvalidOperationException>(() => served.ReadAsync("execution-delivery", null));
        Assert.Equal("DECLARED_READ_RESULT_INVALID:execution-delivery", refused.Message);
    }

    [Fact]
    public async Task A_provider_failure_fails_the_read()
    {
        var source = await BuiltInAsync();
        DeclaredReadPortFixtureProvider.Answer = _ => throw new InvalidOperationException("HOST_READ_FAILED");
        var served = await DataAccess.CreateAsync((_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
            source.Authority, declaredRead: DeclaredReadPort.Resolve(Boot(bound: true)));

        var failed = await Assert.ThrowsAsync<InvalidOperationException>(
            () => served.ReadAsync("capability-authority", new JsonObject { ["capabilityId"] = "port-served" }));
        Assert.Equal("HOST_READ_FAILED", failed.Message);
    }
}
