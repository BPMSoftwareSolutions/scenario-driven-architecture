using System.Diagnostics;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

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
        var input = new EnvelopeLineReader(request.Input);
        var inFlight = new Dictionary<string, Task<int?>>(StringComparer.Ordinal);
        int? exit = null;
        while (exit is null)
        {
            string? line;
            try { line = input.ReadLine(MaximumEnvelopeLineBytes); }
            catch (KernelEntry.CarrierError error)
            {
                await DrainAsync(inFlight);
                output.Failure(null, error.Code, error.Message, error.Details);
                return error.ExitCode;
            }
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
                    ?? await ProcessAsync(request, sessions, envelope, null, output, cancellationToken);
                continue;
            }
            while (exit is null && inFlight.Count >= Math.Max(1, bound))
            {
                await Task.WhenAny(inFlight.Values);
                exit = Collect(inFlight);
            }
            if (exit is not null) break;
            inFlight[envelopeId] = Task.Run(() => ProcessTaggedAsync(request, sessions, envelope, envelopeId, output, cancellationToken));
            exit = Collect(inFlight);
        }
        return await DrainAsync(inFlight) is { } drained && exit is null ? drained : exit ?? 0;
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
        ResidentOutput output, CancellationToken cancellationToken)
    {
        try { return await ProcessAsync(request, sessions, envelope, envelopeId, output, cancellationToken); }
        catch (Exception error)
        {
            var failure = KernelEntry.FailureOf(error);
            output.Failure(envelopeId, failure.Code, failure.Record);
            return 4;
        }
    }

    private static async Task<int?> ProcessAsync(
        ResidentDeliveryRequest request,
        ResidentSessionPool sessions,
        JsonObject envelope,
        string? envelopeId,
        ResidentOutput output,
        CancellationToken cancellationToken)
    {
        // The delivery's observation is decided once, at admission, before the
        // session begins (S1, S2). Its closing frame is queued for every result
        // or failure line the loop continues past, and the line never waits for
        // the channel (S5, S11); an exit leaves the stream open (S7).
        var observation = DeliveryObservation.Admit(envelope, request.ProcessObservation, request.Observation);
        observation.Open();
        var session = sessions.Rent();
        ResidentEnvelopeLease lease;
        try { lease = await session.BeginEnvelopeAsync(cancellationToken); }
        catch (ResidentSessionFatal fatal)
        {
            output.Failure(envelopeId, fatal.Code, fatal.Message);
            await sessions.DiscardAsync(session);
            return fatal.ExitCode;
        }
        catch (Exception error)
        {
            // An envelope that cannot begin, such as a lock timeout while the
            // estate is written, fails alone: the session rolled it back and
            // serves the next envelope, as the Node and Python loops do.
            observation.Close();
            var failure = KernelEntry.FailureOf(error);
            output.Failure(envelopeId, failure.Code, failure.Record);
            sessions.Return(session);
            return null;
        }
        var executor = request.Executor ?? DefaultExecutor(request);
        using var envelopeCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var work = ProcessEnvelopeAsync(executor, lease, envelope, observation, envelopeCancellation.Token);
        if (await Task.WhenAny(work, Task.Delay(request.TimeoutMs)) != work)
        {
            envelopeCancellation.Cancel();
            await Task.WhenAny(work, Task.Delay(TimeSpan.FromSeconds(5)));
            await sessions.DiscardAsync(session);
            output.Failure(envelopeId, "DELIVERY_TIMEOUT",
                $"Delivery exceeded {request.TimeoutMs}ms; external effects may be incomplete.");
            // A tagged envelope's session is abandoned and its slot serves the
            // next envelope; an untagged delivery ends the process, as before.
            return envelopeId is null ? 4 : null;
        }
        JsonObject result;
        try { result = await work; }
        catch (KernelEntry.CarrierError error) when (error.Code == "DELIVERY_PROTOCOL_REJECTED")
        {
            output.Failure(envelopeId, error.Code, error.Message, error.Details);
            await sessions.DiscardAsync(session);
            return 2;
        }
        catch (ResidentSessionFatal fatal)
        {
            output.Failure(envelopeId, fatal.Code, fatal.Message);
            await sessions.DiscardAsync(session);
            return fatal.ExitCode;
        }
        catch (Exception error)
        {
            observation.Close();
            var failure = KernelEntry.FailureOf(error);
            output.Failure(envelopeId, failure.Code, failure.Record);
            sessions.Return(session);
            return null;
        }
        observation.Close();
        sessions.Return(session);
        output.Answer(envelopeId, result);
        return null;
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

    public void Answer(string? envelopeId, JsonObject result) => Write(Tagged(envelopeId, result));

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

    private void Write(JsonObject line)
    {
        var text = ResidentDelivery.Compact(line) + "\n";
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
/// One bounded UTF-8 line reader for the resident transport. Reads at most
/// <see cref="ResidentDelivery.MaximumEnvelopeLineBytes"/> bytes per line,
/// strips a trailing carriage return, and drops a leading BOM on the first
/// line; block buffering keeps characters after a newline for the next line.
/// </summary>
internal sealed class EnvelopeLineReader
{
    private readonly TextReader reader;
    private readonly char[] buffer = new char[65536];
    private int start;
    private int count;
    private bool firstLine = true;

    public EnvelopeLineReader(TextReader reader) => this.reader = reader;

    public string? ReadLine(int maximumBytes)
    {
        var builder = new StringBuilder();
        var bytes = 0;
        while (true)
        {
            if (start >= count)
            {
                count = reader.Read(buffer, 0, buffer.Length);
                start = 0;
                if (count <= 0)
                    return builder.Length == 0 ? null : Finish(builder);
            }
            while (start < count)
            {
                var character = buffer[start++];
                if (character == '\n') return Finish(builder);
                builder.Append(character);
                bytes += Utf8Bytes(character);
                if (bytes > maximumBytes)
                    throw new KernelEntry.CarrierError("INPUT_TOO_LARGE",
                        "Envelope line exceeds 8 MiB.", 2);
            }
        }
    }

    private string Finish(StringBuilder builder)
    {
        if (builder.Length > 0 && builder[^1] == '\r') builder.Length--;
        var line = builder.ToString();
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
