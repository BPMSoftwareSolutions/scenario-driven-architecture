using System.Globalization;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

public sealed record ExecutionPatternDecision(
    string Field,
    IReadOnlyList<JsonNode?>? Values = null,
    JsonNode? Default = null);

public sealed record ExecutionPatternSelection(string? DefaultDecisionId = null);

public sealed record ExecutionPatternJoin(
    string Policy,
    IReadOnlyList<string> RequiredSlotIds,
    string JoinCellId);

public sealed record ExecutionPatternRecurrence(
    IReadOnlyList<string> ContinuationVariants,
    string StopVariant,
    int MaximumIterations,
    string CancellationPolicy);

public sealed record ExecutionPatternDecomposition(
    IReadOnlyList<string> EntryCellIds,
    IReadOnlyList<string> ExitCellIds,
    string ReturnBindingAuthorityId);

public sealed record ExecutionPatternForEach(
    string CollectionValuePath,
    string ElementContractId,
    int MaximumIterations,
    string BodyCellId);

public sealed record ExecutionPattern(
    string PatternId,
    string PatternType,
    IReadOnlyList<string> ParticipantCellIds,
    string InputContractId = "",
    string OutputContractId = "",
    IReadOnlyList<ExecutionPatternDecision>? Decisions = null,
    IReadOnlyList<string>? Invariants = null,
    IReadOnlyList<string>? DataRefs = null,
    ExecutionPatternSelection? Selection = null,
    ExecutionPatternJoin? Join = null,
    ExecutionPatternRecurrence? Recurrence = null,
    ExecutionPatternDecomposition? Decomposition = null,
    ExecutionPatternForEach? ForEach = null);

public sealed record PatternOutcome(
    JsonNode? Value,
    string? Variant = null,
    string Disposition = "completed",
    IReadOnlyList<string>? Routes = null);

public delegate ValueTask<PatternOutcome> PatternStep(
    string cellId,
    JsonNode? input,
    string? iterationId = null);

public delegate ValueTask<IReadOnlyList<PatternOutcome>> PatternStepMany(
    IReadOnlyList<string> cellIds,
    JsonNode? input);

public sealed class ExecutionPatternContext
{
    public ExecutionPatternContext()
    {
    }

    [System.Diagnostics.CodeAnalysis.SetsRequiredMembers]
    public ExecutionPatternContext(
        PatternStep step,
        PatternStepMany? stepMany = null,
        Func<bool>? cancelled = null)
    {
        Step = step;
        StepMany = stepMany;
        Cancelled = cancelled;
    }

    public required PatternStep Step { get; init; }

    public PatternStepMany? StepMany { get; init; }

    public Func<bool>? Cancelled { get; init; }
}

public static class ExecutionPatternResolvers
{
    private const string Completed = "completed";

    private static readonly HashSet<string> Dispositions =
        new(StringComparer.Ordinal) { Completed, "failed", "rejected", "cancelled" };

    public static ValueTask<PatternOutcome> ExecuteAsync(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context) =>
        pattern.PatternType switch
        {
            "sequence" => ExecuteSequence(pattern, input, context),
            "selection" => ExecuteSelection(pattern, input, context),
            "broadcast" => ExecuteBroadcast(pattern, input, context),
            "join" => ExecuteJoin(pattern, input, context),
            "recurrence" => ExecuteRecurrence(pattern, input, context),
            "return" => ExecuteReturn(pattern, input, context),
            "failure" => ExecuteFailure(pattern, input, context),
            "cancellation" => ExecuteCancellation(pattern, input, context),
            "decomposition" => ExecuteDecomposition(pattern, input, context),
            "for-each" => ExecuteForEach(pattern, input, context),
            _ => throw new InvalidOperationException($"UNDECLARED_EXECUTION_PATTERN: '{pattern.PatternType}'.")
        };

    public static ValueTask<PatternOutcome> ExecuteSequence(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context) =>
        StepThroughAsync(pattern.ParticipantCellIds, input, context);

    public static async ValueTask<PatternOutcome> ExecuteSelection(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var participants = pattern.ParticipantCellIds;
        var routed = await context.Step(participants[0], input);
        if (!IsCompleted(routed)) return routed;
        var decision = SelectDecision(pattern, routed.Variant)
            ?? throw new InvalidOperationException($"SELECTION_BRANCH_UNMATCHED: '{pattern.PatternId}'.");
        var branchCellId = participants.Any(participant =>
            string.Equals(participant, decision.Field, StringComparison.Ordinal))
            ? decision.Field
            : null;
        var branch = branchCellId is null ? routed : await context.Step(branchCellId, routed.Value);
        var routes = new List<string> { decision.Field };
        if (branch.Routes is not null) routes.AddRange(branch.Routes);
        return branch with { Routes = routes };
    }

