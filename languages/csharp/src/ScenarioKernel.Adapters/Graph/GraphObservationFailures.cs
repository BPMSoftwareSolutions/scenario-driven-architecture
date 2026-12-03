using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The failure testimony a kernel failure publishes on the observation channel:
/// the failure code, the failure message and the cell/edge identity the failure
/// belongs to. The declared observation authority admits exactly these fields;
/// this class names no execution authority. The message is clipped rather than
/// dropped so a failure stays attributable without an unbounded string.
/// </summary>
public static class GraphObservationFailures
{
    public const string ObservationType = "execution-failure-testimony.v1";

    public const int FailureMessageCharacterBound = 512;

    private static readonly string[] IdentityFields =
    [
        "cellId", "cellAltitude", "cellExecutionId", "rootExecutionId", "edgeId",
        "sourceCellId", "destinationCellId", "semanticAddress", "disposition", "outcomeVariant"
    ];

    private static readonly Regex CodePattern =
        new(@"\b[A-Z][A-Z0-9_]{2,}\b", RegexOptions.Compiled);

    public static string CodeFrom(string? message)
    {
        if (string.IsNullOrWhiteSpace(message)) return "SIDEFX_FAILURE";
        var match = CodePattern.Match(message);
        return match.Success ? match.Value : "SIDEFX_FAILURE";
    }

    public static string BoundedMessage(string? message) =>
        string.IsNullOrEmpty(message)
            ? string.Empty
            : message.Length > FailureMessageCharacterBound
                ? string.Concat(message.AsSpan(0, FailureMessageCharacterBound - 1), "\u2026")
                : message;

    public static JsonObject Record(string phase, string failureCode, string? failureMessage, JsonObject? scope = null,
        Func<DateTimeOffset>? wallClock = null)
    {
        var record = new JsonObject
        {
            ["observationType"] = ObservationType,
            ["phase"] = phase,
            ["failureCode"] = failureCode,
            ["failureMessage"] = BoundedMessage(failureMessage),
            ["disposition"] = "failed",
            ["observedAt"] = (wallClock?.Invoke() ?? DateTimeOffset.UtcNow).ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'")
        };
        if (scope is not null)
            foreach (var field in IdentityFields)
                if (scope[field] is not null && !record.ContainsKey(field))
                    record[field] = scope[field]!.DeepClone();
        return record;
    }
}
