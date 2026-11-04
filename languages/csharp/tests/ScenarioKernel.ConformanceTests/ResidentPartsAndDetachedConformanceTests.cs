using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Resident delivery R3 and R4, as every kernel replays them
/// (conformance/corpus/resident-delivery/parts-and-detached.v1.json): a
/// delivery's parts are written before its final answer, in order; a stream
/// continues as new envelopes; a detached delivery runs after its starter
/// answered and its answer reaches its then delivery. The test executor acts
/// through the kernel's own part and detached-delivery providers.
/// </summary>
public sealed class ResidentPartsAndDetachedConformanceTests
{
    private static readonly Lazy<JsonObject> Corpus = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "resident-delivery", "parts-and-detached.v1.json")))!.AsObject());

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray()) ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    private sealed class LineOutput : TextWriter
    {
        private readonly StringBuilder pending = new();

        public List<JsonObject> Lines { get; } = [];

        public override Encoding Encoding => Encoding.UTF8;

        public int Count { get { lock (pending) return Lines.Count; } }

        public override void Write(char value) => Write(value.ToString());

        public override void Write(string? value)
        {
            lock (pending)
            {
                pending.Append(value);
                var text = pending.ToString();
                int end;
                while ((end = text.IndexOf('\n')) >= 0)
                {
                    Lines.Add(JsonNode.Parse(text[..end])!.AsObject());
                    text = text[(end + 1)..];
                }
                pending.Clear().Append(text);
            }
        }
    }

    private sealed class LeasedSession(ResidentEnvelopeLease lease) : IResidentSession
    {
        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken) => Task.FromResult(lease);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static JsonObject Named(string name) => new()
    {
        ["operation"] = "capability invoke",
        ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "invoke", ["subject"] = name }
    };

    // The detach action's declared request, with each named envelope built.
    private static JsonObject DetachRequest(JsonObject action)
    {
        var declared = new JsonObject { ["envelope"] = Named(action["envelope"]!.GetValue<string>()) };
        if (action["continues"] is { } continues) declared["continues"] = continues.DeepClone();
        if (action["afterMs"] is { } after) declared["afterMs"] = after.DeepClone();
        if (action["then"] is JsonValue then) declared["then"] = Named(then.GetValue<string>());
        return declared;
    }

    private static string Line(JsonObject declared)
    {
        var envelope = DetachedDeliveries.Envelope(Named(declared["name"]!.GetValue<string>()), declared["id"]?.GetValue<string>());
        return envelope.ToJsonString() + "\n";
    }

    private static void Matches(JsonObject expected, JsonObject actual, string label)
    {
        foreach (var (member, value) in expected)
        {
            var observed = member switch
            {
                "envelopeId" => actual[DeliveryTransport.EnvelopeIdMember],
                "envelope" => actual["outcome"]?["envelope"],
                _ => actual[member]
            };
            Assert.True(JsonNode.DeepEquals(value, observed), $"{label}: {member} expected {value?.ToJsonString()} observed {observed?.ToJsonString()}");
        }
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Vector_answers_as_declared(string vectorId)
    {
        var vector = Corpus.Value["vectors"]!.AsArray().OfType<JsonObject>().Single(item => item["vectorId"]!.GetValue<string>() == vectorId);
        var actions = vector["actions"]!.AsObject();
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, KernelHostBindings.Empty);
        var part = providers["sda-kernel-delivery-part.v1"];
        var detach = providers["sda-kernel-detached-delivery.v1"];
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
        var output = new LineOutput();
        var ran = new List<string>();
        var started = new Dictionary<string, int>(StringComparer.Ordinal);
        var inputs = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
        var executor = new ResidentEnvelopeExecutor(async (envelope, _, _, cancellationToken) =>
        {
            var name = envelope["request"]!["subject"]!.GetValue<string>();
            lock (ran)
            {
                ran.Add(name);
                started[name] = output.Count;
                inputs[name] = envelope["request"]!["input"]?.DeepClone();
            }
            foreach (var action in (actions[name] as JsonArray ?? []).OfType<JsonObject>())
            {
                if (action.TryGetPropertyValue("part", out var value)) await part(value?.DeepClone(), null!, cancellationToken);
                if (action["detach"] is JsonObject declared) await detach(DetachRequest(declared), null!, cancellationToken);
                if (action["hold"] is JsonValue hold) await Task.Delay(hold.GetValue<int>(), cancellationToken);
            }
            return new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject { ["envelope"] = name } };
        });

        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = new KernelBootConfiguration(RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"), 1000, 600000),
            Input = new StringReader(string.Concat(vector["input"]!.AsArray().OfType<JsonObject>().Select(Line))),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = 60000,
            DetachedDeliveries = vector["detachedDeliveries"]!.GetValue<int>(),
            SessionFactory = () => new LeasedSession(new ResidentEnvelopeLease
            {
                Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                Evidence = new ReadSessionEvidence(),
                DataAccess = dataAccess,
                SetupMs = 0,
                CompleteAsync = _ => Task.CompletedTask
            }),
            Executor = executor
        });

        var expect = vector["expect"]!.AsObject();
        Assert.Equal(expect["exit"]!.GetValue<int>(), exit);
        var lines = expect["lines"]!.AsArray().OfType<JsonObject>().ToList();
        Assert.Equal(lines.Count, output.Lines.Count);
        for (var index = 0; index < lines.Count; index++) Matches(lines[index], output.Lines[index], $"line {index}");
        Assert.Equal(expect["ran"]!.AsArray().Select(item => item!.GetValue<string>()), ran);
        foreach (var (name, line) in expect["startedAfterLine"] as JsonObject ?? [])
            Assert.True(started[name] > line!.GetValue<int>(), $"{name} began before line {line} was written");
        foreach (var (name, input) in expect["inputs"] as JsonObject ?? [])
            Matches(input!.AsObject(), inputs[name]!.AsObject(), name);
    }

    [Fact]
    public async Task A_part_or_detached_delivery_outside_a_resident_delivery_is_refused()
    {
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, KernelHostBindings.Empty);
        var part = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await providers["sda-kernel-delivery-part.v1"](JsonValue.Create("head"), null!, CancellationToken.None));
        var detach = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await providers["sda-kernel-detached-delivery.v1"](new JsonObject { ["envelope"] = Named("job") }, null!, CancellationToken.None));
        Assert.Equal("DELIVERY_PART_NOT_BOUND", part.Message);
        Assert.Equal("DETACHED_DELIVERY_NOT_BOUND", detach.Message);
    }

    [Fact]
    public void The_built_in_registry_binds_both_ports_by_their_overlay_rules()
    {
        var registry = MechanicRegistry.Read(RepositoryPaths.RepositoryRoot);
        foreach (var mechanic in new[] { "sda-kernel-delivery-part.v1", "sda-kernel-detached-delivery.v1" })
            Assert.Contains(registry["overlayBindings"]!.AsArray().OfType<JsonObject>(), rule =>
                rule["mechanicId"]!.GetValue<string>() == mechanic && rule["providerProfileId"]!.GetValue<string>() == mechanic);
    }

    [Fact]
    public void The_detached_bound_is_host_configuration_with_its_declared_range()
    {
        // R4: resident.detachedDeliveries, an integer from 0 to 256; absent, none offered.
        var directory = Path.Combine(Path.GetTempPath(), "sda-detached-bounds-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            KernelBootConfiguration Read(string resident)
            {
                var file = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".json");
                File.WriteAllText(file, "{\"configurationType\":\"sfx-database-memory-runtime.v1\",\"resident\":" + resident + "}");
                return RuntimeConfiguration.ReadRuntimeConfiguration(file);
            }
            Assert.Equal(0, Read("{}").Resident!.DetachedDeliveries);
            Assert.Equal(16, Read("{\"detachedDeliveries\":16}").Resident!.DetachedDeliveries);
            foreach (var refused in new[] { "{\"detachedDeliveries\":-1}", "{\"detachedDeliveries\":257}" })
                Assert.Equal("RUNTIME_CONFIGURATION_REJECTED", Assert.Throws<InvalidOperationException>(() => Read(refused)).Message);
        }
        finally { Directory.Delete(directory, true); }
    }
}
