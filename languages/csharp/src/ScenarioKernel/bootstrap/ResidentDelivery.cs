using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Runs one envelope through the carrier path against an open lease, observing
/// through the delivery's admitted observation.
/// </summary>
public delegate Task<JsonObject> ResidentEnvelopeExecutor(
    JsonObject envelope,
    ResidentEnvelopeLease lease,
    DeliveryObservation observation,
    CancellationToken cancellationToken);

/// <summary>
/// The resident delivery's boot wiring. The loop owns transport framing only;
/// the envelope runs through the same command carrier path the one-shot
/// delivery uses, and every declared read keeps executing as the declared
/// reader (resolver 0 realizes declared authority).
/// </summary>
public sealed class ResidentDeliveryRequest
{
    public required KernelBootConfiguration BootConfiguration { get; init; }
    public required TextReader Input { get; init; }
    /// <summary>
    /// The kernel's own standard input as bytes, when the kernel process owns it.
    /// Envelope lines are then read from it and never past a line's end;
    /// otherwise from <see cref="Input"/>.
    /// </summary>
    public Stream? InputStream { get; init; }
    public required TextWriter Output { get; init; }
    public required TextWriter Error { get; init; }
    public required int TimeoutMs { get; init; }
    public IResidentSession? Session { get; init; }
    public ResidentEnvelopeExecutor? Executor { get; init; }
    public JsonObject? CommandOperations { get; init; }
    /// <summary>
    /// The sessions beyond the first, one per envelope in flight (R2). Absent, the
    /// boot's database session is created per slot.
    /// </summary>
    public Func<IResidentSession>? SessionFactory { get; init; }
    /// <summary>The bound on tagged envelopes in flight; absent, the boot configuration's (R2).</summary>
    public int? ConcurrentEnvelopes { get; init; }
    /// <summary>The bound on detached deliveries held; absent, the boot configuration's (R4).</summary>
    public int? DetachedDeliveries { get; init; }
    /// <summary>A conformance host may supply the declared CLI invocation contract, as it may the vocabulary.</summary>
    public JsonObject? CliInvocationContract { get; init; }
    /// <summary>The kernel process's observation channel.</summary>
    public IObservationChannel? Observation { get; init; }
    /// <summary>The process default: observation turned on when the kernel started.</summary>
    public bool ProcessObservation { get; init; }
    public Action<JsonObject>? OnPresentation { get; init; }
    public JsonObject? OutputContext { get; init; }
}

public static class ResidentDelivery
{
    /// <summary>The longest envelope line, in UTF-8 bytes, a kernel reads unless its host declares another bound or none.</summary>
    public const int MaximumEnvelopeLineBytes = 8 * 1024 * 1024;

    private static readonly JsonSerializerOptions CompactOptions = new() { WriteIndented = false };

    /// <summary>
    /// Serves envelopes until the input ends. An envelope that carries the
    /// transport's envelope id member is tagged: tagged envelopes run at once up
    /// to the declared bound, each on its own pinned session, and each answer
    /// carries its id (resident delivery R2). An untagged envelope is served
    /// alone, after every envelope in flight has answered, as before.
    /// </summary>
    public static async Task<int> RunAsync(
        ResidentDeliveryRequest request,
        CancellationToken cancellationToken = default)
    {
        var bound = request.ConcurrentEnvelopes ?? request.BootConfiguration.Resident?.ConcurrentEnvelopes
            ?? ResidentBounds.Default.ConcurrentEnvelopes;
        await using var sessions = new ResidentSessionPool(request);
        var output = new ResidentOutput(request.Output);
        var invocations = new HostInvocations();
        var detached = new DetachedDeliveries(request, sessions,
            request.DetachedDeliveries ?? request.BootConfiguration.Resident?.DetachedDeliveries
            ?? ResidentBounds.Default.DetachedDeliveries);
        try { return await ServeAsync(request, sessions, output, detached, invocations, bound, cancellationToken); }
        finally
        {
            // At the end of the input no new detached delivery is admitted; the
            // ones running answer, and the ones still waiting are dropped (R4).
            detached.Close();
            await detached.DrainAsync();
        }
    }

