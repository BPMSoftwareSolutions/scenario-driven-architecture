using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

public static class ExecutionPatternJson
{
    public static ExecutionPattern Read(JsonNode? value)
    {
        if (value is not JsonObject source)
            throw new InvalidOperationException("EXECUTION_PATTERN_JSON_INVALID.");
        return new ExecutionPattern(
            Text(source["patternId"]) ?? string.Empty,
            Text(source["patternType"]) ?? string.Empty,
            Strings(source["participantCellIds"]),
            Text(source["inputContractId"]) ?? string.Empty,
            Text(source["outputContractId"]) ?? string.Empty,
            Decisions(source["decisions"]),
            Strings(source["invariants"]),
            Strings(source["dataRefs"]),
            Selection(source["selection"]),
            Join(source["join"]),
            Recurrence(source["recurrence"]),
            Decomposition(source["decomposition"]),
            ForEach(source["forEach"]));
    }

    private static ExecutionPatternDecision[]? Decisions(JsonNode? value) =>
        value is JsonArray array
            ? array
                .Select(item => item as JsonObject)
                .Where(item => item is not null)
                .Select(item => new ExecutionPatternDecision(
                    Text(item!["field"]) ?? string.Empty,
                    item["values"] is JsonArray values
                        ? values.Select(value => value?.DeepClone()).ToArray()
                        : null,
                    item["default"]?.DeepClone()))
                .ToArray()
            : null;

    private static ExecutionPatternSelection? Selection(JsonNode? value) =>
        value is JsonObject source
            ? new ExecutionPatternSelection(Text(source["defaultDecisionId"]))
            : null;

    private static ExecutionPatternJoin? Join(JsonNode? value) =>
        value is JsonObject source
            ? new ExecutionPatternJoin(
                Text(source["policy"]) ?? string.Empty,
                Strings(source["requiredSlotIds"]),
                Text(source["joinCellId"]) ?? string.Empty)
            : null;

    private static ExecutionPatternRecurrence? Recurrence(JsonNode? value) =>
        value is JsonObject source
            ? new ExecutionPatternRecurrence(
                Strings(source["continuationVariants"]),
                Text(source["stopVariant"]) ?? string.Empty,
                Integer(source["maximumIterations"]),
                Text(source["cancellationPolicy"]) ?? string.Empty)
            : null;

    private static ExecutionPatternDecomposition? Decomposition(JsonNode? value) =>
        value is JsonObject source
            ? new ExecutionPatternDecomposition(
                Strings(source["entryCellIds"]),
                Strings(source["exitCellIds"]),
                Text(source["returnBindingAuthorityId"]) ?? string.Empty)
            : null;

    private static ExecutionPatternForEach? ForEach(JsonNode? value) =>
        value is JsonObject source
            ? new ExecutionPatternForEach(
                Text(source["collectionValuePath"]) ?? string.Empty,
                Text(source["elementContractId"]) ?? string.Empty,
                Integer(source["maximumIterations"]),
                Text(source["bodyCellId"]) ?? string.Empty)
            : null;

    private static IReadOnlyList<string> Strings(JsonNode? value) =>
        value is JsonArray array
            ? array
                .Select(item => Text(item))
                .Where(item => item is not null)
                .Select(item => item!)
                .ToArray()
            : [];

    private static string? Text(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;

    private static int Integer(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<int>(out var number) ? number : 0;
}
