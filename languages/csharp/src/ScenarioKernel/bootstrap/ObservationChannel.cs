using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The observation channel's queue bounds (rule S12): host configuration, the
/// <c>observation</c> object of the runtime configuration, with these defaults.
/// </summary>
public sealed record ObservationBounds(int QueueEvents = 512, long QueueBytes = 1048576, int DrainDeadlineMs = 2000)
{
    public static ObservationBounds Default { get; } = new();
}

/// <summary>Where a delivery's records and frames go.</summary>
public interface IObservationChannel
{
    /// <summary>Queues a record; false when the full queue refused it.</summary>
    bool Record(JsonObject value);

    /// <summary>Queues a frame; frames are always admitted.</summary>
    void Frame(JsonObject value);
}

/// <summary>
/// The kernel's observation channel (rules S11 and S12 of
/// kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json):
/// one bounded FIFO queue per process and one independent writer that drains it
/// to the channel in order. Recording appends and returns; execution, results
/// and the next envelope never wait for the writer. A record the full queue
/// cannot take is refused and frames are always admitted. A line counts against
/// the bounds from the moment it is queued until it has been written.
/// </summary>
public sealed class ObservationChannel : IObservationChannel
{
    private static readonly JsonSerializerOptions Compact = new() { WriteIndented = false };

    private readonly Channel<(string Line, int Bytes)> lines = Channel.CreateUnbounded<(string, int)>(
        new UnboundedChannelOptions { SingleReader = true, AllowSynchronousContinuations = false });
    private readonly TextWriter writer;
    private readonly ObservationBounds bounds;
    private readonly object gate = new();
    private readonly Task writing;
    private Task<bool>? draining;
    private int queued;
    private long queuedBytes;

    public ObservationChannel(TextWriter writer, ObservationBounds? bounds = null)
    {
        this.writer = writer;
        this.bounds = bounds ?? ObservationBounds.Default;
        writing = Task.Run(WriteAsync);
    }

    /// <summary>
    /// The channel is the last guard: a record that carries a released
    /// credential is redacted, and one that cannot be redacted is refused,
    /// never written (C3, C6).
    /// </summary>
    public bool Record(JsonObject value)
    {
        JsonObject observed;
        try { observed = ReleasedCredentials.Process.Redact(value); }
        catch { return false; }
        // R7: a record another kernel could not carry is written as its identifying members.
        var json = observed.ToJsonString(Compact);
        if (CarriedLineFit.Over(json)) json = CarriedLineFit.Observation(observed).ToJsonString(Compact);
        return Enqueue("SFX_OBSERVATION " + json + "\n", frame: false);
    }

    public void Frame(JsonObject value) => Enqueue(Line(value), frame: true);

    /// <summary>
    /// Ends the channel at process end: no further line is admitted and the
    /// writer drains for at most the drain deadline, once however often it is
    /// asked. False when lines remain.
    /// </summary>
    public Task<bool> DrainAsync()
    {
        lock (gate) return draining ??= DrainCoreAsync();
    }

    private async Task<bool> DrainCoreAsync()
    {
        lines.Writer.TryComplete();
        return await Task.WhenAny(writing, Task.Delay(bounds.DrainDeadlineMs)) == writing;
    }

    private static string Line(JsonObject value) => "SFX_OBSERVATION " + value.ToJsonString(Compact) + "\n";

    private bool Enqueue(string line, bool frame)
    {
        var bytes = Encoding.UTF8.GetByteCount(line);
        lock (gate)
        {
            if (!frame && (queued >= bounds.QueueEvents || queuedBytes + bytes > bounds.QueueBytes)) return false;
            if (!lines.Writer.TryWrite((line, bytes))) return false;
            queued++;
            queuedBytes += bytes;
        }
        return true;
    }

    private async Task WriteAsync()
    {
        await foreach (var (line, bytes) in lines.Reader.ReadAllAsync())
        {
            try
            {
                writer.Write(line);
                writer.Flush();
            }
            catch { /* Observation is not execution authority. */ }
            lock (gate)
            {
                queued--;
                queuedBytes -= bytes;
            }
        }
    }
}