    public static async ValueTask<PatternOutcome> ExecuteBroadcast(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var outcomes = await StepManyAsync(context, pattern.ParticipantCellIds, input);
        var values = new JsonArray();
        var routes = new List<string>();
        foreach (var outcome in outcomes)
        {
            values.Add(outcome.Value?.DeepClone());
            if (outcome.Routes is not null) routes.AddRange(outcome.Routes);
        }
        return new PatternOutcome(values, null, Completed, routes);
    }

    public static async ValueTask<PatternOutcome> ExecuteJoin(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        if (pattern.Join is not { } join || join.JoinCellId.Length == 0)
            throw new InvalidOperationException($"JOIN_INPUT_UNSATISFIED: '{pattern.PatternId}'.");
        var legs = pattern.ParticipantCellIds
            .Where(cellId => !string.Equals(cellId, join.JoinCellId, StringComparison.Ordinal))
            .ToArray();
        var slotIds = join.RequiredSlotIds.Count > 0
            ? join.RequiredSlotIds
            : legs.Select((_, index) => index.ToString(CultureInfo.InvariantCulture)).ToArray();
        if (string.Equals(join.Policy, "first-admitted", StringComparison.Ordinal))
        {
            if (legs.Length == 0)
                return await context.Step(join.JoinCellId, new JsonObject());
            var admitted = await context.Step(legs[0], input);
            if (!IsCompleted(admitted)) return admitted;
            var slotId = slotIds.Count > 0 ? slotIds[0] : "0";
            return await context.Step(
                join.JoinCellId,
                new JsonObject { [slotId] = admitted.Value?.DeepClone() });
        }
        var outcomes = await StepManyAsync(context, legs, input);
        var buffer = new JsonObject();
        for (var index = 0; index < outcomes.Count; index++)
        {
            var outcome = outcomes[index];
            if (!IsCompleted(outcome)) return outcome;
            if (index < slotIds.Count) buffer[slotIds[index]] = outcome.Value?.DeepClone();
        }
        if (slotIds.Any(slot => !buffer.ContainsKey(slot)))
            throw new InvalidOperationException($"JOIN_INPUT_UNSATISFIED: '{pattern.PatternId}'.");
        var sorted = new JsonObject();
        foreach (var field in buffer.OrderBy(field => field.Key, StringComparer.Ordinal))
            sorted[field.Key] = field.Value?.DeepClone();
        return await context.Step(join.JoinCellId, sorted);
    }

    public static async ValueTask<PatternOutcome> ExecuteRecurrence(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var recurrence = pattern.Recurrence
            ?? throw new InvalidOperationException($"RECURRENCE_BOUND_EXCEEDED: '{pattern.PatternId}'.");
        var participants = pattern.ParticipantCellIds;
        var policy = recurrence.CancellationPolicy;
        var continuations = new HashSet<string>(recurrence.ContinuationVariants, StringComparer.Ordinal);
        var current = input;
        var iterations = 0;
        while (true)
        {
            if (IsCancelled(context))
            {
                if (string.Equals(policy, "complete-current", StringComparison.Ordinal))
                {
                    var completed = await StepThroughAsync(participants, current, context);
                    return new PatternOutcome(completed.Value, "CANCELLED", "cancelled");
                }
                return new PatternOutcome(current, "CANCELLED", "cancelled");
            }
            var outcome = await StepThroughAsync(participants, current, context);
            if (!IsCompleted(outcome) ||
                string.Equals(outcome.Variant, recurrence.StopVariant, StringComparison.Ordinal))
                return outcome;
            if (outcome.Variant is null || !continuations.Contains(outcome.Variant)) return outcome;
            if (iterations >= recurrence.MaximumIterations)
                throw new InvalidOperationException($"RECURRENCE_BOUND_EXCEEDED: '{pattern.PatternId}'.");
            iterations++;
            current = outcome.Value;
        }
    }

    public static async ValueTask<PatternOutcome> ExecuteReturn(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var outcome = TryReadOutcome(input, out var resolved)
            ? resolved
            : await StepThroughAsync(pattern.ParticipantCellIds, input, context);
        return new PatternOutcome(outcome.Value, outcome.Variant, outcome.Disposition, outcome.Routes);
    }

    public static async ValueTask<PatternOutcome> ExecuteFailure(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var source = TryReadOutcome(input, out var resolved)
            ? resolved
            : await context.Step(pattern.ParticipantCellIds[0], input);
        return new PatternOutcome(source.Value, source.Variant, "failed", source.Routes);
    }

    public static async ValueTask<PatternOutcome> ExecuteCancellation(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var source = TryReadOutcome(input, out var resolved)
            ? resolved
            : await context.Step(pattern.ParticipantCellIds[0], input);
        return new PatternOutcome(source.Value, "CANCELLED", "cancelled", source.Routes);
    }