    // The input is read on a reader of its own, so that an answer to a host
    // invocation reaches the delivery that waits for it while that delivery runs,
    // tagged or untagged (R5). Every other line is served here in input order,
    // exactly as when this loop read it itself.
    private static async Task<int> ServeAsync(ResidentDeliveryRequest request, ResidentSessionPool sessions,
        ResidentOutput output, DetachedDeliveries detached, HostInvocations invocations, int bound,
        CancellationToken cancellationToken)
    {
        var lines = Channel.CreateUnbounded<InputLine>(new UnboundedChannelOptions { SingleReader = true, SingleWriter = true });
        var reader = request.InputStream is { } raw ? new EnvelopeLineReader(raw) : new EnvelopeLineReader(request.Input);
        // An absent resident member keeps the default bound; a declared null bounds no line.
        var lineBound = request.BootConfiguration.Resident is { } resident
            ? resident.MaximumEnvelopeLineBytes
            : ResidentBounds.Default.MaximumEnvelopeLineBytes;
        _ = Task.Factory.StartNew(() => ReadInput(reader, lineBound, lines.Writer, invocations),
            CancellationToken.None, TaskCreationOptions.LongRunning, TaskScheduler.Default);
        var inFlight = new Dictionary<string, Task<int?>>(StringComparer.Ordinal);
        int? exit = null;
        while ((exit ??= detached.Fatal) is null)
        {
            var item = await lines.Reader.ReadAsync(CancellationToken.None);
            if (item.Error is { } inputError)
            {
                await DrainAsync(inFlight);
                output.Failure(null, inputError.Code, inputError.Message, inputError.Details);
                return inputError.ExitCode;
            }
            var line = item.Line;
            if (line is null) break;
            if (string.IsNullOrWhiteSpace(line)) continue;
            JsonObject envelope;
            string? envelopeId;
            try
            {
                envelope = KernelEntry.ParseEnvelope(line);
                envelopeId = EnvelopeId(envelope);
                if (envelopeId is not null && inFlight.ContainsKey(envelopeId))
                    throw new KernelEntry.CarrierError("DELIVERY_PROTOCOL_REJECTED",
                        "The envelope id names an envelope still in flight.", 2);
            }
            catch (KernelEntry.CarrierError error)
            {
                await DrainAsync(inFlight);
                output.Failure(null, error.Code, error.Message, error.Details);
                return 2;
            }
            if (envelopeId is null)
            {
                exit = await DrainAsync(inFlight)
                    ?? await ProcessAsync(request, sessions, envelope, null, output, detached, invocations, cancellationToken);
                continue;
            }
            while (exit is null && inFlight.Count >= Math.Max(1, bound))
            {
                await Task.WhenAny(inFlight.Values);
                exit = Collect(inFlight);
            }
            if (exit is not null) break;
            inFlight[envelopeId] = Task.Run(() => ProcessTaggedAsync(request, sessions, envelope, envelopeId, output, detached, invocations, cancellationToken));
            exit = Collect(inFlight);
        }
        var drained = await DrainAsync(inFlight);
        return exit ?? drained ?? 0;
    }

    internal sealed record InputLine(string? Line, KernelEntry.CarrierError? Error);

    // The reader: an answer to a host invocation goes to the delivery that waits
    // for it; any other line is queued for the loop. An answer that names no
    // invocation that waits or ended abandons the waiting ones and ends the input
    // as a protocol rejection; at the end of the input every waiting invocation is
    // abandoned, since no answer can come (R5).
    private static void ReadInput(EnvelopeLineReader input, long? lineBound, ChannelWriter<InputLine> lines,
        HostInvocations invocations)
    {
        try
        {
            while (true)
            {
                string? line;
                try { line = input.ReadLine(lineBound); }
                catch (KernelEntry.CarrierError error)
                {
                    invocations.Abandon();
                    lines.TryWrite(new InputLine(null, error));
                    return;
                }
                catch (Exception error)
                {
                    invocations.Abandon();
                    lines.TryWrite(new InputLine(null, new KernelEntry.CarrierError("DELIVERY_PROTOCOL_REJECTED", error.Message, 2)));
                    return;
                }
                if (line is null)
                {
                    invocations.Abandon();
                    lines.TryWrite(new InputLine(null, null));
                    return;
                }
                if (HostInvocations.AnswerOf(line) is { } answer)
                {
                    if (answer.Rejection is null && invocations.Answer(answer.Key, answer.Delivery) != HostInvocations.Routing.Unknown)
                        continue;
                    invocations.Abandon();
                    lines.TryWrite(new InputLine(null, new KernelEntry.CarrierError("DELIVERY_PROTOCOL_REJECTED",
                        answer.Rejection ?? "The answer names no host invocation that waits.", 2)));
                    return;
                }
                lines.TryWrite(new InputLine(line, null));
            }
        }
        finally { lines.TryComplete(); }
    }

    // The transport's envelope id: absent for an untagged envelope; a value that
    // is not the transport's id shape is a protocol rejection.
    private static string? EnvelopeId(JsonObject envelope)
    {
        if (!envelope.TryGetPropertyValue(DeliveryTransport.EnvelopeIdMember, out var member)) return null;
        if (member is JsonValue value && value.TryGetValue<string>(out var id)
            && System.Text.RegularExpressions.Regex.IsMatch(id, DeliveryTransport.EnvelopeIdPattern))
            return id;
        throw new KernelEntry.CarrierError("DELIVERY_PROTOCOL_REJECTED",
            "The envelope id is not the transport's envelope id.", 2);
    }

    // Removes the envelopes that answered; the first exit any of them asks for.
    private static int? Collect(Dictionary<string, Task<int?>> inFlight)
    {
        int? exit = null;
        foreach (var (id, task) in inFlight.Where(entry => entry.Value.IsCompleted).ToList())
        {
            inFlight.Remove(id);
            exit ??= task.Result;
        }
        return exit;
    }

