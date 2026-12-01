using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The probe host provider of conformance/declared-read-port/delivery-lifetime.v1.json:
/// a factory that numbers each delivery lifetime it meets in order, registers
/// one release per lifetime recording release:&lt;n&gt;, records read:&lt;n&gt;
/// for each read it answers, and answers the pinned document.
/// </summary>
public static class DeliveryLifetimeProbe
{
    private static readonly Dictionary<object, int> Numbers = new(ReferenceEqualityComparer.Instance);
    private static readonly List<string> events = [];
    private static JsonNode? answer;

    public static IReadOnlyList<string> Events
    {
        get { lock (events) return [.. events]; }
    }

    internal static void Reset(JsonNode document)
    {
        lock (Numbers) Numbers.Clear();
        lock (events) events.Clear();
        answer = document.DeepClone();
    }

    private static void Record(string value)
    {
        lock (events) events.Add(value);
    }

    public static GraphProvider Create(Action<Func<ValueTask>> deliveryLifetime)
    {
        int number;
        lock (Numbers)
        {
            if (!Numbers.TryGetValue(deliveryLifetime, out number))
            {
                number = Numbers.Count + 1;
                Numbers[deliveryLifetime] = number;
                var released = number;
                deliveryLifetime(() =>
                {
                    Record("release:" + released);
                    return ValueTask.CompletedTask;
                });
            }
        }
        var reading = number;
        return (_, _, _) =>
        {
            Record("read:" + reading);
            return ValueTask.FromResult(new GraphProviderOutcome(answer?.DeepClone()));
        };
    }
}

/// <summary>A provider bound at the declared-read port that records the lifetime its context carries.</summary>
public static class DeliveryLifetimeFixtureProvider
{
    public static List<Action<Func<ValueTask>>> Seen { get; } = [];

    public static Task<JsonObject> Read(JsonObject configuration, JsonObject input, Action<Func<ValueTask>> deliveryLifetime)
    {
        lock (Seen) Seen.Add(deliveryLifetime);
        return Task.FromResult(new JsonObject { ["recordsets"] = new JsonArray() });
    }
}

