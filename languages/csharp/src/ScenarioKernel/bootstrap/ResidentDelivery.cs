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
    /// <summary>The kernel process's observation channel.</summary>
    public IObservationChannel? Observation { get; init; }
    /// <summary>The process default: observation turned on when the kernel started.</summary>
    public bool ProcessObservation { get; init; }
    public Action<JsonObject>? OnPresentation { get; init; }
    public JsonObject? OutputContext { get; init; }
    /// <summary>The admitted host authority bundle the deliveries it serves resolve from (ADR-0020).</summary>
    public HostAuthorityBundle? HostAuthority { get; init; }
    /// <summary>A host authority bundle being recorded from the estate.</summary>
    public HostAuthorityRecorder? HostRecorder { get; init; }
}

public static class ResidentDelivery
{
    public const int MaximumEnvelopeLineBytes = 8 * 1024 * 1024;

    private static readonly JsonSerializerOptions CompactOptions = new() { WriteIndented = false };

    public static async Task<int> RunAsync(
        ResidentDeliveryRequest request,
        CancellationToken cancellationToken = default)
    {
        await using var session = request.Session ?? DatabaseResidentSession.Create(request.BootConfiguration);
        var input = new EnvelopeLineReader(request.Input);
        while (true)
        {
            string? line;
            try { line = input.ReadLine(MaximumEnvelopeLineBytes); }
            catch (KernelEntry.CarrierError error)
            {
                WriteFailure(request.Output, error);
                return error.ExitCode;
            }
            if (line is null) return 0;
            if (string.IsNullOrWhiteSpace(line)) continue;
            JsonObject envelope;
            try { envelope = KernelEntry.ParseEnvelope(line); }
            catch (KernelEntry.CarrierError error)
            {
                WriteFailure(request.Output, error);
                return 2;
            }
            var exit = await ProcessAsync(request, session, envelope, cancellationToken);
            if (exit is not null) return exit.Value;
        }
    }

    private static async Task<int?> ProcessAsync(
        ResidentDeliveryRequest request,
        IResidentSession session,
        JsonObject envelope,
        CancellationToken cancellationToken)
    {
        // The delivery's observation is decided once, at admission, before the
        // session begins (S1, S2). Its closing frame is queued for every result
        // or failure line the loop continues past, and the line never waits for
        // the channel (S5, S11); an exit leaves the stream open (S7).
        var observation = DeliveryObservation.Admit(envelope, request.ProcessObservation, request.Observation);
        observation.Open();
        ResidentEnvelopeLease lease;
        // A delivery the host bundle serves resolves every declaration from it
        // and begins the estate envelope only at its first data query (H5).
        if (request.HostAuthority is { } hostAuthority && hostAuthority.ServesEnvelope(envelope))
            lease = HostedLease(session, hostAuthority, cancellationToken);
        else
        {
            try { lease = await session.BeginEnvelopeAsync(cancellationToken); }
            catch (ResidentSessionFatal fatal)
            {
                WriteFailure(request.Output, fatal.Code, fatal.Message);
                return fatal.ExitCode;
            }
            catch (Exception error)
            {
                // An envelope that cannot begin, such as a lock timeout while the
                // estate is written, fails alone: the session rolled it back and
                // serves the next envelope, as the Node and Python loops do.
                observation.Close();
                var failure = KernelEntry.FailureOf(error);
                WriteFailure(request.Output, failure.Code, failure.Record);
                return null;
            }
        }
        var executor = request.Executor ?? DefaultExecutor(request);
        using var envelopeCancellation = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        var work = ProcessEnvelopeAsync(executor, lease, envelope, observation, envelopeCancellation.Token);
        if (await Task.WhenAny(work, Task.Delay(request.TimeoutMs)) != work)
        {
            envelopeCancellation.Cancel();
            await Task.WhenAny(work, Task.Delay(TimeSpan.FromSeconds(5)));
            await session.DisposeAsync();
            WriteFailure(request.Output, "DELIVERY_TIMEOUT",
                $"Delivery exceeded {request.TimeoutMs}ms; external effects may be incomplete.");
            return 4;
        }
        JsonObject result;
        try { result = await work; }
        catch (KernelEntry.CarrierError error) when (error.Code == "DELIVERY_PROTOCOL_REJECTED")
        {
            WriteFailure(request.Output, error);
            await session.DisposeAsync();
            return 2;
        }
        catch (ResidentSessionFatal fatal)
        {
            WriteFailure(request.Output, fatal.Code, fatal.Message);
            await session.DisposeAsync();
            return fatal.ExitCode;
        }
        catch (Exception error)
        {
            observation.Close();
            var failure = KernelEntry.FailureOf(error);
            WriteFailure(request.Output, failure.Code, failure.Record);
            return null;
        }
        observation.Close();
        // A recorded delivery carries the bundle recorded so far in its evidence;
        // the host persists it and pins its manifest digest (H9).
        if (request.HostRecorder is { } recorder && recorder.RecordsEnvelope(envelope)) recorder.AttachTo(result);
        request.Output.Write(result.ToJsonString(CompactOptions) + "\n");
        request.Output.Flush();
        return null;
    }

