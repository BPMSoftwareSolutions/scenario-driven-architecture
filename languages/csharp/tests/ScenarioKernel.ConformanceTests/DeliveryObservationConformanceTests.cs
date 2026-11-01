using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The shared delivery observation sampling corpus
/// (conformance/corpus/delivery-observation-sampling/vectors.v1.json): the
/// admission decision and the envelope member check (S1, S10), then the
/// frames, record counts, result lines and exits of resident deliveries
/// (S2-S8) with a planned session and a stub executor. The one-shot envelope
/// path and the unsampled telemetry resolution (S3) run against the real
/// entry and carrier.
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

    [Fact]
    public void Admission_vectors_decide_the_delivery_its_sink_and_its_frames()
    {
        foreach (var vector in Vectors("admission"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.AsObject();
            var envelope = CompileEnvelope("admission", vector);
            var decision = DeliveryObservation.Admit(
                envelope, vector["processObservation"]!.GetValue<bool>(), _ => { }, _ => { });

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
            var refused = Record.Exception(() => CommandCarrier.Validate(CompileEnvelope("admission", vector), vocabulary));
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

    // The vector's executor: write the planned records through the delivery's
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
        return line["observationType"]?.GetValue<string>() switch
        {
            DeliveryObservation.OpenedFrame => "opened" + reference,
            DeliveryObservation.ClosedFrame => $"closed:{line["records"]!.GetValue<int>()}{reference}",
            _ => "record"
        };
    }

    // observation-stream-frame.v1: a closed object with its required members.
    private static void AssertFrame(JsonObject frame, string id)
    {
        var type = frame["observationType"]?.GetValue<string>();
        if (type is not (DeliveryObservation.OpenedFrame or DeliveryObservation.ClosedFrame)) return;
        string[] allowed = type == DeliveryObservation.OpenedFrame
            ? ["observationType", "ref", "observedAt"]
            : ["observationType", "ref", "observedAt", "records"];
        Assert.True(frame.All(member => allowed.Contains(member.Key)), id);
        Assert.True(DateTimeOffset.TryParse(frame["observedAt"]!.GetValue<string>(), out _), id);
        if (type == DeliveryObservation.ClosedFrame) Assert.True(frame["records"]!.GetValue<int>() >= 0, id);
        if (frame["ref"] is not null) Assert.Equal(JsonValueKind.String, frame["ref"]!.GetValueKind());
    }

    [Fact]
    public async Task Delivery_vectors_frame_count_and_close_each_sampled_delivery()
    {
        var vocabulary = DeclaredCompileHarness.CompileVocabulary();
        foreach (var vector in Vectors("deliveries"))
        {
            var id = vector["vectorId"]!.GetValue<string>();
            var expect = vector["expect"]!.AsObject();
            var envelopes = vector["envelopes"]!.AsArray().Select(item => item!.AsObject()).ToList();
            var behaviors = envelopes.Select(item => item["behavior"]!.GetValue<string>()).ToList();
            var channel = new List<JsonObject>();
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
                Session = new PlannedSession(await CompileLeaseAsync(), behaviors.Select(BeginOutcome)),
                CommandOperations = vocabulary,
                Executor = PlannedExecutor(envelopes.Where(item =>
                    item["behavior"]!.GetValue<string>() is "complete" or "execution-failure")),
                OnObservation = channel.Add,
                ProcessObservation = vector["processObservation"]!.GetValue<bool>()
            });

            foreach (var line in channel) AssertFrame(line, id);
            Assert.Equal(
                expect["channel"]!.AsArray().Select(item => item!.GetValue<string>()).ToList(),
                channel.Select(Token).ToList());
            var lines = output.ToString().Split('\n', StringSplitOptions.RemoveEmptyEntries);
            Assert.Equal(
                expect["lines"]!.AsArray().Select(item => item!.GetValue<string>()).ToList(),
                lines.Select(line => JsonNode.Parse(line)!["disposition"]?.GetValue<string>() == "failed"
                    ? "failed" : "result").ToList());
            if (expect["equalLines"] is JsonArray equal)
                Assert.Equal(lines[equal[0]!.GetValue<int>()], lines[equal[1]!.GetValue<int>()]);
            Assert.True(expect["exit"]!.GetValue<int>() == exit, id);
        }
    }

    [Fact]
    public async Task An_unsampled_delivery_under_the_process_default_writes_and_resolves_nothing()
    {
        // The compile harness declares no observation telemetry authority, so a
        // delivery that resolved it would fail; sample:false executes cleanly.
        var vocabulary = DeclaredCompileHarness.CompileVocabulary();
        var channel = new List<JsonObject>();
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
            CommandOperations = vocabulary,
            OnObservation = channel.Add,
            ProcessObservation = true,
            OutputContext = new JsonObject
            {
                ["json"] = false, ["envelope"] = true, ["developerEvidence"] = true,
                ["displayExplicit"] = false, ["compactOutput"] = true
            }
        });

        Assert.Equal(0, exit);
        Assert.Empty(channel);
        Assert.Contains("\"disposition\":\"terminated\"", output.ToString());
        Assert.Contains("\"capabilityId\":\"resident-a\"", output.ToString());
    }

    [Fact]
    public async Task A_one_shot_delivery_closes_its_stream_before_its_failure_line()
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
}