    private static async Task<int?> DrainAsync(Dictionary<string, Task<int?>> inFlight)
    {
        if (inFlight.Count > 0) await Task.WhenAll(inFlight.Values);
        return Collect(inFlight);
    }

    // A tagged envelope's own failure is its answer; anything the transport did
    // not expect ends the process, as an untagged delivery's does.
    private static async Task<int?> ProcessTaggedAsync(
        ResidentDeliveryRequest request, ResidentSessionPool sessions, JsonObject envelope, string envelopeId,
        ResidentOutput output, DetachedDeliveries detached, HostInvocations invocations, CancellationToken cancellationToken)
    {
        try { return await ProcessAsync(request, sessions, envelope, envelopeId, output, detached, invocations, cancellationToken); }
        catch (Exception error)
        {
            var failure = KernelEntry.FailureOf(error);
            output.Failure(envelopeId, failure.Code, failure.Record);
            return 4;
        }
    }

    /// <summary>
    /// One delivery: its envelope, and every envelope its stream continues as
    /// (R4). A step that continues the stream withholds its own answer; the last
    /// step's answer is the delivery's. The deliveries a step admits start once
    /// its line is written, so they run after it answered.
    /// </summary>
    private static async Task<int?> ProcessAsync(
        ResidentDeliveryRequest request,
        ResidentSessionPool sessions,
        JsonObject envelope,
        string? envelopeId,
        ResidentOutput output,
        DetachedDeliveries detached,
        HostInvocations invocations,
        CancellationToken cancellationToken)
    {
        var stream = new DeliveryStream(envelopeId, output, invocations);
        var step = envelope;
        while (true)
        {
            var outcome = await StepAsync(request, sessions, step, stream,
                envelopeId is null ? StepKind.Untagged : StepKind.Tagged, detached, cancellationToken);
            var continuation = Answered(outcome.Line) ? outcome.Continuation : null;
            if (continuation is null) output.Line(envelopeId, outcome.Line);
            detached.Start(outcome.Admitted);
            if (outcome.Exit is not null || continuation is null) return outcome.Exit;
            if (continuation.AfterMs > 0) await Task.Delay(continuation.AfterMs, cancellationToken);
            step = continuation.Envelope(envelopeId);
        }
    }

    internal static bool Answered(JsonObject line) => line["disposition"]?.GetValue<string>() != "failed";

    internal enum StepKind { Untagged, Tagged, Detached }

    internal sealed record StepOutcome(int? Exit, JsonObject Line, DeliveryContinuation? Continuation, List<JsonObject> Admitted);

    private static JsonObject Failure(string code, string message, JsonNode? details = null)
    {
        var record = new JsonObject { ["code"] = code, ["message"] = message };
        if (details is not null) record["details"] = details.DeepClone();
        return FailureLine(code, record);
    }

