using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The shared delivery observation sampling corpus
/// (conformance/corpus/delivery-observation-sampling/vectors.v1.json): the
/// admission decision and the envelope member check (S1, S10); the frames,
/// counts, result lines and exits of resident deliveries through the real
/// observation channel (S2-S8); and the channel's asynchronous emission with a
/// stalled writer: execution and results never wait, a full queue drops and
/// counts, the drain deadline holds (S11, S12). The one-shot envelope path and
/// the unsampled telemetry resolution (S3) run against the real entry and
/// carrier.
/// </summary>
public sealed class DeliveryObservationConformanceTests
{
    private static readonly JsonSerializerOptions Compact = new() { WriteIndented = false };

    private static JsonObject Corpus() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "delivery-observation-sampling",
        "vectors.v1.json")))!.AsObject();

    private static IEnumerable<JsonObject> Vectors(string set) =>
        Corpus()[set]!.AsArray().Select(item => item!.AsObject());

    private static JsonObject CompileEnvelope(string subject, JsonObject vector)
    {
        var envelope = new JsonObject
        {
            ["deliveryType"] = "sfx-command-delivery.v1",
            ["operation"] = "capability compile",
            ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "compile", ["subject"] = subject }
        };
        if (vector.ContainsKey("observation") && vector["observationAbsent"]?.GetValue<bool>() != true)
            envelope["observation"] = vector["observation"]?.DeepClone();
        return envelope;
    }

    /// <summary>A channel that takes every line at once, for admission and carrier checks.</summary>
    private sealed class CollectingChannel : IObservationChannel
    {
        public List<JsonObject> Lines { get; } = [];
        public bool Record(JsonObject value) { lock (Lines) Lines.Add(value); return true; }
        public void Frame(JsonObject value) { lock (Lines) Lines.Add(value); }
    }

    /// <summary>A channel writer that blocks every write until it is released.</summary>
    private sealed class GatedWriter : TextWriter
    {
        private readonly ManualResetEventSlim open;
        private readonly StringBuilder written = new();

        public GatedWriter(bool open = false) => this.open = new ManualResetEventSlim(open);

        public override Encoding Encoding => Encoding.UTF8;
        public override void Write(char value) { open.Wait(); lock (written) written.Append(value); }
        public override void Write(string? value) { open.Wait(); lock (written) written.Append(value); }
        public void Release() => open.Set();

        public List<JsonObject> Channel()
        {
            lock (written)
                return written.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries)
                    .Select(line => JsonNode.Parse(line["SFX_OBSERVATION ".Length..])!.AsObject())
                    .ToList();
        }
    }

    [Fact]
    public void Admission_vectors_decide_the_delivery_its_sink_and_its_frames()
    {
        foreach (var vector in Vectors("admission"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.AsObject();
            var envelope = CompileEnvelope("admission", vector);
            var decision = DeliveryObservation.Admit(
                envelope, vector["processObservation"]!.GetValue<bool>(), new CollectingChannel());

            Assert.True(expect["sampled"]!.GetValue<bool>() == decision.Sampled, id);
            Assert.True(expect["framed"]!.GetValue<bool>() == decision.Framed, id);
            Assert.True(expect["ref"]?.GetValue<string>() == decision.Reference, id);
            Assert.True(decision.Sampled == (decision.Observe is not null), id);
            if (expect["wellFormed"] is JsonValue wellFormed)
                Assert.True(wellFormed.GetValue<bool>() == DeliveryObservation.IsWellFormed(envelope["observation"]), id);
        }
    }

    [Fact]
    public void Envelope_validation_refuses_exactly_the_malformed_members()
    {
        var vocabulary = DeclaredCompileHarness.CompileVocabulary();
        foreach (var vector in Vectors("admission"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var refused = Record.Exception(() => CommandCarrier.Validate(CompileEnvelope("admission", vector), vocabulary, DeclaredCompileHarness.CliInvocationContract()));
            if (vector["expect"]!["wellFormed"] is JsonValue wellFormed && !wellFormed.GetValue<bool>())
                Assert.True(refused is DatabaseCommandRejectedException { Message: "DELIVERY_PROTOCOL_REJECTED" }, id);
            else
                Assert.True(refused is null, $"{id}: {refused?.Message}");
        }
    }

    private sealed class PlannedSession(ResidentEnvelopeLease lease, IEnumerable<Exception?> begins) : IResidentSession
    {
        private readonly Queue<Exception?> plan = new(begins);

        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken) =>
            plan.TryDequeue(out var failure) && failure is not null
                ? Task.FromException<ResidentEnvelopeLease>(failure)
                : Task.FromResult(lease);

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static async Task<ResidentEnvelopeLease> CompileLeaseAsync()
    {
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures",
            "graph-compilation.sources.json")))!;
        return new ResidentEnvelopeLease
        {
            Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
            Evidence = new ReadSessionEvidence(),
            DataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
                fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource()),
            SetupMs = 0,
            CompleteAsync = _ => Task.CompletedTask
        };
    }

    private static KernelBootConfiguration BootConfiguration() => new(
        RepositoryPaths.RepositoryRoot,
        "DB_CONNECTION_STRING",
        new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"),
        1000,
        600000);

    private static Exception? BeginOutcome(string behavior) => behavior switch
    {
        "begin-failure" => new InvalidOperationException("LOCK_TIMEOUT: the model-write applock was not granted."),
        "fatal" => new ResidentSessionFatal("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
            "The resident session could not revert the declared impersonation."),
        _ => null
    };

    // The vector's executor: record the planned records through the delivery's
    // own sink, then return the subject or fail.
    private static ResidentEnvelopeExecutor PlannedExecutor(IEnumerable<JsonObject> steps)
    {
        var plan = new Queue<JsonObject>(steps);
        return (envelope, _, observation, _) =>
        {
            var step = plan.Dequeue();
            var roots = step["roots"] as JsonArray;
            var records = step["records"]?.GetValue<int>() ?? 0;
            for (var index = 0; index < records; index++)
            {
                var record = new JsonObject { ["observationType"] = "fixture-record.v1", ["index"] = index };
                if (roots is { Count: > 0 }) record["rootExecutionId"] = roots[index % roots.Count]!.GetValue<string>();
                observation.Observe?.Invoke(record);
            }
            if (step["behavior"]!.GetValue<string>() == "execution-failure")
                return Task.FromException<JsonObject>(
                    new InvalidOperationException("DELIVERY_FIXTURE_FAILED: the fixture execution failed."));
            return Task.FromResult(new JsonObject
            {
                ["disposition"] = "terminated",
                ["outcome"] = new JsonObject { ["subject"] = envelope["request"]!["subject"]!.DeepClone() }
            });
        };
    }

    private static string Token(JsonObject line)
    {
        var reference = line["ref"] is JsonValue declared ? "@" + declared.GetValue<string>() : "";
        if (line["observationType"]?.GetValue<string>() == DeliveryObservation.OpenedFrame) return "opened" + reference;
        if (line["observationType"]?.GetValue<string>() != DeliveryObservation.ClosedFrame) return "record";
        var dropped = line["dropped"]!.GetValue<int>();
        return $"closed:{line["records"]!.GetValue<int>()}{(dropped > 0 ? $";dropped:{dropped}" : "")}{reference}";
    }

    private static List<string> Tokens(JsonNode? expected) =>
        expected!.AsArray().Select(item => item!.GetValue<string>()).ToList();

    // observation-stream-frame.v1: a closed object with its required members.
    private static void AssertFrame(JsonObject frame, string id)
    {
        var type = frame["observationType"]?.GetValue<string>();
        if (type is not (DeliveryObservation.OpenedFrame or DeliveryObservation.ClosedFrame)) return;
        string[] allowed = type == DeliveryObservation.OpenedFrame
            ? ["observationType", "ref", "observedAt"]
            : ["observationType", "ref", "observedAt", "records", "dropped"];
        Assert.True(frame.All(member => allowed.Contains(member.Key)), id);
        Assert.True(DateTimeOffset.TryParse(frame["observedAt"]!.GetValue<string>(), out _), id);
        if (type == DeliveryObservation.ClosedFrame)
        {
            Assert.True(frame["records"]!.GetValue<int>() >= 0, id);
            Assert.True(frame["dropped"]!.GetValue<int>() >= 0, id);
        }
        if (frame["ref"] is not null) Assert.Equal(JsonValueKind.String, frame["ref"]!.GetValueKind());
    }

    private static async Task<(int Exit, string[] Lines)> RunAsync(
        JsonObject vector, IObservationChannel channel, bool processObservation)
    {
        var envelopes = vector["envelopes"]!.AsArray().Select(item => item!.AsObject()).ToList();
        var output = new StringWriter();
        var input = string.Concat(envelopes.Select((item, index) => CompileEnvelope(
            item["subject"]?.GetValue<string>() ?? $"delivery-{index}", item).ToJsonString(Compact) + "\n"));
        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = BootConfiguration(),
            Input = new StringReader(input),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = 60000,
            Session = new PlannedSession(await CompileLeaseAsync(),
                envelopes.Select(item => BeginOutcome(item["behavior"]!.GetValue<string>()))),
            CommandOperations = DeclaredCompileHarness.CompileVocabulary(),
            Executor = PlannedExecutor(envelopes.Where(item =>
                item["behavior"]!.GetValue<string>() is "complete" or "execution-failure")),
            Observation = channel,
            ProcessObservation = processObservation
        }).WaitAsync(TimeSpan.FromSeconds(30));
        return (exit, output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries));
    }

    private static List<string> LineKinds(IEnumerable<string> lines) =>
        lines.Select(line => JsonNode.Parse(line)!["disposition"]?.GetValue<string>() == "failed" ? "failed" : "result")
            .ToList();

    [Fact]
    public async Task Delivery_vectors_frame_count_and_close_each_sampled_delivery()
    {
        foreach (var vector in Vectors("deliveries"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.AsObject();
            var writer = new GatedWriter(open: true);
            var channel = new ObservationChannel(writer);

            var (exit, lines) = await RunAsync(vector, channel, vector["processObservation"]!.GetValue<bool>());

            Assert.True(await channel.DrainAsync(), id);
            var written = writer.Channel();
            foreach (var line in written) AssertFrame(line, id);
            Assert.Equal(Tokens(expect["channel"]), written.Select(Token).ToList());
            Assert.Equal(Tokens(expect["lines"]), LineKinds(lines));
            if (expect["equalLines"] is JsonArray equal)
                Assert.Equal(lines[equal[0]!.GetValue<int>()], lines[equal[1]!.GetValue<int>()]);
            Assert.True(expect["exit"]!.GetValue<int>() == exit, id);
        }
    }

    [Fact]
    public async Task Channel_vectors_never_wait_on_a_stalled_writer()
    {
        foreach (var vector in Vectors("channel"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.AsObject();
            var declared = vector["bounds"]!.AsObject();
            var writer = new GatedWriter();
            var channel = new ObservationChannel(writer, new ObservationBounds(
                declared["queueEvents"]!.GetValue<int>(),
                declared["queueBytes"]!.GetValue<long>(),
                declared["drainDeadlineMs"]!.GetValue<int>()));
            try
            {
                // Every delivery finishes and writes its result while the writer
                // cannot write a single line.
                var (exit, lines) = await RunAsync(vector, channel, processObservation: false);
                Assert.Equal(Tokens(expect["linesWhileStalled"]), LineKinds(lines));
                Assert.True(expect["exit"]!.GetValue<int>() == exit, id);

                if (vector["neverReleased"]?.GetValue<bool>() != true) writer.Release();
                Assert.True(expect["drained"]!.GetValue<bool>() == await channel.DrainAsync(), id);
                if (expect["channel"] is JsonArray stream)
                {
                    var written = writer.Channel();
                    foreach (var line in written) AssertFrame(line, id);
                    Assert.Equal(Tokens(stream), written.Select(Token).ToList());
                }
            }
            finally { writer.Release(); }
        }
    }

    [Fact]
    public async Task An_unsampled_delivery_under_the_process_default_writes_and_resolves_nothing()
    {
        // The compile harness declares no observation telemetry authority, so a
        // delivery that resolved it would fail; sample:false executes cleanly.
        var channel = new CollectingChannel();
        var output = new StringWriter();
        var envelope = CompileEnvelope("resident-a", new JsonObject { ["observation"] = new JsonObject { ["sample"] = false } });

        var exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
        {
            BootConfiguration = BootConfiguration(),
            Input = new StringReader(envelope.ToJsonString(Compact) + "\n"),
            Output = output,
            Error = new StringWriter(),
            TimeoutMs = 60000,
            Session = new PlannedSession(await CompileLeaseAsync(), [null]),
            CommandOperations = DeclaredCompileHarness.CompileVocabulary(),
            Observation = channel,
            ProcessObservation = true,
            OutputContext = new JsonObject
            {
                ["json"] = false, ["envelope"] = true, ["developerEvidence"] = true,
                ["displayExplicit"] = false, ["compactOutput"] = true
            }
        });

        Assert.Equal(0, exit);
        Assert.Empty(channel.Lines);
        Assert.Contains("\"disposition\":\"terminated\"", output.ToString());
        Assert.Contains("\"capabilityId\":\"resident-a\"", output.ToString());
    }

    [Fact]
    public async Task A_one_shot_delivery_queues_its_closing_frame_with_its_failure_line()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-delivery-observation-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            // A data-access authority without reads fails at session start, after
            // admission, so the delivery's stream must open and close empty.
            File.WriteAllText(Path.Combine(root, "data-access.json"), "{}");
            File.WriteAllText(Path.Combine(root, "kernel-host.json"), new JsonObject
            {
                ["configurationType"] = RuntimeConfiguration.RuntimeConfigurationType,
                ["dataAccessAuthorityPath"] = "data-access.json"
            }.ToJsonString());
            var envelope = CompileEnvelope("one-shot", new JsonObject
            {
                ["observation"] = new JsonObject { ["sample"] = true, ["ref"] = "run:9" }
            });
            var stdout = new StringWriter();
            var stderr = new StringWriter();

            var exit = await KernelEntry.RunKernelEntryAsync(
                ["--stdin-envelope", "--config", Path.Combine(root, "kernel-host.json")],
                stdout, stderr, new StringReader(envelope.ToJsonString(Compact)));

            Assert.Equal(4, exit);
            var channel = stderr.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries)
                .Where(line => line.StartsWith("SFX_OBSERVATION ", StringComparison.Ordinal))
                .Select(line => JsonNode.Parse(line["SFX_OBSERVATION ".Length..])!.AsObject())
                .ToList();
            foreach (var frame in channel) AssertFrame(frame, "one-shot");
            Assert.Equal(["opened@run:9", "closed:0@run:9"], channel.Select(Token).ToList());
            var failure = JsonNode.Parse(stdout.ToString())!;
            Assert.Equal("failed", failure["disposition"]!.GetValue<string>());
            Assert.Equal("DATA_ACCESS_AUTHORITY_MALFORMED", failure["errorCode"]!.GetValue<string>());
        }
        finally { Directory.Delete(root, true); }
    }

    [Fact]
    public void The_channel_bounds_are_host_configuration_with_declared_ranges()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-observation-bounds-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        try
        {
            KernelBootConfiguration Read(JsonNode? observation)
            {
                var file = Path.Combine(root, "kernel-host.json");
                var declared = new JsonObject { ["configurationType"] = RuntimeConfiguration.RuntimeConfigurationType };
                if (observation is not null) declared["observation"] = observation;
                File.WriteAllText(file, declared.ToJsonString());
                return RuntimeConfiguration.ReadRuntimeConfiguration(file);
            }

            Assert.Null(Read(null).Observation);
            Assert.Equal(new ObservationBounds(64, 2048, 100),
                Read(new JsonObject { ["queueEvents"] = 64, ["queueBytes"] = 2048, ["drainDeadlineMs"] = 100 }).Observation);
            Assert.Equal(new ObservationBounds(7), Read(new JsonObject { ["queueEvents"] = 7 }).Observation);
            foreach (var refused in new JsonNode[]
                     {
                         new JsonObject { ["queueEvents"] = 0 },
                         new JsonObject { ["queueBytes"] = 63 },
                         new JsonObject { ["drainDeadlineMs"] = 60001 },
                         new JsonObject { ["queueEvents"] = "64" },
                         new JsonObject { ["queueEvents"] = 1.5 },
                         new JsonObject { ["queue"] = 64 },
                         new JsonArray()
                     })
            {
                var error = Assert.Throws<InvalidOperationException>(() => Read(refused));
                Assert.Equal("RUNTIME_CONFIGURATION_REJECTED", error.Message);
            }
        }
        finally { Directory.Delete(root, true); }
    }
}
