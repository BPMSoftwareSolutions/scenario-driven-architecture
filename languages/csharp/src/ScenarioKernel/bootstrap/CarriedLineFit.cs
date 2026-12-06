using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Resident delivery R7 (kernel/semantic-authority/execution/resident-delivery.semantic-authority.json): no line a
/// resident kernel writes is longer than another kernel can carry it in, half the resident line. An answer over it is
/// written without its execution record and an observation record over it as its identifying members, each with
/// truncated: true and the bytes it would have written. An answer without an execution record is written whole.
/// </summary>
public static class CarriedLineFit
{
    /// <summary>Half the resident line, so a host can carry the line inside another kernel's envelope line.</summary>
    public const int CarriedLineBytes = ResidentDelivery.MaximumEnvelopeLineBytes / 2;

    private static readonly JsonSerializerOptions Compact = new() { WriteIndented = false };
    private static readonly string[] OutcomeRecord = ["executions", "observations", "display", "overlay", "story"];
    private static readonly string[] ResultRecord = ["cellTestimony", "edgeTestimony"];
    private static readonly string[] ObservationMembers =
        ["observationType", "testimonyType", "graphId", "rootExecutionId", "cellId", "phase", "status"];

    /// <summary>The UTF-8 bytes of the value's compact JSON.</summary>
    public static int Size(JsonNode value) => Encoding.UTF8.GetByteCount(value.ToJsonString(Compact));

    /// <summary>Whether compact JSON already written is over the carried line; a short text is not counted.</summary>
    public static bool Over(string json, int bound = CarriedLineBytes) =>
        json.Length > bound / 3 && Encoding.UTF8.GetByteCount(json) > bound;

    /// <summary>The answer as R7 writes it under the bound: itself, or without its execution record.</summary>
    public static JsonObject Answer(JsonObject answer, int bound = CarriedLineBytes)
    {
        var size = Size(answer);
        if (size <= bound) return answer;
        var shortened = answer.DeepClone().AsObject();
        var removed = false;
        if (shortened["outcome"] is JsonObject outcome)
        {
            foreach (var member in OutcomeRecord) removed |= outcome.Remove(member);
            if (outcome["result"] is JsonObject result)
                foreach (var member in ResultRecord) removed |= result.Remove(member);
        }
        if (!removed) return answer;
        shortened["truncated"] = true;
        shortened["byteLength"] = size;
        return shortened;
    }

    /// <summary>The observation record as R7 writes it under the bound: itself, or its identifying members.</summary>
    public static JsonObject Observation(JsonObject record, int bound = CarriedLineBytes)
    {
        var size = Size(record);
        if (size <= bound) return record;
        var shortened = new JsonObject();
        foreach (var member in ObservationMembers)
            if (record[member] is { } value) shortened[member] = value.DeepClone();
        shortened["truncated"] = true;
        shortened["byteLength"] = size;
        return shortened;
    }
}
