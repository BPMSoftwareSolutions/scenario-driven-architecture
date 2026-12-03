using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The producer side of the declared execution-fact envelope
/// (kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json).
/// The one shared kind mapping
/// (conformance/corpus/runtime-facts/execution-fact-kinds.v1.json) is the
/// specification, consumed at emission with no second copy kept here: this seam
/// stamps the members the C# runtime genuinely holds as facts — the declared
/// kind of the record it emits, and occurredAt (the record's own observed-at
/// instant where it already stamps one for the same occurrence, otherwise the
/// emission instant). runId, recordedAt and eventId are the admitting host's
/// stamps and are never minted here; admissionRef and authorityRevision are
/// absent because this runtime holds neither. A record type the shared mapping
/// does not name is a mapping gap: it is emitted without a guessed kind.
/// </summary>
public static class ExecutionFactEnvelope
{
    public const string KindsConformanceType = "kernel-execution-fact-kinds-conformance.v1";
    public const string KindsReference = "conformance/corpus/runtime-facts/execution-fact-kinds.v1.json";

    private static readonly Lazy<IReadOnlyDictionary<string, string>> DeclaredKinds = new(ReadDeclaredKinds);

    /// <summary>The declared record-type to execution-fact kind mapping, read
    /// once from the nearest kernel root that holds the shared mapping. A
    /// mapping that cannot be read, or is not the declared conformance
    /// document, resolves to no kinds: the fact keeps its gap and no kind is
    /// guessed.</summary>
    public static IReadOnlyDictionary<string, string> Kinds() => DeclaredKinds.Value;

    /// <summary>The declared mapping of one parsed conformance document.</summary>
    public static IReadOnlyDictionary<string, string> KindsFrom(JsonNode? document)
    {
        var mapping = new Dictionary<string, string>(StringComparer.Ordinal);
        if (document is not JsonObject declared || StringMember(declared, "conformanceType") != KindsConformanceType)
            return mapping;
        foreach (var item in declared["recordTypes"] as JsonArray ?? [])
        {
            if (item is JsonObject record
                && StringMember(record, "recordType") is { } recordType
                && StringMember(record, "kind") is { } kind)
                mapping[recordType] = kind;
        }
        return mapping;
    }

    /// <summary>The shared mapping's kind for one declared record type, or null
    /// when the mapping does not name the type.</summary>
    public static string? KindOf(string? recordType) =>
        recordType is not null && Kinds().TryGetValue(recordType, out var kind) ? kind : null;

    /// <summary>Stamps the producer-held envelope members on a copy of one
    /// emitted fact: the declared kind for its record type where the shared
    /// mapping declares one, and occurredAt - the fact's own observedAt instant
    /// where it already stamps one for the same occurrence, otherwise the
    /// emission instant. The fact's own observationType/testimonyType is never
    /// replaced, an unmapped record type keeps no kind (a mapping finding), and
    /// the fact given is left unchanged.</summary>
    public static JsonObject Stamp(JsonObject fact, Func<DateTimeOffset>? wallClock = null)
    {
        var stamped = (JsonObject)fact.DeepClone();
        if (KindOf(RecordType(stamped)) is { } kind) stamped["kind"] = kind;
        if (stamped["occurredAt"] is null)
            stamped["occurredAt"] = StringMember(stamped, "observedAt") is { Length: > 0 } instant
                ? instant
                : KernelObservation.Timestamp(wallClock);
        return stamped;
    }

