using System.Collections.Concurrent;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// A host provider with state of its own, used by one test only: it counts the
/// reads it serves and answers each with its count.
/// </summary>
public static class SharedStateFixtureProvider
{
    private static int calls;

    public static Task<JsonObject> Read(JsonObject configuration, JsonObject input, BuiltInDeclaredRead builtInRead) =>
        Task.FromResult(new JsonObject { ["recordsets"] = new JsonArray(), ["calls"] = Interlocked.Increment(ref calls) });
}

/// <summary>
/// Resident delivery R2, as every kernel replays it
/// (conformance/corpus/resident-delivery/concurrent-envelopes.v1.json): tagged
/// envelopes run at once up to the declared bound, each on its own session, and
/// each answer carries its id; an untagged envelope is served alone. The
/// carrier is a test executor that holds an envelope as its vector says.
/// </summary>
public sealed class ResidentConcurrentEnvelopesConformanceTests
{
    private static readonly Lazy<JsonObject> Corpus = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "resident-delivery", "concurrent-envelopes.v1.json")))!.AsObject());

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray()) ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    // The output the kernel writes, line by line, signalling each tagged answer.
    private sealed class ObservedOutput : TextWriter
    {
        private readonly StringBuilder pending = new();
        private readonly ConcurrentDictionary<string, TaskCompletionSource> written = new(StringComparer.Ordinal);

        public List<JsonObject> Lines { get; } = [];

        public override Encoding Encoding => Encoding.UTF8;

        public Task Written(string envelopeId) =>
            written.GetOrAdd(envelopeId, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).Task;

        private readonly ConcurrentDictionary<string, TaskCompletionSource> began = new(StringComparer.Ordinal);

        public Task Began(string name) =>
            began.GetOrAdd(name, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).Task;

        public void Begin(string name) =>
            began.GetOrAdd(name, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).TrySetResult();

        public override void Write(char value) => Write(value.ToString());

        public override void Write(string? value)
        {
            lock (pending)
            {
                pending.Append(value);
                var text = pending.ToString();
                var end = text.IndexOf('\n');
                while (end >= 0)
                {
                    var line = JsonNode.Parse(text[..end])!.AsObject();
                    Lines.Add(line);
                    if (line[DeliveryTransport.EnvelopeIdMember]?.GetValue<string>() is { } id)
                        written.GetOrAdd(id, _ => new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously)).TrySetResult();
                    text = text[(end + 1)..];
                    end = text.IndexOf('\n');
                }
                pending.Clear().Append(text);
            }
        }
    }

    private sealed class CountedSession(ResidentEnvelopeLease lease) : IResidentSession
    {
        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken) => Task.FromResult(lease);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static string Line(JsonObject declared)
    {
        var envelope = new JsonObject
        {
            ["deliveryType"] = DeliveryTransport.DeliveryType,
            ["operation"] = "capability compile",
            ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = declared["name"]!.DeepClone() }
        };
        if (declared["id"] is { } id) envelope[DeliveryTransport.EnvelopeIdMember] = id.DeepClone();
        return envelope.ToJsonString() + "\n";
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Vector_answers_as_declared(string vectorId)
    {
        var vector = Corpus.Value["vectors"]!.AsArray().OfType<JsonObject>().Single(item => item["vectorId"]!.GetValue<string>() == vectorId);
        var envelopes = vector["envelopes"]!.AsArray().OfType<JsonObject>().ToList();
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
        var output = new ObservedOutput();
        var sessions = 0;
        var executor = new ResidentEnvelopeExecutor(async (envelope, _, _, cancellationToken) =>
        {
            var name = envelope["request"]!["subject"]!.GetValue<string>();
            output.Begin(name);
            var hold = envelopes.Single(item => item["name"]!.GetValue<string>() == name)["hold"];
            if (hold?["until"] is JsonValue until) await output.Written(until.GetValue<string>()).WaitAsync(cancellationToken);
            if (hold?["untilStarted"] is JsonValue started) await output.Began(started.GetValue<string>()).WaitAsync(cancellationToken);
            if (hold?["ms"] is JsonValue ms) await Task.Delay(ms.GetValue<int>(), cancellationToken);
            return new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject { ["envelope"] = name } };
        });

        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = new KernelBootConfiguration(RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"), 1000, 600000),
            Input = new StringReader(string.Concat(envelopes.Select(Line))),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = vector["timeoutMs"]!.GetValue<int>(),
            ConcurrentEnvelopes = vector["bound"]!.GetValue<int>(),
            SessionFactory = () =>
            {
                Interlocked.Increment(ref sessions);
                return new CountedSession(new ResidentEnvelopeLease
                {
                    Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                    Evidence = new ReadSessionEvidence(),
                    DataAccess = dataAccess,
                    SetupMs = 0,
                    CompleteAsync = _ => Task.CompletedTask
                });
            },
            Executor = executor
        });

        var expect = vector["expect"]!.AsObject();
        Assert.Equal(expect["exit"]!.GetValue<int>(), exit);
        var lines = expect["lines"]!.AsArray().OfType<JsonObject>().ToList();
        Assert.Equal(lines.Count, output.Lines.Count);
        foreach (var (expected, actual) in lines.Zip(output.Lines))
        {
            Assert.Equal(expected["envelopeId"]?.GetValue<string>(), actual[DeliveryTransport.EnvelopeIdMember]?.GetValue<string>());
            if (expected["disposition"] is { } disposition)
                Assert.Equal(disposition.GetValue<string>(), actual["disposition"]?.GetValue<string>());
            if (expected["errorCode"] is { } code) Assert.Equal(code.GetValue<string>(), actual["errorCode"]?.GetValue<string>());
        }
        if (expect["sessionsInFlight"] is JsonValue inFlight) Assert.Equal(inFlight.GetValue<int>(), sessions);
    }

    [Fact]
    public void The_bound_is_host_configuration_with_its_declared_range()
    {
        // R2: resident.concurrentEnvelopes, an integer from 1 to 64; absent, one.
        var directory = Path.Combine(Path.GetTempPath(), "sda-resident-bounds-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            KernelBootConfiguration Read(string resident)
            {
                var file = Path.Combine(directory, Guid.NewGuid().ToString("N") + ".json");
                File.WriteAllText(file, "{\"configurationType\":\"sfx-database-memory-runtime.v1\"" + resident + "}");
                return RuntimeConfiguration.ReadRuntimeConfiguration(file);
            }
            Assert.Null(Read("").Resident);
            Assert.Equal(8, Read(",\"resident\":{\"concurrentEnvelopes\":8}").Resident!.ConcurrentEnvelopes);
            foreach (var refused in new[] { "{\"concurrentEnvelopes\":0}", "{\"concurrentEnvelopes\":65}", "{\"other\":1}", "{\"concurrentEnvelopes\":\"2\"}" })
                Assert.Equal("RUNTIME_CONFIGURATION_REJECTED",
                    Assert.Throws<InvalidOperationException>(() => Read(",\"resident\":" + refused)).Message);
        }
        finally { Directory.Delete(directory, true); }
    }

    [Fact]
    public async Task A_provider_module_s_state_is_seen_by_concurrent_envelopes()
    {
        // R1 under R2: two envelopes in flight at once resolve one host provider
        // module through the generic resolver, and each sees the other's count.
        var directory = Path.Combine(Path.GetTempPath(), "sda-shared-state-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        try
        {
            var authority = Path.Combine(directory, "provider-authority.json");
            File.WriteAllText(authority, new JsonObject
            {
                ["eventPorts"] = new JsonArray(new JsonObject
                {
                    ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId, ["kind"] = "direct",
                    ["invocation"] = "configuration", ["providerModule"] = "SharedStateFixtureProvider.cs", ["providerExport"] = "Read"
                })
            }.ToJsonString());
            var host = new KernelHostBindings
            {
                Metadata = new JsonObject { ["sdaRoot"] = RepositoryPaths.RepositoryRoot },
                BuiltInDeclaredRead = _ => Task.FromResult(new JsonObject { ["recordsets"] = new JsonArray() })
            };
            var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
                RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
            var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
                fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());
            var output = new ObservedOutput();
            var seen = new ConcurrentDictionary<string, int>(StringComparer.Ordinal);
            var executor = new ResidentEnvelopeExecutor(async (envelope, _, _, cancellationToken) =>
            {
                var name = envelope["request"]!["subject"]!.GetValue<string>();
                var (mechanic, _) = MechanicRegistry.ResolvePlatformBinding(
                    new JsonObject { ["platformCapabilityId"] = DeclaredReadPort.PlatformCapabilityId },
                    RepositoryPaths.RepositoryRoot, new Dictionary<string, GraphProvider>(), host: host,
                    providerAuthorityPath: authority) ?? throw new InvalidOperationException("NOT_BOUND");
                var answered = await mechanic(new JsonObject(), new JsonObject { ["readId"] = "execution-delivery" }, null);
                seen[name] = answered!["calls"]!.GetValue<int>();
                if (name == "a") await output.Written("b").WaitAsync(cancellationToken);
                return new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject { ["envelope"] = name } };
            });

            var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
            {
                BootConfiguration = new KernelBootConfiguration(RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                    new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"), 1000, 600000),
                Input = new StringReader(Line(new JsonObject { ["name"] = "a", ["id"] = "a" }) + Line(new JsonObject { ["name"] = "b", ["id"] = "b" })),
                Output = output,
                Error = new StringWriter(),
                TimeoutMs = 60000,
                ConcurrentEnvelopes = 2,
                SessionFactory = () => new CountedSession(new ResidentEnvelopeLease
                {
                    Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                    Evidence = new ReadSessionEvidence(),
                    DataAccess = dataAccess,
                    SetupMs = 0,
                    CompleteAsync = _ => Task.CompletedTask
                }),
                Executor = executor
            });

            Assert.Equal(0, exit);
            Assert.Equal([1, 2], seen.Values.Order());
        }
        finally { Directory.Delete(directory, true); }
    }
}