    /// <summary>
    /// A served delivery's lease: the bundle answers every declared read, and the
    /// estate envelope (transaction, pin, impersonation) begins only when a data
    /// query first needs it. A delivery that queries no data never opens one.
    /// </summary>
    private static ResidentEnvelopeLease HostedLease(
        IResidentSession session, HostAuthorityBundle bundle, CancellationToken cancellationToken)
    {
        var estate = new Lazy<Task<ResidentEnvelopeLease>>(
            () => session.BeginEnvelopeAsync(cancellationToken), LazyThreadSafetyMode.ExecutionAndPublication);
        var evidence = new ReadSessionEvidence();
        return new ResidentEnvelopeLease
        {
            Query = new DeferredReadSession(async () => (await estate.Value).Query),
            Evidence = evidence,
            DataAccess = DataAccess.ForHostAuthority(bundle),
            SetupMs = 0,
            CompleteAsync = async token =>
            {
                if (!estate.IsValueCreated) return;
                var begun = estate.Value;
                try { await begun; }
                catch { return; /* the failed begin already failed the query that needed it */ }
                var lease = begun.Result;
                try { await lease.CompleteAsync(token); }
                finally
                {
                    evidence.Connections = lease.Evidence.Connections;
                    evidence.Pins = lease.Evidence.Pins;
                    evidence.ReaderSwitches = lease.Evidence.ReaderSwitches;
                    evidence.Queries += lease.Evidence.Queries;
                    evidence.SetupMs = lease.Evidence.SetupMs;
                    evidence.TotalMs = lease.Evidence.TotalMs;
                    evidence.Reused = lease.Evidence.Reused;
                }
            }
        };
    }

    private sealed class DeferredReadSession(Func<Task<IReadSession>> begin) : IReadSession
    {
        public JsonObject? Authority => null;

        public async Task<JsonObject> QueryAsync(string statement, JsonObject? options, CancellationToken cancellationToken = default) =>
            await (await begin()).QueryAsync(statement, options, cancellationToken);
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
            var dataAccess = request.HostRecorder is { } recorder && recorder.RecordsEnvelope(envelope)
                ? lease.DataAccess.WithRecording(recorder)
                : lease.DataAccess;
            var executed = await KernelEntry.ExecuteKernelCommandInSessionAsync(
                envelope, request.BootConfiguration, lease.Query, dataAccess, lease.Evidence,
                request.CommandOperations, observation.Observe, cancellationToken,
                prepareEnvelope: null, outputContext: request.OutputContext,
                onPresentation: request.OnPresentation, declaredTelemetry: observation.Sampled);
            return executed.Result;
        };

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
        output.Write(new JsonObject
        {
            ["disposition"] = "failed",
            ["errorCode"] = code,
            ["error"] = record
        }.ToJsonString(CompactOptions) + "\n");
        output.Flush();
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