    /// <summary>The nested child's admission (nested-capability-invocation.v1,
    /// the shared mapping's admission kind), stamped: the child invocation
    /// identity minted from the invoking parent cell's execution identity
    /// (nested:&lt;cellExecutionId&gt;) with the parent linkage beside it - the
    /// parent's root, the invoking cell and its execution - and the child's
    /// declared namespace and scenario where it names them, at the instant it was
    /// observed. No invoking cell execution, no admission: a direct event-port
    /// entry has no parent cell to link back to. The request-named provider of
    /// every kernel emits this record.</summary>
    public static JsonObject? NestedCapabilityAdmission(
        string? capabilityId, string? namespaceId, string? scenarioId, JsonObject? invokingCell,
        Func<DateTimeOffset>? wallClock = null)
    {
        if (StringMember(invokingCell ?? new JsonObject(), "cellExecutionId") is not { Length: > 0 } cellExecutionId) return null;
        var admission = new JsonObject
        {
            ["observationType"] = "nested-capability-invocation.v1",
            ["capabilityId"] = capabilityId,
            ["rootExecutionId"] = "nested:" + cellExecutionId,
            ["parentRootExecutionId"] = invokingCell!["rootExecutionId"]?.DeepClone(),
            ["invokingCellId"] = invokingCell["cellId"]?.DeepClone(),
            ["invokingCellExecutionId"] = cellExecutionId,
            ["observedAt"] = KernelObservation.Timestamp(wallClock)
        };
        if (namespaceId is not null) admission["namespaceId"] = namespaceId;
        if (scenarioId is not null) admission["scenarioId"] = scenarioId;
        return Stamp(admission, wallClock);
    }

    /// <summary>The invocation's declared outcome resolved and captured: the
    /// return fact the producer emits at the boot's outcome resolution (the
    /// runtime-facts request R8; the envelope's outcome-honesty rule). The
    /// instance's own root rides flat - the carried root of a request-named
    /// nested child or the captured canonical graph's run default - and an
    /// execution whose root the runtime does not hold (absent, empty or not a
    /// string) emits nothing rather than a synthesized root. The outcome
    /// contract identity is the resolved outcome's own declared contract where
    /// it holds one (the graph scheduler's record carries its terminal outcome
    /// as the `outcome` member; any other carrier result is itself the declared
    /// outcome, the ScenarioOutput law); the carrier disposition and outcome
    /// variant ride where the carrier holds them. A member genuinely not held
    /// stays absent, never synthesized. Process completion, exit zero, an idle
    /// stream and disconnection never produce this fact: it exists only where
    /// the invocation's declared result was captured, and its absence means no
    /// captured outcome and establishes nothing.</summary>
    public static JsonObject? OutcomeReturnedFact(JsonNode? result, JsonNode? rootExecutionId)
    {
        if (rootExecutionId is not JsonValue rootValue
            || !rootValue.TryGetValue<string>(out var root) || root.Length == 0) return null;
        var fact = new JsonObject
        {
            ["observationType"] = "execution-outcome-returned.v1",
            ["rootExecutionId"] = root
        };
        if (result is JsonObject record)
        {
            var resolved = record.ContainsKey("cellTestimony") || record.ContainsKey("edgeTestimony")
                ? record["outcome"]
                : record;
            if (resolved is JsonObject outcome
                && StringMember(outcome, "contractId") is { Length: > 0 } contractId)
                fact["outcomeContractId"] = contractId;
            if (StringMember(record, "disposition") is { Length: > 0 } disposition)
                fact["disposition"] = disposition;
            if (StringMember(record, "outcomeVariant") is { Length: > 0 } outcomeVariant)
                fact["outcomeVariant"] = outcomeVariant;
        }
        return fact;
    }

    private static string? RecordType(JsonObject fact) =>
        StringMember(fact, "observationType") ?? StringMember(fact, "testimonyType");

    private static string? StringMember(JsonObject fact, string member) =>
        fact[member] is JsonValue value && value.TryGetValue<string>(out var text) ? text : null;

    // The kernel root that holds the shared mapping: the nearest ancestor of
    // this kernel's base directory that carries the declared mapping document.
    private static IReadOnlyDictionary<string, string> ReadDeclaredKinds()
    {
        try
        {
            for (var current = new DirectoryInfo(AppContext.BaseDirectory); current is not null; current = current.Parent)
            {
                var candidate = Path.Combine(current.FullName, KindsReference.Replace('/', Path.DirectorySeparatorChar));
                if (File.Exists(candidate)) return KindsFrom(JsonNode.Parse(File.ReadAllText(candidate)));
            }
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or System.Text.Json.JsonException)
        {
            // A mapping that cannot be read resolves to no kinds: no kind is guessed.
        }
        return new Dictionary<string, string>(StringComparer.Ordinal);
    }
}