/// <summary>
/// Declared-read port rule D18, the delivery lifetime
/// (conformance/declared-read-port/delivery-lifetime.v1.json): the port
/// provider's context and every provider the configured capability's graphs
/// realize carry one lifetime per delivery, and its releases run once when the
/// delivery ends. Beyond the shared cases, csharp proves the seams it owns:
/// each data access is one delivery's, and the resident loop ends each
/// envelope's lifetime after its work, before the envelope rolls back.
/// </summary>
public sealed class DeliveryLifetimeConformanceTests : IDisposable
{
    private static readonly Lazy<JsonObject> Fixture = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "declared-read-port", "delivery-lifetime.v1.json")))!.AsObject());

    private readonly string directory = Path.Combine(Path.GetTempPath(), "sda-delivery-lifetime-" + Guid.NewGuid().ToString("N"));

    public DeliveryLifetimeConformanceTests() => Directory.CreateDirectory(directory);

    public void Dispose() => Directory.Delete(directory, true);

    public static IEnumerable<object[]> DeliveryCases() =>
        Fixture.Value["deliveries"]!.AsArray().Select(item => new object[] { item!["caseId"]!.GetValue<string>() });

    public static IEnumerable<object[]> LifetimeCases() =>
        Fixture.Value["lifetime"]!.AsArray().Select(item => new object[] { item!["caseId"]!.GetValue<string>() });

    private static JsonObject Case(string section, string caseId) =>
        Fixture.Value[section]!.AsArray().OfType<JsonObject>().Single(item => item["caseId"]!.GetValue<string>() == caseId);

    private KernelBootConfiguration Boot(JsonObject authority)
    {
        var path = Path.Combine(directory, "provider-authority-" + Guid.NewGuid().ToString("N") + ".json");
        File.WriteAllText(path, authority.ToJsonString());
        return new KernelBootConfiguration(
            RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
            new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
            1000, 600000, ProviderAuthorityPath: path);
    }

    private static JsonObject PortEntry(string providerModule, string providerExport) => new()
    {
        ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId,
        ["kind"] = "direct",
        ["invocation"] = "configuration",
        ["providerModule"] = providerModule,
        ["providerExport"] = providerExport
    };

    // The pinned-document host authority with its runner carried and its
    // document provider replaced by the probe.
    private KernelBootConfiguration ProbedAtThePort(JsonObject atThePort)
    {
        var port = PortEntry("bootstrap/RequestNamedCapabilityInvocationProvider.cs", "InvokeConfiguredCapability");
        port["configuration"] = new JsonObject
        {
            ["graphSource"] = atThePort["hostCapability"]!.DeepClone(),
            ["runnerGraphSource"] = atThePort["runnerGraphSource"]!.DeepClone()
        };
        return Boot(new JsonObject
        {
            ["eventPorts"] = new JsonArray(port),
            ["overlayBindings"] = atThePort["hostOverlayBindings"]!.DeepClone(),
            ["declaredProviders"] = new JsonArray(new JsonObject
            {
                ["providerProfileId"] = atThePort["hostProviderProfileId"]!.DeepClone(),
                ["language"] = "csharp",
                ["type"] = typeof(DeliveryLifetimeProbe).FullName,
                ["method"] = nameof(DeliveryLifetimeProbe.Create),
                ["factory"] = true
            })
        });
    }

    // One delivery's reads: the port serves every one, and the delivery's own
    // session is never reached.
    private static Task<DataAccess> DeliveryAsync(DeclaredReadProvider? provider) => DataAccess.CreateAsync(
        (_, _, _) => throw new InvalidOperationException("BUILT_IN_SOURCE_REACHED"),
        new JsonObject { ["reads"] = new JsonArray() }, declaredRead: provider);

    [Theory]
    [MemberData(nameof(DeliveryCases))]
    public async Task D18_deliveries(string caseId)
    {
        var declared = Case("deliveries", caseId);
        var atThePort = JsonNode.Parse(File.ReadAllText(Path.Combine(
            RepositoryPaths.RepositoryRoot, Fixture.Value["atThePort"]!.GetValue<string>())))!.AsObject();
        var document = JsonNode.Parse(atThePort["document"]!["text"]!.GetValue<string>())!;
        DeliveryLifetimeProbe.Reset(document);
        var provider = DeclaredReadPort.Resolve(ProbedAtThePort(atThePort));

        foreach (var reads in declared["reads"]!.AsArray())
        {
            var delivery = await DeliveryAsync(provider);
            for (var index = 0; index < reads!.GetValue<int>(); index++)
            {
                var answered = await delivery.ReadAsync("execution-delivery", null);
                Assert.True(JsonNode.DeepEquals(document, answered), answered.ToJsonString());
            }
            await delivery.EndDeliveryAsync();
        }

        Assert.Equal(declared["events"]!.AsArray().Select(item => item!.GetValue<string>()), DeliveryLifetimeProbe.Events);
    }

    [Theory]
    [MemberData(nameof(LifetimeCases))]
    public async Task D18_lifetime(string caseId)
    {
        var declared = Case("lifetime", caseId);
        var released = new List<string>();
        Func<ValueTask> Release(string name) => () =>
        {
            if (name.StartsWith('!')) throw new InvalidOperationException("RELEASE_FAILED:" + name);
            released.Add(name);
            return ValueTask.CompletedTask;
        };
        var lifetime = new DeliveryLifetime();

        foreach (var name in declared["register"]!.AsArray()) lifetime.Register(Release(name!.GetValue<string>()));
        await lifetime.EndAsync();
        if (declared["endTwice"]?.GetValue<bool>() == true) await lifetime.EndAsync();
        foreach (var name in declared["registerAfterEnd"]?.AsArray() ?? new JsonArray()) lifetime.Register(Release(name!.GetValue<string>()));

        Assert.Equal(declared["released"]!.AsArray().Select(item => item!.GetValue<string>()), released);
    }

    [Fact]
    public async Task D18_the_port_provider_s_context_carries_the_delivery_s_lifetime_and_each_delivery_has_its_own()
    {
        var provider = DeclaredReadPort.Resolve(Boot(new JsonObject
        {
            ["eventPorts"] = new JsonArray(PortEntry("DeliveryLifetimeFixtureProvider.cs", nameof(DeliveryLifetimeFixtureProvider.Read)))
        }));
        lock (DeliveryLifetimeFixtureProvider.Seen) DeliveryLifetimeFixtureProvider.Seen.Clear();

        var first = await DeliveryAsync(provider);
        await first.ReadAsync("execution-delivery", null);
        await first.ReadAsync("capability-authority", new JsonObject { ["capabilityId"] = "c" });
        var second = await DeliveryAsync(provider);
        await second.ReadAsync("execution-delivery", null);

        var seen = DeliveryLifetimeFixtureProvider.Seen;
        Assert.Equal(3, seen.Count);
        Assert.Same(first.Lifetime.Register, seen[0]);
        Assert.Same(first.Lifetime.Register, seen[1]);
        Assert.Same(second.Lifetime.Register, seen[2]);
        Assert.NotSame(first.Lifetime, second.Lifetime);
    }

    // Each envelope a fresh data access, recording when the session completes it.
    private sealed class EnvelopeSession(List<string> events) : IResidentSession
    {
        public async Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
        {
            var dataAccess = await DeliveryAsync(null);
            return new ResidentEnvelopeLease
            {
                Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                Evidence = new ReadSessionEvidence(),
                DataAccess = dataAccess,
                SetupMs = 0,
                CompleteAsync = _ =>
                {
                    lock (events) events.Add("complete");
                    return Task.CompletedTask;
                }
            };
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    [Fact]
    public async Task D18_the_resident_loop_ends_each_envelope_s_lifetime_after_its_work_also_when_the_work_fails()
    {
        var events = new List<string>();
        var executor = new ResidentEnvelopeExecutor((envelope, lease, _, _) =>
        {
            var name = envelope["request"]!["subject"]!.GetValue<string>();
            lease.DataAccess.Lifetime.Register(() =>
            {
                lock (events) events.Add("release:" + name);
                return ValueTask.CompletedTask;
            });
            if (name == "failing") throw new InvalidOperationException("WORK_FAILED");
            return Task.FromResult(new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject() });
        });
        string Line(string name) => new JsonObject
        {
            ["deliveryType"] = DeliveryTransport.DeliveryType,
            ["operation"] = "capability compile",
            ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = name }
        }.ToJsonString() + "\n";
        var output = new StringWriter();

        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = new KernelBootConfiguration(RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"), 1000, 600000),
            Input = new StringReader(Line("first") + Line("failing")),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = 60000,
            Session = new EnvelopeSession(events),
            Executor = executor
        });

        Assert.Equal(0, exit);
        Assert.Equal(["release:first", "complete", "release:failing", "complete"], events);
        Assert.Contains("WORK_FAILED", output.ToString());
    }
}