    /// <summary>
    /// One envelope on its own session, pin and transaction. Its parts go to
    /// <paramref name="stream"/>; a detached delivery has none. An untagged
    /// envelope's timeout or protocol rejection ends the process, a tagged one's
    /// timeout fails it alone, and a detached one's failures are its answer.
    /// </summary>
    internal static async Task<StepOutcome> StepAsync(
        ResidentDeliveryRequest request,
        ResidentSessionPool sessions,
        JsonObject envelope,
        DeliveryStream? stream,
        StepKind kind,
        DetachedDeliveries detached,
        CancellationToken cancellationToken)
    {
        // The delivery's observation is decided once, at admission, before the
        // session begins (S1, S2). Its closing frame is queued for every result
        // or failure line the loop continues past, and the line never waits for
        // the channel (S5, S11); an exit leaves the stream open (S7).
        // A delivery's declared crossings are admitted before any step runs (R6).
        JsonArray? crossings = null;
        if (envelope["request"] is JsonObject declaredRequest && declaredRequest.TryGetPropertyValue("crossings", out var declaredCrossings))
        {
            try
            {
                DeliveryContracts.AdmitCrossings(request.BootConfiguration.SdaRoot, declaredCrossings);
                var named = declaredCrossings!.AsArray().Select(crossing => crossing!["capabilityId"]!.GetValue<string>()).ToList();
                if (named.Distinct(StringComparer.Ordinal).Count() != named.Count)
                    throw new InvalidOperationException("HOST_CROSSINGS_INVALID");
            }
            catch (InvalidOperationException refusal)
            {
                return new StepOutcome(null, Failure(refusal.Message,
                    "The delivery's crossings are not delivery-crossings.v1, or name one capability more than once."), null, []);
            }
            crossings = (JsonArray)declaredCrossings!.DeepClone();
        }
        var observation = DeliveryObservation.Admit(envelope, request.ProcessObservation, request.Observation);
        observation.Open();
        var admitted = new List<JsonObject>();
        DeliveryContinuation? continuation = null;
        using var envelopeCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var scope = new DeliveryScope
        {
            Crossings = crossings,
            Invoke = (declared, providerCancellation) =>
            {
                DeliveryContracts.AdmitHostInvocationRequest(request.BootConfiguration.SdaRoot, declared);
                if (stream is null) throw new InvalidOperationException("HOST_INVOCATION_NOT_STREAMED");
                var invocation = HostInvocations.Envelope(declared["envelope"]!.AsObject(), envelope["observation"]);
                return stream.InvokeAsync(declared["language"]!.GetValue<string>(), invocation,
                    providerCancellation, envelopeCancellation.Token);
            },
            WritePart = value => stream is null
                ? throw new InvalidOperationException("DELIVERY_PART_NOT_STREAMED")
                : stream.WritePart(value),
            Detach = declared =>
            {
                DetachedDeliveryRequest.Admit(request.BootConfiguration.SdaRoot, declared);
                if (declared["continues"]?.GetValue<string>() == "stream")
                {
                    if (stream is null) throw new InvalidOperationException("DETACHED_STREAM_NOT_OPEN");
                    lock (admitted)
                    {
                        if (continuation is not null) throw new InvalidOperationException("DETACHED_STREAM_ALREADY_CONTINUED");
                        continuation = new DeliveryContinuation(declared);
                    }
                    return new JsonObject { ["admitted"] = true, ["continues"] = "stream" };
                }
                detached.Admit();
                lock (admitted) admitted.Add(declared);
                return new JsonObject { ["admitted"] = true, ["continues"] = "none" };
            }
        };
        var session = sessions.Rent();
        ResidentEnvelopeLease lease;
        try
        {
            var revision = (envelope["request"] as JsonObject)?["authorityRevision"]?.GetValue<string>();
            lease = await session.BeginEnvelopeAsync(revision, cancellationToken);
        }
        catch (ResidentSessionFatal fatal)
        {
            await sessions.DiscardAsync(session);
            return new StepOutcome(fatal.ExitCode, Failure(fatal.Code, fatal.Message), null, admitted);
        }
        catch (Exception error)
        {
            // An envelope that cannot begin, such as a lock timeout while the
            // estate is written, fails alone: the session rolled it back and
            // serves the next envelope, as the Node and Python loops do.
            observation.Close();
            var failure = KernelEntry.FailureOf(error);
            sessions.Return(session);
            return new StepOutcome(null, FailureLine(failure.Code, failure.Record), null, admitted);
        }
        var executor = request.Executor ?? DefaultExecutor(request);
        Task<JsonObject> work;
        using (DeliveryScope.Enter(scope))
            work = ProcessEnvelopeAsync(executor, lease, envelope, observation, envelopeCancellation.Token);
        if (await Task.WhenAny(work, Task.Delay(request.TimeoutMs)) != work)
        {
            envelopeCancellation.Cancel();
            await Task.WhenAny(work, Task.Delay(TimeSpan.FromSeconds(5)));
            await sessions.DiscardAsync(session);
            // A tagged or detached envelope's session is abandoned and its slot
            // serves the next envelope; an untagged delivery ends the process.
            return new StepOutcome(kind == StepKind.Untagged ? 4 : null, Failure("DELIVERY_TIMEOUT",
                $"Delivery exceeded {request.TimeoutMs}ms; external effects may be incomplete."), null, admitted);
        }
        JsonObject result;
        try { result = await work; }
        catch (KernelEntry.CarrierError error) when (error.Code == "DELIVERY_PROTOCOL_REJECTED" && error.ExitCode == 2)
        {
            await sessions.DiscardAsync(session);
            return new StepOutcome(kind == StepKind.Detached ? null : 2,
                Failure(error.Code, error.Message, error.Details), null, admitted);
        }
        catch (ResidentSessionFatal fatal)
        {
            await sessions.DiscardAsync(session);
            return new StepOutcome(fatal.ExitCode, Failure(fatal.Code, fatal.Message), null, admitted);
        }
        catch (Exception error)
        {
            observation.Close();
            var failure = KernelEntry.FailureOf(error);
            sessions.Return(session);
            return new StepOutcome(null, FailureLine(failure.Code, failure.Record), null, admitted);
        }
        observation.Close();
        sessions.Return(session);
        return new StepOutcome(null, result, continuation, admitted);
    }

