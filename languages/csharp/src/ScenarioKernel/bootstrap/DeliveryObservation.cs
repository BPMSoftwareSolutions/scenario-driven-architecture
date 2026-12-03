using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// One delivery's declared observation (delivery-observation.v1; rules S1-S12 of
/// kernel/semantic-authority/execution/delivery-observation-sampling.semantic-authority.json).
/// It is decided once, at admission: a well-formed envelope member decides, and
/// an absent or malformed member leaves the process default (envelope
/// validation refuses a malformed one). An unsampled delivery has no sink. An
/// explicit <c>sample: true</c> frames the delivery's stream on the channel:
/// one opening frame, its records, and one closing frame that counts the
/// records queued and the records the full queue refused.
/// </summary>
public sealed class DeliveryObservation
{
    public const string Member = DeliveryTransport.ObservationMember;
    public const string OpenedFrame = "observation-stream-opened.v1";
    public const string ClosedFrame = "observation-stream-closed.v1";

    private static readonly Regex StreamReference = new(@"^[A-Za-z0-9._:/-]{1,256}\z", RegexOptions.CultureInvariant);

    private readonly IObservationChannel? channel;
    private int records;
    private int dropped;
    private bool opened;
    private bool closed;

    private DeliveryObservation(bool sampled, bool framed, string? reference, Func<JsonObject, bool>? sink, IObservationChannel? channel)
    {
        Sampled = sampled;
        Framed = framed;
        Reference = reference;
        this.channel = channel;
        if (sink is not null)
            Observe = value =>
            {
                if (sink(value)) Interlocked.Increment(ref records);
                else Interlocked.Increment(ref dropped);
            };
    }

    public bool Sampled { get; }
    public bool Framed { get; }
    public string? Reference { get; }

    /// <summary>
    /// The delivery's one observation sink, shared by every execution root it
    /// produces, nested children included; null when it is not sampled. It
    /// queues the record and returns: it never waits on the channel.
    /// </summary>
    public Action<JsonObject>? Observe { get; }

    public static bool IsWellFormed(JsonNode? member) =>
        member is JsonObject declared
        && declared.All(item => item.Key is "sample" or "ref")
        && declared["sample"] is JsonValue sample
        && sample.GetValueKind() is JsonValueKind.True or JsonValueKind.False
        && (!declared.ContainsKey("ref")
            || declared["ref"] is JsonValue reference
            && reference.GetValueKind() == JsonValueKind.String
            && StreamReference.IsMatch(reference.GetValue<string>()));

    /// <summary>
    /// The admission decision. A sampled delivery records through
    /// <paramref name="channel"/>, whether the process default or its own
    /// member sampled it; only the member frames it.
    /// </summary>
    public static DeliveryObservation Admit(JsonObject envelope, bool processObservation, IObservationChannel? channel) =>
        Admit(envelope, processObservation, channel is null ? null : channel.Record, channel);

    /// <summary>
    /// The admission decision. <paramref name="processSink"/> records the process
    /// default's records; <paramref name="channel"/> takes an explicitly sampled
    /// delivery's records and frames. A record sink answers false when the full
    /// queue refused it.
    /// </summary>
    public static DeliveryObservation Admit(
        JsonObject envelope, bool processObservation, Func<JsonObject, bool>? processSink, IObservationChannel? channel)
    {
        var decision = Decision(envelope, processObservation);
        var sampled = decision["sampled"]!.GetValue<bool>();
        var framed = decision["framed"]!.GetValue<bool>();
        var sink = !sampled ? null : framed ? (channel is null ? null : channel.Record) : processSink;
        return new DeliveryObservation(sampled, framed, decision["ref"]?.GetValue<string>(), sink, channel);
    }

    /// <summary>
    /// The admission decision as its declared members: whether the delivery is
    /// sampled, whether its own member frames it, and the stream reference its
    /// frames carry (null when it is not framed). A member that is not well
    /// formed is no declaration: the process default decides.
    /// </summary>
    public static JsonObject Decision(JsonObject envelope, bool processObservation)
    {
        var declared = envelope.TryGetPropertyValue(Member, out var member) && IsWellFormed(member);
        var sample = declared && member!["sample"]!.GetValue<bool>();
        var framed = declared && sample;
        return new JsonObject
        {
            ["sampled"] = declared ? sample : processObservation,
            ["framed"] = framed,
            ["ref"] = framed ? member!["ref"]?.GetValue<string>() : null
        };
    }

    /// <summary>Queues the opening frame of an explicitly sampled delivery.</summary>
    public void Open()
    {
        if (!Framed || opened) return;
        opened = true;
        Write(Frame(OpenedFrame));
    }

    /// <summary>
    /// Queues the closing frame with the records queued since the opening one and
    /// the records the full queue refused. A delivery abandoned by a fatal exit
    /// is never closed.
    /// </summary>
    public void Close()
    {
        if (!opened || closed) return;
        closed = true;
        var frame = Frame(ClosedFrame);
        frame["records"] = Volatile.Read(ref records);
        frame["dropped"] = Volatile.Read(ref dropped);
        Write(frame);
    }

    private JsonObject Frame(string observationType)
    {
        var frame = new JsonObject { ["observationType"] = observationType };
        if (Reference is not null) frame["ref"] = Reference;
        frame["observedAt"] = KernelObservation.Timestamp();
        return frame;
    }

    private void Write(JsonObject frame)
    {
        try { channel?.Frame(frame); }
        catch { /* Observation is not execution authority. */ }
    }
}