    public static async ValueTask<PatternOutcome> ExecuteDecomposition(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var decomposition = pattern.Decomposition
            ?? throw new InvalidOperationException($"DECOMPOSITION_BINDING_MISSING: '{pattern.PatternId}'.");
        var exitCellIds = decomposition.ExitCellIds.Count > 0
            ? decomposition.ExitCellIds
            : pattern.ParticipantCellIds;
        var outcome = TryReadOutcome(input, out var resolved)
            ? resolved
            : await StepThroughAsync(exitCellIds, input, context);
        return new PatternOutcome(outcome.Value, outcome.Variant, outcome.Disposition, outcome.Routes);
    }

    public static async ValueTask<PatternOutcome> ExecuteForEach(
        ExecutionPattern pattern,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var forEach = pattern.ForEach
            ?? throw new InvalidOperationException($"FOR_EACH_BOUND_EXCEEDED: '{pattern.PatternId}'.");
        var collection = AtPath(input, forEach.CollectionValuePath);
        if (collection is not JsonArray array)
            return new PatternOutcome(new JsonObject
            {
                ["code"] = "FOR_EACH_COLLECTION_REJECTED",
                ["path"] = forEach.CollectionValuePath
            }, "FAILURE", "failed");
        if (array.Count > forEach.MaximumIterations)
            throw new InvalidOperationException($"FOR_EACH_BOUND_EXCEEDED: '{pattern.PatternId}'.");
        var results = new JsonArray();
        for (var index = 0; index < array.Count; index++)
        {
            var outcome = await context.Step(
                forEach.BodyCellId,
                array[index]?.DeepClone(),
                $"fold:{index}");
            results.Add(outcome.Value?.DeepClone());
        }
        return new PatternOutcome(results, "SUCCESS", Completed);
    }

    private static async ValueTask<PatternOutcome> StepThroughAsync(
        IReadOnlyList<string> cellIds,
        JsonNode? input,
        ExecutionPatternContext context)
    {
        var current = input;
        PatternOutcome outcome = new(input);
        foreach (var cellId in cellIds)
        {
            outcome = await context.Step(cellId, current);
            if (!IsCompleted(outcome)) return outcome;
            current = outcome.Value;
        }
        return outcome;
    }

    private static async ValueTask<IReadOnlyList<PatternOutcome>> StepManyAsync(
        ExecutionPatternContext context,
        IReadOnlyList<string> cellIds,
        JsonNode? input)
    {
        if (context.StepMany is { } stepMany) return await stepMany(cellIds, input);
        var outcomes = new List<PatternOutcome>(cellIds.Count);
        foreach (var cellId in cellIds) outcomes.Add(await context.Step(cellId, input));
        return outcomes;
    }

    private static ExecutionPatternDecision? SelectDecision(ExecutionPattern pattern, string? variant)
    {
        var decisions = pattern.Decisions ?? [];
        if (variant is not null)
            foreach (var decision in decisions)
                if (decision.Values?.Any(value => string.Equals(Text(value), variant, StringComparison.Ordinal)) == true)
                    return decision;
        foreach (var decision in decisions)
            if (IsDefaultDecision(decision)) return decision;
        if (pattern.Selection?.DefaultDecisionId is { Length: > 0 } decisionId)
            foreach (var decision in decisions)
                if (string.Equals(decision.Field, decisionId, StringComparison.Ordinal))
                    return decision;
        return null;
    }

    private static bool IsDefaultDecision(ExecutionPatternDecision decision) =>
        decision.Default is JsonValue value &&
        value.TryGetValue<bool>(out var flagged) &&
        flagged;

    private static bool TryReadOutcome(JsonNode? value, out PatternOutcome outcome)
    {
        outcome = new PatternOutcome(value);
        if (value is not JsonObject source ||
            source["disposition"] is not JsonValue dispositionValue ||
            !dispositionValue.TryGetValue<string>(out var disposition) ||
            !Dispositions.Contains(disposition) ||
            !source.ContainsKey("value"))
            return false;
        var routes = source["routes"] is JsonArray routeArray
            ? routeArray
                .Select(item => Text(item))
                .Where(route => route is not null)
                .Select(route => route!)
                .ToArray()
            : null;
        outcome = new PatternOutcome(source["value"]?.DeepClone(), Text(source["variant"]), disposition, routes);
        return true;
    }

    private static bool IsCompleted(PatternOutcome outcome) =>
        string.Equals(outcome.Disposition, Completed, StringComparison.Ordinal);

    private static bool IsCancelled(ExecutionPatternContext context) =>
        context.Cancelled?.Invoke() == true;

    private static string? Text(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;

    private static JsonNode? AtPath(JsonNode? value, string declaredPath)
    {
        var segments = declaredPath.StartsWith('/')
            ? declaredPath[1..].Split('/', StringSplitOptions.RemoveEmptyEntries)
            : declaredPath.Split('.', StringSplitOptions.RemoveEmptyEntries);
        var current = value;
        foreach (var raw in segments)
        {
            var segment = raw.Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal);
            current = current switch
            {
                JsonArray array when int.TryParse(segment, out var index) =>
                    index >= 0 && index < array.Count ? array[index] : null,
                JsonObject source => source[segment],
                _ => null
            };
        }
        return current;
    }
}
