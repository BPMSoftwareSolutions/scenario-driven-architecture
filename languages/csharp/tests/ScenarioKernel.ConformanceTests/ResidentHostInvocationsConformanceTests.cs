using System.Collections.Concurrent;
using System.Text;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using Xunit;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Resident delivery R5 and R6, as every kernel replays them
/// (conformance/corpus/resident-delivery/host-invocations.v1.json): a delivery
/// has its host execute an invocation on a kernel of another language and waits
/// for the answer, which the kernel reads while the delivery runs; a delivery's
/// declared crossings route its request-named invocations there. A stand-in host
/// answers the invocation lines the kernel writes; the test executor acts
/// through the kernel's own host-invocation and request-named invocation
/// providers.
/// </summary>
public sealed class ResidentHostInvocationsConformanceTests
{
    // $other: a language other than this producer's own.
    private const string OtherLanguage = "python";

    private static readonly Lazy<JsonObject> Corpus = new(() => JsonNode.Parse(File.ReadAllText(Path.Combine(
        RepositoryPaths.RepositoryRoot, "conformance", "corpus", "resident-delivery", "host-invocations.v1.json")))!.AsObject());

    public static TheoryData<string> VectorIds()
    {
        var ids = new TheoryData<string>();
        foreach (var vector in Corpus.Value["vectors"]!.AsArray()) ids.Add(vector!["vectorId"]!.GetValue<string>());
        return ids;
    }

    /// <summary>The kernel's input, written by the test as the host would write it.</summary>
    private sealed class HostInput : TextReader
    {
        private readonly BlockingCollection<string> chunks = new();
        private string current = string.Empty;
        private int position;

        public void WriteLine(JsonObject line)
        {
            try { chunks.Add(line.ToJsonString() + "\n"); }
            catch (InvalidOperationException) { /* the input already ended */ }
        }

        public void End() => chunks.CompleteAdding();

        public override int Read(char[] buffer, int index, int count)
        {
            while (position >= current.Length)
            {
                if (!chunks.TryTake(out var next, Timeout.Infinite)) return 0;
                current = next;
                position = 0;
            }
            var taken = Math.Min(count, current.Length - position);
            current.CopyTo(position, buffer, index, taken);
            position += taken;
            return taken;
        }
    }

    private sealed class LineOutput(Action<JsonObject, int> onLine) : TextWriter
    {
        private readonly StringBuilder pending = new();

        public List<JsonObject> Lines { get; } = [];

        public override Encoding Encoding => Encoding.UTF8;

        public override void Write(char value) => Write(value.ToString());

        public override void Write(string? value)
        {
            var written = new List<(JsonObject, int)>();
            lock (pending)
            {
                pending.Append(value);
                var text = pending.ToString();
                int end;
                while ((end = text.IndexOf('\n')) >= 0)
                {
                    var line = JsonNode.Parse(text[..end])!.AsObject();
                    Lines.Add(line);
                    written.Add((line, Lines.Count));
                    text = text[(end + 1)..];
                }
                pending.Clear().Append(text);
            }
            foreach (var (line, count) in written) onLine(line, count);
        }
    }

