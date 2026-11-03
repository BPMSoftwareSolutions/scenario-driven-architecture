using System.Collections.Concurrent;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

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
            var hold = envelopes.Single(item => item["name"]!.GetValue<string>() == name)["hold"];
            if (hold?["until"] is JsonValue until) await output.Written(until.GetValue<string>()).WaitAsync(cancellationToken);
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
}