    private static async Task<JsonObject> ProcessEnvelopeAsync(
        ResidentEnvelopeExecutor executor,
        ResidentEnvelopeLease lease,
        JsonObject envelope,
        DeliveryObservation observation,
        CancellationToken cancellationToken)
    {
        var started = Stopwatch.GetTimestamp();
        JsonObject result;
        try { result = await executor(envelope, lease, observation, cancellationToken); }
        finally
        {
            // The envelope's lifetime ends with its work, after its last read
            // and even past a timeout; a failing release fails nothing (D18).
            await lease.DataAccess.EndDeliveryAsync();
            // finally reverts the cookie (when captured) and rolls the envelope
            // back, so no transaction, lock or identity survives the envelope.
            // A revert that fails is fatal and replaces the delivery cause; any
            // other teardown failure must not.
            try { await lease.CompleteAsync(CancellationToken.None); }
            catch (ResidentSessionFatal) { throw; }
            catch { /* a teardown failure must not replace the delivery cause */ }
        }
        KernelEntry.ApplyProcessEvidence(
            result, lease.Evidence, lease.SetupMs,
            (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency,
            lease.DataAccess.Declarations);
        return result;
    }

    private static ResidentEnvelopeExecutor DefaultExecutor(ResidentDeliveryRequest request) =>
        async (envelope, lease, observation, cancellationToken) =>
        {
            var executed = await KernelEntry.ExecuteKernelCommandInSessionAsync(
                envelope, request.BootConfiguration, lease.Query, lease.DataAccess, lease.Evidence,
                request.CommandOperations, observation.Observe, cancellationToken,
                prepareEnvelope: null, outputContext: request.OutputContext,
                onPresentation: request.OnPresentation, declaredTelemetry: observation.Sampled,
                cliInvocationContract: request.CliInvocationContract);
            return executed.Result;
        };

    internal static JsonObject FailureLine(string code, JsonObject record) => new()
    {
        ["disposition"] = "failed",
        ["errorCode"] = code,
        ["error"] = record
    };

    internal static string Compact(JsonObject line) => line.ToJsonString(CompactOptions);

    public static void WriteFailure(TextWriter output, KernelEntry.CarrierError error) =>
        WriteFailure(output, error.Code, error.Message, error.Details);

    public static void WriteFailure(TextWriter output, string code, string message, JsonNode? details = null)
    {
        var record = new JsonObject { ["code"] = code, ["message"] = message };
        if (details is not null) record["details"] = details.DeepClone();
        WriteFailure(output, code, record);
    }

    public static void WriteFailure(TextWriter output, string code, JsonObject record)
    {
        output.Write(Compact(FailureLine(code, record)) + "\n");
        output.Flush();
    }
}

/// <summary>
/// The resident delivery's output: one compact line per answer, written whole
/// and flushed, whichever envelope in flight finishes first. A tagged answer
/// carries its envelope id first (R2).
/// </summary>
internal sealed class ResidentOutput(TextWriter output)
{
    private readonly object gate = new();

    public void Answer(string? envelopeId, JsonObject result) => WriteAnswer(Tagged(envelopeId, result));

    public void Line(string? envelopeId, JsonObject line) => WriteAnswer(Tagged(envelopeId, line));

    /// <summary>One part of a delivery (delivery-part.v1), written at once.</summary>
    public void Part(string? envelopeId, int sequence, JsonNode? part) =>
        Write(Tagged(envelopeId, new JsonObject { ["sequence"] = sequence, ["part"] = part }));

    /// <summary>One invocation the host is to execute (host-invocation.v1), written at once (R5).</summary>
    public void Invocation(string? envelopeId, int sequence, string language, JsonObject envelope) =>
        Write(Tagged(envelopeId, new JsonObject
        {
            ["invocation"] = new JsonObject { ["sequence"] = sequence, ["language"] = language, ["envelope"] = envelope }
        }));

    public void Failure(string? envelopeId, string code, string message, JsonNode? details = null)
    {
        var record = new JsonObject { ["code"] = code, ["message"] = message };
        if (details is not null) record["details"] = details.DeepClone();
        Failure(envelopeId, code, record);
    }

    public void Failure(string? envelopeId, string code, JsonObject record) =>
        Write(Tagged(envelopeId, ResidentDelivery.FailureLine(code, record)));

    private static JsonObject Tagged(string? envelopeId, JsonObject line)
    {
        if (envelopeId is null) return line;
        var tagged = new JsonObject { [DeliveryTransport.EnvelopeIdMember] = envelopeId };
        foreach (var (member, value) in line.ToList())
        {
            line.Remove(member);
            if (member != DeliveryTransport.EnvelopeIdMember) tagged[member] = value;
        }
        return tagged;
    }

    // R7: an answer another kernel could not carry is written without its execution record.
    private void WriteAnswer(JsonObject line)
    {
        var text = ResidentDelivery.Compact(line);
        if (CarriedLineFit.Over(text)) text = ResidentDelivery.Compact(CarriedLineFit.Answer(line));
        WriteText(text + "\n");
    }

    private void Write(JsonObject line) => WriteText(ResidentDelivery.Compact(line) + "\n");

    private void WriteText(string text)
    {
        lock (gate)
        {
            output.Write(text);
            output.Flush();
        }
    }
}

/// <summary>
/// One pinned session per envelope in flight (R2). The first session is the
/// request's own, as before; the rest come from its session factory, or are
/// the boot's database sessions. A session an envelope abandoned is disposed
/// and never served again.
/// </summary>
internal sealed class ResidentSessionPool(ResidentDeliveryRequest request) : IAsyncDisposable
{
    private readonly object gate = new();
    private readonly Stack<IResidentSession> idle = new();
    private readonly List<IResidentSession> open = [];
    private bool requestSessionServed;

    public IResidentSession Rent()
    {
        lock (gate)
        {
            if (idle.TryPop(out var session)) return session;
            session = !requestSessionServed && request.Session is not null
                ? request.Session
                : request.SessionFactory?.Invoke() ?? DatabaseResidentSession.Create(request.BootConfiguration);
            requestSessionServed = true;
            open.Add(session);
            return session;
        }
    }