    private sealed class LeasedSession(ResidentEnvelopeLease lease) : IResidentSession
    {
        public Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken) => Task.FromResult(lease);
        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }

    private static JsonNode? Other(JsonNode? node) => node switch
    {
        JsonValue value when value.TryGetValue<string>(out var text) && text == "$other" => JsonValue.Create(OtherLanguage),
        JsonObject obj => new JsonObject(obj.Select(member => KeyValuePair.Create(member.Key, Other(member.Value)))),
        JsonArray array => new JsonArray(array.Select(Other).ToArray()),
        _ => node?.DeepClone()
    };

    private static JsonObject Named(string name) => new()
    {
        ["operation"] = "capability invoke",
        ["request"] = new JsonObject { ["object"] = "capability", ["verb"] = "invoke", ["subject"] = name }
    };

    private static JsonObject DetachRequest(JsonObject action)
    {
        var declared = new JsonObject { ["envelope"] = Named(action["envelope"]!.GetValue<string>()) };
        if (action["continues"] is { } continues) declared["continues"] = continues.DeepClone();
        if (action["afterMs"] is { } after) declared["afterMs"] = after.DeepClone();
        if (action["then"] is JsonValue then) declared["then"] = Named(then.GetValue<string>());
        return declared;
    }

    private static JsonObject InputEnvelope(JsonObject declared)
    {
        var named = Named(declared["name"]!.GetValue<string>());
        if (declared["crossings"] is { } crossings) named["request"]!["crossings"] = crossings.DeepClone();
        var envelope = DetachedDeliveries.Envelope(named, declared["id"]?.GetValue<string>());
        if (declared["observation"] is { } observation) envelope["observation"] = observation.DeepClone();
        return envelope;
    }

    private static void Matches(JsonObject expected, JsonObject actual, string label)
    {
        foreach (var (member, value) in expected)
        {
            if (member == "invocation")
            {
                var invocation = actual["invocation"] as JsonObject;
                Assert.True(invocation is not null, $"{label}: no invocation in {actual.ToJsonString()}");
                var envelope = invocation!["envelope"]!.AsObject();
                Assert.Equal("sfx-command-delivery.v1", envelope["deliveryType"]!.GetValue<string>());
                foreach (var (part, expectedPart) in value!.AsObject())
                {
                    var observed = part switch
                    {
                        "sequence" or "language" => invocation[part],
                        "subject" or "input" or "crossings" => envelope["request"]![part],
                        "observation" => envelope["observation"],
                        _ => throw new InvalidOperationException("unknown invocation member " + part)
                    };
                    Assert.True(JsonNode.DeepEquals(expectedPart, observed),
                        $"{label}: invocation.{part} expected {expectedPart?.ToJsonString()} observed {observed?.ToJsonString()}");
                }
                continue;
            }
            var actualValue = member switch
            {
                "envelopeId" => actual[DeliveryTransport.EnvelopeIdMember],
                "envelope" => actual["outcome"]?["envelope"],
                _ => actual[member]
            };
            Assert.True(JsonNode.DeepEquals(value, actualValue),
                $"{label}: {member} expected {value?.ToJsonString()} observed {actualValue?.ToJsonString()}");
        }
    }

    private static bool Matching(JsonObject expected, JsonObject actual)
    {
        try { Matches(expected, actual, string.Empty); return true; }
        catch (Xunit.Sdk.XunitException) { return false; }
    }

    [Theory]
    [MemberData(nameof(VectorIds))]
    public async Task Vector_answers_as_declared(string vectorId)
    {
        var vector = Other(Corpus.Value["vectors"]!.AsArray().OfType<JsonObject>()
            .Single(item => item["vectorId"]!.GetValue<string>() == vectorId))!.AsObject();
        var actions = vector["actions"]!.AsObject();
        var host = vector["host"]!.AsObject();
        var expect = vector["expect"]!.AsObject();
        var expectedLines = expect["lines"]!.AsArray().OfType<JsonObject>().ToList();
        var closeAfter = vector["closeInputAfterLines"]?.GetValue<int>() ?? expectedLines.Count;
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, KernelHostBindings.Empty);
        var part = providers["sda-kernel-delivery-part.v1"];
        var detach = providers["sda-kernel-detached-delivery.v1"];
        var invoke = providers["sda-kernel-host-invocation.v1"];
        var fixture = JsonNode.Parse(await File.ReadAllTextAsync(Path.Combine(
            RepositoryPaths.RepositoryRoot, "conformance", "execution-graph", "fixtures", "graph-compilation.sources.json")))!;
        var dataAccess = await DeclaredCompileHarness.DeclaredDataAccessAsync(
            fixture["sources"]!.AsObject(), DeclaredCompileHarness.RunDeclaredGraphSource());

        var input = new HostInput();
        var answers = new List<Task>();
        var closing = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        var output = new LineOutput((line, count) =>
        {
            if (line["invocation"] is JsonObject invocation)
            {
                var subject = invocation["envelope"]!["request"]!["subject"]!.GetValue<string>();
                if (host[subject] is JsonObject answer && answer["silent"] is null)
                {
                    var delivery = answer["result"] is { } result
                        ? new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject { ["result"] = result.DeepClone() } }
                        : answer["failure"] is JsonObject failure
                            ? new JsonObject
                            {
                                ["disposition"] = "failed",
                                ["errorCode"] = failure["code"]!.DeepClone(),
                                ["error"] = failure.DeepClone()
                            }
                            : answer["delivery"]?.DeepClone();
                    var body = new JsonObject
                    {
                        ["sequence"] = answer["sequence"]?.DeepClone() ?? invocation["sequence"]!.DeepClone(),
                        ["delivery"] = delivery
                    };
                    var reply = new JsonObject();
                    if (line[DeliveryTransport.EnvelopeIdMember] is { } id) reply[DeliveryTransport.EnvelopeIdMember] = id.DeepClone();
                    reply["invocationAnswer"] = body;
                    var after = answer["afterMs"]?.GetValue<int>() ?? 0;
                    lock (answers) answers.Add(Task.Run(async () =>
                    {
                        if (after > 0) await Task.Delay(after);
                        input.WriteLine(reply);
                    }));
                }
            }
            if (count >= closeAfter) closing.TrySetResult();
        });
        var closer = Task.Run(async () =>
        {
            await closing.Task;
            while (true)
            {
                Task[] pending;
                lock (answers) pending = [.. answers];
                await Task.WhenAll(pending);
                lock (answers) if (answers.Count == pending.Length) break;
            }
            input.End();
        });

        var ran = new List<string>();
        var inputs = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
        var received = new Dictionary<string, JsonArray>(StringComparer.Ordinal);
        var executor = new ResidentEnvelopeExecutor(async (envelope, _, _, cancellationToken) =>
        {
            var name = envelope["request"]!["subject"]!.GetValue<string>();
            lock (ran)
            {
                ran.Add(name);
                inputs[name] = envelope["request"]!["input"]?.DeepClone();
                received[name] = [];
            }
            foreach (var action in (actions[name] as JsonArray ?? []).OfType<JsonObject>())
            {
                JsonNode? value = null;
                var answered = false;
                if (action.TryGetPropertyValue("part", out var partValue)) await part(partValue?.DeepClone(), null!, cancellationToken);
                if (action["detach"] is JsonObject declared) await detach(DetachRequest(declared), null!, cancellationToken);
                if (action["invoke"] is JsonObject invocation)
                {
                    var request = new JsonObject
                    {
                        ["language"] = invocation["language"]!.DeepClone(),
                        ["envelope"] = Named(invocation["envelope"]!.GetValue<string>())
                    };
                    value = (await invoke(request, null!, cancellationToken)).OutcomeValue;
                    answered = true;
                }
                if (action["invokeRaw"] is JsonObject raw)
                {
                    value = (await invoke(raw.DeepClone(), null!, cancellationToken)).OutcomeValue;
                    answered = true;
                }
                if (action["cross"] is JsonObject cross)
                {
                    var configuration = new JsonObject
                    {
                        ["capabilityIdPath"] = "capabilityId",
                        ["requestPath"] = "request",
                        ["resultPath"] = "result",
                        ["authoritySource"] = "DATABASE",
                        ["lineageMode"] = "retain-nested-execution"
                    };
                    var carrier = new CarrierContext { SdaRoot = RepositoryPaths.RepositoryRoot, DataAccess = dataAccess };
                    value = await RequestNamedCapabilityInvocationProvider.InvokeRequestNamedCapability(configuration,
                        new JsonObject { ["capabilityId"] = cross["capability"]!.DeepClone(), ["request"] = cross["input"]?.DeepClone() },
                        null, carrier, cancellationToken);
                    answered = true;
                }
                if (action["hold"] is JsonValue hold) await Task.Delay(hold.GetValue<int>(), cancellationToken);
                if (answered) lock (ran) received[name].Add(value?.DeepClone());
            }
            return new JsonObject { ["disposition"] = "terminated", ["outcome"] = new JsonObject { ["envelope"] = name } };
        });

        foreach (var declared in vector["input"]!.AsArray().OfType<JsonObject>()) input.WriteLine(InputEnvelope(declared));
        int exit;
        try
        {
            exit = await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
            {
                BootConfiguration = new KernelBootConfiguration(RepositoryPaths.RepositoryRoot, "DB_CONNECTION_STRING",
                    new CredentialVaultConfiguration("%LOCALAPPDATA%\\sfx\\vault", 8192, "dpapi-credential-store-provider"), 1000, 600000),
                Input = input,
                Output = output,
                Error = new StringWriter(),
                TimeoutMs = vector["timeoutMs"]?.GetValue<int>() ?? 60000,
                DetachedDeliveries = vector["detachedDeliveries"]?.GetValue<int>() ?? 0,
                ConcurrentEnvelopes = vector["concurrentEnvelopes"]?.GetValue<int>() ?? 1,
                SessionFactory = () => new LeasedSession(new ResidentEnvelopeLease
                {
                    Query = new ReadQuerySession(null!, null!, new JsonObject(), 1000),
                    Evidence = new ReadSessionEvidence(),
                    DataAccess = dataAccess,
                    SetupMs = 0,
                    CompleteAsync = _ => Task.CompletedTask
                }),
                Executor = executor
            }).WaitAsync(TimeSpan.FromSeconds(60));
        }
        catch (TimeoutException)
        {
            List<JsonObject> written;
            lock (output.Lines) written = [.. output.Lines];
            throw new TimeoutException("The kernel did not end; it wrote: "
                + string.Join(" | ", written.Select(line => line.ToJsonString())));
        }
        finally
        {
            closing.TrySetResult();
            await closer.WaitAsync(TimeSpan.FromSeconds(10));
        }

        Assert.Equal(expect["exit"]!.GetValue<int>(), exit);
        List<JsonObject> lines;
        lock (output.Lines) lines = [.. output.Lines];
        Assert.Equal(expectedLines.Count, lines.Count);
        if (vector["unordered"]?.GetValue<bool>() == true)
        {
            var unmatched = new List<JsonObject>(lines);
            foreach (var expected in expectedLines)
            {
                var match = unmatched.FirstOrDefault(line => Matching(expected, line));
                Assert.True(match is not null, $"no line matches {expected.ToJsonString()}");
                unmatched.Remove(match!);
            }
        }
        else
            for (var index = 0; index < expectedLines.Count; index++) Matches(expectedLines[index], lines[index], $"line {index}");
        foreach (var (name, values) in expect["received"] as JsonObject ?? [])
            Assert.True(JsonNode.DeepEquals(values, received.GetValueOrDefault(name) ?? []),
                $"{name} received {received.GetValueOrDefault(name)?.ToJsonString()}, expected {values?.ToJsonString()}");
        if (expect["ran"] is JsonArray expectedRan)
            Assert.Equal(expectedRan.Select(item => item!.GetValue<string>()), ran);
        foreach (var (name, expectedInput) in expect["inputs"] as JsonObject ?? [])
            Matches(expectedInput!.AsObject(), inputs[name]!.AsObject(), name);
    }

    [Fact]
    public async Task A_host_invocation_outside_a_resident_delivery_is_refused()
    {
        var providers = MechanicRegistry.ResolveSchedulerProviders(RepositoryPaths.RepositoryRoot, KernelHostBindings.Empty);
        var refusal = await Assert.ThrowsAsync<InvalidOperationException>(async () =>
            await providers["sda-kernel-host-invocation.v1"](
                new JsonObject { ["language"] = "python", ["envelope"] = Named("x") }, null!, CancellationToken.None));
        Assert.Equal("HOST_INVOCATION_NOT_BOUND", refusal.Message);
    }

    [Fact]
    public void The_built_in_registry_binds_the_host_invocation_and_provider_requirements_ports()
    {
        var registry = MechanicRegistry.Read(RepositoryPaths.RepositoryRoot);
        foreach (var mechanic in new[] { "sda-kernel-host-invocation.v1", "sda-kernel-provider-requirements.v1" })
            Assert.Contains(registry["overlayBindings"]!.AsArray().OfType<JsonObject>(), rule =>
                rule["mechanicId"]!.GetValue<string>() == mechanic && rule["providerProfileId"]!.GetValue<string>() == mechanic);
    }
}
