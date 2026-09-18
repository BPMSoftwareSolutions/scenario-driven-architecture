using System.Globalization;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel's declared observation channel seam. The observation channel
/// carries declared telemetry only: the allowlist is declared authority
/// (read-observation-telemetry-authority) and this seam applies the declared
/// selection to each observation. The testimony filter admits the declared
/// altitudes; no field name of the execution testimony lives here.
/// </summary>
public static class KernelObservation
{
    public static string Timestamp() =>
        DateTimeOffset.UtcNow.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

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
        if (observationFields is null || entryFields is null || displayMembers is null || displayMembers.Count == 0
            || providerFields is null)
            throw new InvalidOperationException("OBSERVATION_TELEMETRY_AUTHORITY_NOT_RESOLVED");
        var displayName = displayMembers[0];
        return observation =>
        {
            var safe = new JsonObject();
            foreach (var key in observationFields)
            {
                if (observation.TryGetPropertyValue(key, out var member) && ScalarMember(member))
                    safe[key] = member?.DeepClone();
            }
            var display = PickDeclared(observation["display"]?[displayName], entryFields);
            if (display is not null) safe["display"] = new JsonObject { [displayName] = display };
            var providerEvidence = PickDeclared(observation["providerEvidence"], providerFields);
            if (providerEvidence is not null) safe["providerEvidence"] = providerEvidence;
            return safe;
        };
    }

    public static Action<JsonObject> CreateTestimonySink(
        IReadOnlySet<string> selectedAltitudes,
        IDictionary<string, string?> planAltitudeByCellId,
        Func<bool> coversAllAltitudes,
        Action<JsonObject> observe) =>
        testimony =>
        {
            try
            {
                var testimonyType = testimony["testimonyType"]?.GetValue<string>();
                if (testimonyType == "cell-execution-testimony.v1")
                {
                    if (!selectedAltitudes.Contains(testimony["cellAltitude"]?.GetValue<string>() ?? string.Empty)) return;
                }
                else if (testimonyType == "edge-execution-testimony.v1")
                {
                    var destination = testimony["destinationCellId"]?.GetValue<string>() ?? string.Empty;
                    planAltitudeByCellId.TryGetValue(destination, out var altitude);
                    if (!coversAllAltitudes() && !selectedAltitudes.Contains(altitude ?? string.Empty)) return;
                }
                else return;
                var observed = (JsonObject)testimony.DeepClone();
                observed["observedAt"] = Timestamp();
                observe(observed);
            }
            catch
            {
                // Testimony is not execution authority.
            }
        };
}