    public void Return(IResidentSession session)
    {
        lock (gate) idle.Push(session);
    }

    public async Task DiscardAsync(IResidentSession session)
    {
        lock (gate) open.Remove(session);
        try { await session.DisposeAsync(); }
        catch { /* an abandoned session's teardown must not replace the delivery cause */ }
    }

    public async ValueTask DisposeAsync()
    {
        IResidentSession[] sessions;
        lock (gate)
        {
            sessions = [.. open];
            open.Clear();
            idle.Clear();
        }
        foreach (var session in sessions) await session.DisposeAsync();
    }
}

/// <summary>
/// The resident transport's line reader: one UTF-8 line at a time, ended by LF,
/// a trailing carriage return stripped and a first-line BOM dropped. A line
/// longer than the bound is INPUT_TOO_LARGE; a null bound bounds no line.
/// It never asks its input for more once it holds a line's LF, so a line is
/// served as soon as its LF arrives. A block-filling TextReader.Read can ask
/// again: a StreamReader that decoded past the caller's buffer keeps the rest,
/// LF included, and reads on as if the stream had more, so a kernel whose host
/// waits for the answer before writing again holds the whole line and waits
/// forever. Over the kernel's own standard input this reads bytes and splits on
/// LF, which no other UTF-8 sequence contains; over another reader it reads one
/// character at a time. Bytes after an LF stay for the next line.
/// </summary>
internal sealed class EnvelopeLineReader
{
    private static readonly UTF8Encoding Utf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: false);
    private readonly Stream? stream;
    private readonly TextReader? reader;
    private readonly byte[] block = new byte[65536];
    private int start;
    private int count;
    private bool firstLine = true;

    public EnvelopeLineReader(Stream stream) => this.stream = stream;

    public EnvelopeLineReader(TextReader reader) => this.reader = reader;

    public string? ReadLine(long? maximumBytes) =>
        Finish(stream is not null ? ReadBytes(maximumBytes) : ReadCharacters(maximumBytes));

    private string? ReadBytes(long? maximumBytes)
    {
        var line = new MemoryStream();
        while (true)
        {
            if (start >= count)
            {
                count = stream!.Read(block, 0, block.Length);
                start = 0;
                if (count <= 0)
                {
                    count = 0;
                    return line.Length == 0 ? null : Utf8.GetString(line.GetBuffer(), 0, (int)line.Length);
                }
            }
            var available = block.AsSpan(start, count - start);
            var end = available.IndexOf((byte)'\n');
            var taken = end < 0 ? available : available[..end];
            if (maximumBytes is { } bound && line.Length + taken.Length > bound) throw TooLarge(bound);
            line.Write(taken);
            start += end < 0 ? taken.Length : end + 1;
            if (end >= 0) return Utf8.GetString(line.GetBuffer(), 0, (int)line.Length);
        }
    }

    private string? ReadCharacters(long? maximumBytes)
    {
        // One character per call through the block read every reader serves (a
        // reader may override only that one); asked for one, a StreamReader
        // answers from what it holds and reads only when it holds nothing.
        var builder = new StringBuilder();
        var single = new char[1];
        long bytes = 0;
        while (true)
        {
            if (reader!.Read(single, 0, 1) <= 0) return builder.Length == 0 ? null : builder.ToString();
            var character = single[0];
            if (character == '\n') return builder.ToString();
            builder.Append(character);
            bytes += Utf8Bytes(character);
            if (maximumBytes is { } bound && bytes > bound) throw TooLarge(bound);
        }
    }

    private static KernelEntry.CarrierError TooLarge(long bound) =>
        new("INPUT_TOO_LARGE", $"Envelope line exceeds {bound} bytes.", 2);

    private string? Finish(string? line)
    {
        if (line is null) return null;
        if (line.EndsWith('\r')) line = line[..^1];
        if (firstLine)
        {
            firstLine = false;
            if (line.StartsWith('\uFEFF')) line = line[1..];
        }
        return line;
    }

    // UTF-8 byte lengths of one UTF-16 code unit. A surrogate pair counts its
    // four bytes on the high surrogate; a lone surrogate over-counts, which is
    // safe for a bound.
    private static int Utf8Bytes(char character) =>
        character < 0x80 ? 1
        : character < 0x800 ? 2
        : character is >= '\uD800' and <= '\uDBFF' ? 4
        : character is >= '\uDC00' and <= '\uDFFF' ? 0
        : 3;
}

/// <summary>
/// A delivery's stream: its parts (R3) and its host invocations (R5), each
/// numbered from 1 across every envelope the stream continues as.
/// </summary>
internal sealed class DeliveryStream(string? envelopeId, ResidentOutput output, HostInvocations invocations)
{
    private readonly object gate = new();
    private int sequence;
    private int invocationSequence;

