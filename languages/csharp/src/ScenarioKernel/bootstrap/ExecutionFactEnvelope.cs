using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The producer side of the declared execution-fact envelope
/// (kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json).
/// The one shared kind mapping
/// (conformance/corpus/runtime-facts/execution-fact-kinds.v1.json) is the
/// specification: this seam stamps the members the C# runtime genuinely holds
/// as facts — the declared kind of the record it emits, and occurredAt (the
/// record's own observed-at instant where it already stamps one for the same
/// occurrence, otherwise the emission instant). runId, recordedAt and eventId
/// are the admitting host's stamps and are never minted here; admissionRef and
/// authorityRevision are absent because this runtime holds neither. A record
/// type the shared mapping does not name is a mapping gap: it is emitted
/// untouched rather than with a guessed kind.
/// </summary>
public static class ExecutionFactEnvelope
{
    // The shared mapping's record types for this runtime's emitted facts; the
    // corpus is the specification and the conformance suite pins these rows to
    // it. A record type absent here is a mapping gap and is never guessed.
    private static readonly Dictionary<string, string> KindByRecordType = new(StringComparer.Ordinal)
    {
        ["nested-capability-invocation.v1"] = "admission",
        ["execution-ingress-capture.v1"] = "admission",
        ["execution-graph-captured.v1"] = "activity",
        ["cell-execution-testimony.v1"] = "testimony",
        ["edge-execution-testimony.v1"] = "testimony",
        ["execution-failure-testimony.v1"] = "failure",
        ["execution-correlation-capture.v1"] = "correlation"
    };

    /// <summary>The shared mapping's kind for one declared record type, or null
    /// when the mapping does not name the type.</summary>
    public static string? KindOf(string? recordType) =>
        recordType is not null && KindByRecordType.TryGetValue(recordType, out var kind) ? kind : null;

    /// <summary>Stamps the producer-held envelope members on one emitted fact:
    /// the declared kind for its record type where the shared mapping declares
    /// one, and occurredAt - the fact's own observedAt instant where it already
    /// stamps one for the same occurrence, otherwise the emission instant.
    /// The fact's own observationType/testimonyType is never replaced, and an
    /// unmapped record type is returned untouched as a mapping finding.</summary>
    public static JsonObject Stamp(JsonObject fact)
    {
        if (KindOf(RecordType(fact)) is not { } kind) return fact;
        fact["kind"] = kind;
        if (fact["occurredAt"] is null)
            fact["occurredAt"] = fact["observedAt"] is JsonValue observed && observed.TryGetValue<string>(out var instant)
                ? instant
                : KernelObservation.Timestamp();
        return fact;
    }

    private static string? RecordType(JsonObject fact) =>
        StringMember(fact, "observationType") ?? StringMember(fact, "testimonyType");

    private static string? StringMember(JsonObject fact, string member) =>
        fact[member] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;
}
