using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel's declared observation channel seam. The observation channel
/// carries declared telemetry only: the allowlist is declared authority
/// (read-observation-telemetry-authority) and this seam applies the declared
/// selection to each observation. The testimony filter admits the declared
/// altitudes; no field name of the execution testimony lives here. The
/// declared authority also names the bounded shape fields (input/outcome and
/// provider exchange request/response), their payload byte bound and the
/// per-event and per-invocation observation budgets this seam enforces.
/// </summary>
public static class KernelObservation
{
    private static readonly JsonSerializerOptions Compact = new()
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        WriteIndented = false
    };

    /// <summary>The emission instant: the host's clock reading where the host
    /// supplied a clock, otherwise the process's own wall clock (KV-006 debt).</summary>
    public static string Timestamp(Func<DateTimeOffset>? wallClock = null) =>
        (wallClock?.Invoke() ?? DateTimeOffset.UtcNow).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    private static bool ScalarMember(JsonNode? value)
    {
        if (value is null) return true;
        if (value is not JsonValue scalar) return false;
        if (scalar.TryGetValue<string>(out _)) return true;
        if (scalar.TryGetValue<bool>(out _)) return false;
        return scalar.TryGetValue<double>(out _)
            || scalar.TryGetValue<long>(out _)
            || scalar.TryGetValue<int>(out _)
            || scalar.TryGetValue<decimal>(out _);
    }

    private static bool NestedScalarMember(JsonNode? value) =>
        ScalarMember(value) || value is JsonValue flag && flag.TryGetValue<bool>(out _);

    private static JsonObject? PickDeclared(JsonNode? value, IReadOnlyList<string> fields)
    {
        if (value is not JsonObject source) return null;
        var picked = new JsonObject();
        foreach (var key in fields)
        {
            if (source.TryGetPropertyValue(key, out var member) && NestedScalarMember(member))
                picked[key] = member?.DeepClone();
        }
        return picked.Count > 0 ? picked : null;
    }

    // A declared shape is a closed object: only the declared members are copied
    // and the declared denied members are stripped recursively before any bound
    // digest is computed. A payload over the declared bound is replaced by the
    // canonical digest and byte length of the redacted payload. No undeclared
    // member and no denied member of an observation can travel the channel
    // through a shape.
    private static JsonObject? PickShape(
        JsonNode? value,
        IReadOnlyList<string> members,
        IReadOnlySet<string> deniedMembers,
        int payloadByteBound)
    {
        if (value is not JsonObject source) return null;
        var picked = new JsonObject();
        foreach (var key in members)
            if (source.TryGetPropertyValue(key, out var member))
                picked[key] = member?.DeepClone();
        if (picked.Count == 0) return null;
        RemoveDenied(picked, deniedMembers);
        if (picked.TryGetPropertyValue("payload", out var payload) && payload is not null
            && members.Contains("payloadRef", StringComparer.Ordinal))
        {
            var encoded = payload.ToJsonString(Compact);
            var byteLength = Encoding.UTF8.GetByteCount(encoded);
            if (byteLength > payloadByteBound)
            {
                picked.Remove("payload");
                picked["payloadRef"] = new JsonObject
                {
                    ["digest"] = Digest(payload),
                    ["byteLength"] = byteLength
                };
            }
        }
        return picked;
    }

    private static void RemoveDenied(JsonNode? node, IReadOnlySet<string> deniedMembers)
    {
        if (deniedMembers.Count == 0) return;
        if (node is JsonObject source)
        {
            foreach (var key in source.Select(item => item.Key).ToList())
            {
                if (deniedMembers.Contains(key)) { source.Remove(key); continue; }
                RemoveDenied(source[key], deniedMembers);
            }
        }
        else if (node is JsonArray array)
        {
            foreach (var item in array) RemoveDenied(item, deniedMembers);
        }
    }

    private static int Size(JsonObject value) => Encoding.UTF8.GetByteCount(value.ToJsonString(Compact));

    private static string ClipToByteBound(string text, int byteBound)
    {
        if (Encoding.UTF8.GetByteCount(text) <= byteBound) return text;
        var builder = new StringBuilder();
        var bytes = 0;
        foreach (var rune in text.EnumerateRunes())
        {
            if (bytes + rune.Utf8SequenceLength > Math.Max(0, byteBound - 3)) break;
            builder.Append(rune);
            bytes += rune.Utf8SequenceLength;
        }
        return builder.Append('\u2026').ToString();
    }

    public static Func<JsonObject, JsonObject> CreateObservationFilter(JsonNode? authority)
    {
        var observationFields = (authority?["observationFields"] as JsonArray)?
            .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToList();
        var entryFields = (authority?["entryFields"] as JsonArray)?
            .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToList();
        var displayMembers = (authority?["objectFields"]?["display"] as JsonArray)?
            .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToList();
        var providerFields = (authority?["objectFields"]?["providerEvidence"] as JsonArray)?
            .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToList();
        var shapeFields = (authority?["objectFields"]?["shapes"] as JsonObject)?
            .Select(pair => new KeyValuePair<string, IReadOnlyList<string>>(
                pair.Key,
                (pair.Value as JsonArray)?.Select(item => item?.GetValue<string>())
                    .Where(item => item is not null).Select(item => item!).ToList()
                    ?? (IReadOnlyList<string>)new List<string>()))
            .ToList();
        // The declared numeric value projection: objectFields.valueDictionaries
        // maps each declared dictionary name to an exact, case-sensitive string
        // value -> declared integer ID map, and objectFields.valueProjections
        // names the {field, idField} pairs the authority applies after the
        // scalar pick. The kernel reads the declaration, never allocates or
        // renumbers an ID, and no projection means no projection behaviour.
        var valueDictionaries = authority?["objectFields"]?["valueDictionaries"] as JsonObject;
        var valueProjections = (authority?["objectFields"]?["valueProjections"] as JsonArray)?
            .Select(item => (
                Field: item?["field"]?.GetValue<string>(),
                IdField: item?["idField"]?.GetValue<string>()))
            .Where(item => item.Field is not null && item.IdField is not null)
            .Select(item => (Field: item.Field!, IdField: item.IdField!))
            .ToList()
            ?? new List<(string Field, string IdField)>();
        var signalDictionaries = authority?["objectFields"]?["signalDictionaries"] as JsonObject;
        var signalProjections = (authority?["objectFields"]?["signalProjections"] as JsonArray)?
            .Select(item => (
                Signal: item?["signal"]?.GetValue<string>(),
                Field: item?["field"]?.GetValue<string>(),
                IdField: item?["idField"]?.GetValue<string>()))
            .Where(item => item.Signal is not null && item.Field is not null && item.IdField is not null)
            .Select(item => (Signal: item.Signal!, Field: item.Field!, IdField: item.IdField!))
            .ToList()
            ?? new List<(string Signal, string Field, string IdField)>();
        if (observationFields is null || entryFields is null || displayMembers is null || displayMembers.Count == 0
            || providerFields is null)
            throw new InvalidOperationException("OBSERVATION_TELEMETRY_AUTHORITY_NOT_RESOLVED");
        // A declared projection whose field has no declared dictionary (including
        // a wholly absent valueDictionaries) is a declared inconsistency: it
        // fails authority resolution before any observation is filtered. A
        // declared but empty dictionary is not missing.
        if (valueProjections.Any(projection => valueDictionaries?[projection.Field] is not JsonObject))
            throw new InvalidOperationException("OBSERVATION_TELEMETRY_VALUE_PROJECTION_DICTIONARY_NOT_RESOLVED");
        if (signalProjections.Any(projection => signalDictionaries?[projection.Signal] is not JsonObject))
            throw new InvalidOperationException("OBSERVATION_TELEMETRY_SIGNAL_PROJECTION_DICTIONARY_NOT_RESOLVED");
        var deniedMembers = new HashSet<string>(
            (authority?["objectFields"]?["deniedMembers"] as JsonArray)?
                .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!)
                ?? Enumerable.Empty<string>(),
            StringComparer.Ordinal);
        var payloadByteBound = (authority?["objectFields"]?["payloadByteBound"]?.GetValue<int>()) ?? 4096;
        var eventByteBudget = (authority?["objectFields"]?["eventByteBudget"]?.GetValue<int>()) ?? 64 * 1024;
        var invocationByteBudget = (authority?["objectFields"]?["invocationByteBudget"]?.GetValue<int>()) ?? 512 * 1024;
        var displayName = displayMembers[0];
        long invocationBytes = 0;
        var shapesSuppressed = false;
        return observation =>
        {
            // The captured public graph projection is its own declared record: a
            // closed projection of ids, altitudes, kinds, addresses and ports
            // (built by the kernel at plan capture). Its cells/edges arrays must
            // survive the scalar testimony allowlist, and it carries no evidence
            // member, so it passes through unmodified.
            if (observation["observationType"]?.GetValue<string>() == SemanticExecutionGraphScheduler.CapturedObservationType)
                return (JsonObject)observation.DeepClone();
            var safe = new JsonObject();
            foreach (var key in observationFields)
            {
                if (!observation.TryGetPropertyValue(key, out var member) || !ScalarMember(member)) continue;
                // A failure message is declared scalar testimony, but it is a
                // free-form string: the declared payload bound clips it so an
                // embedding exception cannot carry unbounded material.
                if (key == "failureMessage" && member is JsonValue messageValue
                    && messageValue.TryGetValue<string>(out var message))
                    safe[key] = JsonValue.Create(ClipToByteBound(message, payloadByteBound));
                else
                    safe[key] = member?.DeepClone();
            }
            // Apply the declared projections in declared order. The projection
            // owns its idField: a declared field value the declared dictionary
            // maps emits the declared numeric ID; an unknown, absent or
            // non-string value emits nothing and clears any picked idField, so
            // an unverified producer-supplied ID cannot ride the channel. The
            // projected member is part of the assembled safe object before any
            // size is computed.
            foreach (var (field, idField) in valueProjections)
            {
                JsonNode? declaredId = null;
                if (observation.TryGetPropertyValue(field, out var member)
                    && member is JsonValue projectedValue
                    && projectedValue.TryGetValue<string>(out var value)
                    && valueDictionaries?[field] is JsonObject dictionary
                    && dictionary.TryGetPropertyValue(value, out declaredId)
                    && declaredId is not null)
                    safe[idField] = declaredId.DeepClone();
                else
                    safe.Remove(idField);
            }
            foreach (var (signal, field, idField) in signalProjections)
            {
                JsonNode? declaredId = null;
                if (observation.TryGetPropertyValue(field, out var member)
                    && member is JsonValue numeric
                    && numeric.GetValueKind() == JsonValueKind.Number
                    && signalDictionaries?[signal] is JsonObject entry)
                    declaredId = entry["id"];
                if (declaredId is not null)
                    safe[idField] = declaredId.DeepClone();
                else
                    safe.Remove(idField);
            }
            var display = PickDeclared(observation["display"]?[displayName], entryFields);
            if (display is not null) safe["display"] = new JsonObject { [displayName] = display };
            var providerEvidence = PickDeclared(observation["providerEvidence"], providerFields);
            if (providerEvidence is not null) safe["providerEvidence"] = providerEvidence;
            if (shapeFields is not null && shapeFields.Count > 0 && !shapesSuppressed)
            {
                foreach (var (name, members) in shapeFields)
                {
                    var shape = PickShape(observation[name], members, deniedMembers, payloadByteBound);
                    if (shape is not null) safe[name] = shape;
                }
            }
            // Per-event budget: shapes are the first material dropped, then the
            // provider evidence object; the declared scalar fields always fit.
            var size = Size(safe);
            if (size > eventByteBudget && shapeFields is not null)
            {
                foreach (var (name, _) in shapeFields) safe.Remove(name);
                size = Size(safe);
            }
            if (size > eventByteBudget)
            {
                safe.Remove("providerEvidence");
                size = Size(safe);
            }
            invocationBytes += size;
            if (invocationBytes > invocationByteBudget) shapesSuppressed = true;
            return safe;
        };
    }

    public static Action<JsonObject> CreateTestimonySink(
        IEnumerable<string> selectedAltitudes,
        IDictionary<string, string?> planAltitudeByCellId,
        Func<bool> coversAllAltitudes,
        Action<JsonObject> observe,
        Func<DateTimeOffset>? wallClock = null)
    {
        var selected = selectedAltitudes as IReadOnlySet<string> ?? selectedAltitudes.ToHashSet(StringComparer.Ordinal);
        return testimony =>
        {
            try
            {
                var testimonyType = testimony["testimonyType"]?.GetValue<string>();
                // Failure testimony is admitted at every selected altitude: a
                // lane-only consumer must be able to explain a failure even
                // when no cell of the selected altitude ran.
                if (testimony["observationType"]?.GetValue<string>() != GraphObservationFailures.ObservationType)
                {
                    if (testimonyType == "cell-execution-testimony.v1")
                    {
                        if (!selected.Contains(testimony["cellAltitude"]?.GetValue<string>() ?? string.Empty)) return;
                    }
                    else if (testimonyType == "edge-execution-testimony.v1")
                    {
                        var destination = testimony["destinationCellId"]?.GetValue<string>() ?? string.Empty;
                        planAltitudeByCellId.TryGetValue(destination, out var altitude);
                        if (!coversAllAltitudes() && !selected.Contains(altitude ?? string.Empty)) return;
                    }
                    else return;
                }
                var observed = (JsonObject)testimony.DeepClone();
                observed["observedAt"] = Timestamp(wallClock);
                observe(ExecutionFactEnvelope.Stamp(observed, wallClock));
            }
            catch
            {
                // Testimony is not execution authority.
            }
        };
    }

    private static string Digest(JsonNode value)
    {
        var canonical = Canonical(value).ToJsonString(Compact);
        return $"sha256:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical))).ToLowerInvariant()}";
    }

    private static JsonNode Canonical(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(item => item is null ? null : Canonical(item)).ToArray());
        if (value is not JsonObject source) return value?.DeepClone() ?? JsonValue.Create((string?)null)!;
        var result = new JsonObject();
        foreach (var item in source.OrderBy(item => item.Key, StringComparer.Ordinal))
            result[item.Key] = item.Value is null ? null : Canonical(item.Value);
        return result;
    }
}