    /// <summary>
    /// Writes one invocation for the host and waits for its answer, which is
    /// registered before the line is written. The invocation ends with its
    /// delivery; an answer that comes after is dropped (R5).
    /// </summary>
    public async Task<JsonNode?> InvokeAsync(string language, JsonObject envelope,
        CancellationToken providerCancellation, CancellationToken envelopeCancellation)
    {
        int number;
        Task<JsonNode?> answered;
        HostInvocations.Key key;
        lock (gate)
        {
            // Once the input ended or was rejected, no answer can come: the
            // invocation fails at once and writes no line.
            if (invocations.Abandoned) throw new InvalidOperationException("HOST_INVOCATION_ABANDONED");
            number = ++invocationSequence;
            key = new HostInvocations.Key(envelopeId ?? string.Empty, number);
            answered = invocations.Wait(key);
            output.Invocation(envelopeId, number, language, envelope);
        }
        using var ending = CancellationTokenSource.CreateLinkedTokenSource(providerCancellation, envelopeCancellation);
        JsonNode? delivery;
        try { delivery = await answered.WaitAsync(ending.Token); }
        catch (OperationCanceledException)
        {
            invocations.End(key);
            throw;
        }
        return HostInvocations.Answered(delivery);
    }

    public int WritePart(JsonNode? part)
    {
        lock (gate)
        {
            sequence++;
            output.Part(envelopeId, sequence, part);
            return sequence;
        }
    }
}

/// <summary>The envelope a stream continues as, after its declared delay (R4).</summary>
internal sealed record DeliveryContinuation(JsonObject Declared)
{
    public int AfterMs => Declared["afterMs"]?.GetValue<int>() ?? 0;

    public JsonObject Envelope(string? envelopeId) => DetachedDeliveries.Envelope(Declared["envelope"]!.AsObject(), envelopeId);
}

/// <summary>
/// The detached deliveries a resident kernel holds (R4): each runs as its own
/// envelope after the envelope that admitted it ended, optionally after its
/// declared delay, with no session held while it waits. Its answer is the
/// request input of its declared then delivery, which runs in its place; it is
/// never written to the host. The host's bound counts the deliveries held,
/// pending or running; with no bound declared none is offered. Once closed, no
/// new delivery is admitted, waiting ones are dropped, and running ones answer.
/// </summary>
internal sealed class DetachedDeliveries(ResidentDeliveryRequest request, ResidentSessionPool sessions, int bound)
{
    private readonly object gate = new();
    private readonly List<Task> running = [];
    private readonly CancellationTokenSource closing = new();
    private int held;
    private bool closed;

    public int? Fatal { get; private set; }

    public void Admit()
    {
        lock (gate)
        {
            if (bound <= 0) throw new InvalidOperationException("DETACHED_DELIVERY_NOT_OFFERED");
            if (closed) throw new InvalidOperationException("DETACHED_DELIVERY_CLOSED");
            if (held >= bound) throw new InvalidOperationException("DETACHED_DELIVERY_BOUND_EXCEEDED");
            held++;
        }
    }

    public void Start(IEnumerable<JsonObject> admitted)
    {
        foreach (var declared in admitted)
            lock (gate) running.Add(Task.Run(() => RunAsync(declared)));
    }

    public static JsonObject Envelope(JsonObject declared, string? envelopeId)
    {
        var envelope = new JsonObject
        {
            ["deliveryType"] = DeliveryTransport.DeliveryType,
            ["operation"] = declared["operation"]!.DeepClone(),
            ["request"] = declared["request"]!.DeepClone()
        };
        if (envelopeId is not null) envelope[DeliveryTransport.EnvelopeIdMember] = envelopeId;
        return envelope;
    }

    private async Task RunAsync(JsonObject declared)
    {
        try
        {
            if (declared["afterMs"]?.GetValue<int>() is > 0 and var after) await Task.Delay(after, closing.Token);
            var envelope = declared["envelope"]!.AsObject();
            while (true)
            {
                var outcome = await ResidentDelivery.StepAsync(request, sessions, Envelope(envelope, null), null,
                    ResidentDelivery.StepKind.Detached, this, CancellationToken.None);
                Start(outcome.Admitted);
                if (outcome.Exit is not null) lock (gate) Fatal ??= outcome.Exit;
                if (outcome.Exit is not null || declared["then"] is not JsonObject then) return;
                // The then delivery runs in this one's place, with its answer as input.
                envelope = (JsonObject)then.DeepClone();
                envelope["request"]!["input"] = outcome.Line.DeepClone();
                declared = new JsonObject();
            }
        }
        catch (OperationCanceledException) { /* a delivery still waiting when the input ended is dropped */ }
        finally { lock (gate) held--; }
    }

    public void Close()
    {
        lock (gate) closed = true;
        closing.Cancel();
    }

    public async Task DrainAsync()
    {
        while (true)
        {
            Task[] pending;
            lock (gate) pending = running.Where(task => !task.IsCompleted).ToArray();
            if (pending.Length == 0) return;
            await Task.WhenAll(pending);
        }
    }
}

/// <summary>
/// The host invocations a resident kernel waits on (R5), keyed by the envelope
/// id of the delivery that waits (empty for an untagged one) and the
/// invocation's sequence. An answer routes to the invocation that waits; one for
/// an invocation that ended with its delivery is dropped; any other is a
/// protocol rejection. Abandoning fails every invocation that waits, and every
/// one asked for after it.
/// </summary>
internal sealed class HostInvocations
{
    public readonly record struct Key(string EnvelopeId, int Sequence);

    public enum Routing { Routed, Dropped, Unknown }

    public sealed record ParsedAnswer(Key Key, JsonNode? Delivery, string? Rejection);

    private readonly object gate = new();
    private readonly Dictionary<Key, TaskCompletionSource<JsonNode?>> waiting = [];
    private readonly HashSet<Key> ended = [];
    private bool abandoned;

    public bool Abandoned { get { lock (gate) return abandoned; } }

    public Task<JsonNode?> Wait(Key key)
    {
        lock (gate)
        {
            if (abandoned) return Task.FromException<JsonNode?>(new InvalidOperationException("HOST_INVOCATION_ABANDONED"));
            ended.Remove(key);
            var answer = new TaskCompletionSource<JsonNode?>(TaskCreationOptions.RunContinuationsAsynchronously);
            waiting[key] = answer;
            return answer.Task;
        }
    }

    public Routing Answer(Key key, JsonNode? delivery)
    {
        lock (gate)
        {
            if (waiting.Remove(key, out var answer))
            {
                ended.Add(key);
                answer.TrySetResult(delivery);
                return Routing.Routed;
            }
            return ended.Contains(key) ? Routing.Dropped : Routing.Unknown;
        }
    }

    public void End(Key key)
    {
        lock (gate)
            if (waiting.Remove(key, out var answer))
            {
                ended.Add(key);
                answer.TrySetCanceled();
            }
    }

    public void Abandon()
    {
        lock (gate)
        {
            abandoned = true;
            foreach (var answer in waiting.Values)
                answer.TrySetException(new InvalidOperationException("HOST_INVOCATION_ABANDONED"));
            waiting.Clear();
        }
    }

    /// <summary>
    /// The answer a line carries (host-invocation-answer.v1), or null for a line
    /// that is not one. A line that names invocationAnswer but is not its shape
    /// is a rejection.
    /// </summary>
    public static ParsedAnswer? AnswerOf(string line)
    {
        if (!line.Contains("\"invocationAnswer\"", StringComparison.Ordinal)) return null;
        JsonObject? parsed;
        try { parsed = JsonNode.Parse(line) as JsonObject; }
        catch (JsonException) { return null; }
        if (parsed is null || !parsed.TryGetPropertyValue("invocationAnswer", out var member)) return null;
        string envelopeId = string.Empty;
        if (parsed.TryGetPropertyValue(DeliveryTransport.EnvelopeIdMember, out var id))
        {
            if (id is not JsonValue idValue || !idValue.TryGetValue<string>(out var text))
                return new ParsedAnswer(default, null, "The answer's envelope id is not a string.");
            envelopeId = text;
        }
        if (member is not JsonObject body || body["sequence"] is not JsonValue sequenceValue
            || !sequenceValue.TryGetValue<int>(out var sequence) || sequence < 1 || !body.ContainsKey("delivery")
            || parsed.Count > (parsed.ContainsKey(DeliveryTransport.EnvelopeIdMember) ? 2 : 1) || body.Count != 2)
            return new ParsedAnswer(default, null, "The answer is not host-invocation-answer.v1.");
        return new ParsedAnswer(new Key(envelopeId, sequence), body["delivery"]?.DeepClone(), null);
    }

    /// <summary>
    /// The envelope the host executes: the declared operation and request as an
    /// sfx-command-delivery.v1 envelope, with the current envelope's observation
    /// member unchanged.
    /// </summary>
    public static JsonObject Envelope(JsonObject declared, JsonNode? observation)
    {
        var envelope = DetachedDeliveries.Envelope(declared, null);
        if (observation is not null) envelope["observation"] = observation.DeepClone();
        return envelope;
    }

    /// <summary>
    /// What an answered delivery is to the step: a delivery with an outcome is its
    /// declared scenario output, as an in-process nested delivery's is; a failed
    /// delivery fails the step with its code and message unchanged.
    /// </summary>
    public static JsonNode? Answered(JsonNode? delivery)
    {
        if (delivery is JsonObject answered)
        {
            if (answered["outcome"] is JsonObject outcome) return KernelEntry.ScenarioOutput(outcome)?.DeepClone();
            if (answered["disposition"] is JsonValue disposition && disposition.TryGetValue<string>(out var kind) && kind == "failed"
                && answered["errorCode"] is JsonValue codeValue && codeValue.TryGetValue<string>(out var code) && code.Length > 0)
            {
                var message = answered["error"]?["message"] is JsonValue messageValue && messageValue.TryGetValue<string>(out var text)
                    ? text : code;
                throw new KernelEntry.CarrierError(code, message, 4, answered["error"]?["details"]?.DeepClone());
            }
        }
        throw new InvalidOperationException("HOST_INVOCATION_ANSWER_INVALID");
    }
}
