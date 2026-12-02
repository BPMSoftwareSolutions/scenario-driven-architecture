using System.Globalization;
using System.Text;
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

/// <summary>
/// Steps one cell with an input. <paramref name="options"/> is null unless the
/// resolver declares some (a fold's <c>iterationId</c>).
/// </summary>
public delegate ValueTask<PatternOutcome> PatternStep(
    string cellId,
    JsonNode? input,
    JsonObject? options = null);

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

    /// <summary>
    /// Dispatches a declared pattern instance, as its JSON, to its pattern type's
    /// resolver through a walker's step, stepMany and cancelled, and answers the
    /// outcome as JSON: value, disposition, routes, and variant when there is one.
    /// </summary>
    public static async ValueTask<JsonObject> ExecutePatternAsync(
        JsonNode? instance,
        JsonNode? input,
        PatternStep step,
        PatternStepMany? stepMany = null,
        Func<bool>? cancelled = null)
    {
        var outcome = await ExecuteAsync(ExecutionPatternJson.Read(instance), input, new ExecutionPatternContext(step, stepMany, cancelled));
        var json = new JsonObject
        {
            ["value"] = outcome.Value?.DeepClone(),
            ["disposition"] = outcome.Disposition,
            ["routes"] = new JsonArray((outcome.Routes ?? []).Select(route => (JsonNode?)JsonValue.Create(route)).ToArray())
        };
        if (outcome.Variant is not null) json["variant"] = outcome.Variant;
        return json;
    }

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
                new JsonObject { ["iterationId"] = $"fold:{index}" });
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

public sealed record CodegenPatternContext(string Language, Func<string, string> OperationRef);

public sealed record CodegenPatternResolver(
    string PatternType,
    string Mode,
    Func<ExecutionPattern, CodegenPatternContext, string> Emit);

public static class ExecutionPatternCodegenResolvers
{
    public static readonly CodegenPatternResolver Sequence = new("sequence", "codegen", EmitSequence);

    public static readonly CodegenPatternResolver Selection = new("selection", "codegen", EmitSelection);

    public static readonly CodegenPatternResolver Recurrence = new("recurrence", "codegen", EmitRecurrence);

    public static IReadOnlyList<CodegenPatternResolver> All { get; } = [Sequence, Selection, Recurrence];

    public static string Emit(ExecutionPattern pattern, string language, Func<string, string> operationRef) =>
        pattern.PatternType switch
        {
            "sequence" => EmitSequence(pattern, new CodegenPatternContext(language, operationRef)),
            "selection" => EmitSelection(pattern, new CodegenPatternContext(language, operationRef)),
            "recurrence" => EmitRecurrence(pattern, new CodegenPatternContext(language, operationRef)),
            _ => throw new InvalidOperationException($"CODEGEN_PATTERN_UNSUPPORTED: '{pattern.PatternType}'.")
        };

    /// <summary>Emits a declared pattern instance, as its JSON, through its pattern type's codegen resolver.</summary>
    public static string EmitPattern(JsonNode? instance, string language, Func<string, string> operationRef) =>
        Emit(ExecutionPatternJson.Read(instance), language, operationRef);

    public static string EmitSequence(ExecutionPattern pattern, CodegenPatternContext context)
    {
        var lines = new List<string>(Header());
        foreach (var cellId in pattern.ParticipantCellIds)
        {
            lines.Add($"    outcome = await {Reference(context, cellId)}(current).ConfigureAwait(false);");
            lines.Add("    if (!string.Equals(outcome.Disposition, \"completed\", StringComparison.Ordinal)) return outcome;");
            lines.Add("    current = outcome.Value;");
        }
        lines.Add("    return outcome;");
        lines.Add("}");
        return string.Join("\n", lines);
    }

    public static string EmitSelection(ExecutionPattern pattern, CodegenPatternContext context)
    {
        if (pattern.ParticipantCellIds.Count == 0)
            throw new InvalidOperationException($"SELECTION_BRANCH_UNMATCHED: '{pattern.PatternId}'.");
        var participants = pattern.ParticipantCellIds;
        var decisions = pattern.Decisions ?? [];
        var lines = new List<string>
        {
            "public static async ValueTask<PatternOutcome> RunPattern(",
            "    JsonNode? input,",
            "    IReadOnlyDictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>> operations,",
            "    Func<bool>? cancelled = null)",
            "{",
            $"    var routed = await {Reference(context, participants[0])}(input).ConfigureAwait(false);",
            "    if (!string.Equals(routed.Disposition, \"completed\", StringComparison.Ordinal)) return routed;",
            "    PatternOutcome branch;",
            "    string branchField;",
            "    switch (routed.Variant)",
            "    {"
        };
        var claimed = new HashSet<string>(StringComparer.Ordinal);
        foreach (var decision in decisions)
        {
            foreach (var value in decision.Values ?? [])
            {
                var text = Text(value);
                if (text is null || !claimed.Add(text)) continue;
                lines.Add($"        case {Literal(text)}:");
                lines.AddRange(BranchLines(participants, decision, context, "            "));
                lines.Add("            break;");
            }
        }
        var defaultDecision = DefaultDecision(pattern, decisions);
        lines.Add("        default:");
        if (defaultDecision is null)
        {
            lines.Add($"            throw new InvalidOperationException({Literal($"SELECTION_BRANCH_UNMATCHED: '{pattern.PatternId}'.")});");
        }
        else
        {
            lines.AddRange(BranchLines(participants, defaultDecision, context, "            "));
            lines.Add("            break;");
        }
        lines.Add("    }");
        lines.Add("    var routes = new List<string> { branchField };");
        lines.Add("    if (branch.Routes is not null) routes.AddRange(branch.Routes);");
        lines.Add("    return new PatternOutcome(branch.Value, branch.Variant, branch.Disposition, routes);");
        lines.Add("}");
        return string.Join("\n", lines);
    }

    public static string EmitRecurrence(ExecutionPattern pattern, CodegenPatternContext context)
    {
        var recurrence = pattern.Recurrence;
        if (recurrence is null || recurrence.ContinuationVariants.Count == 0 || recurrence.MaximumIterations < 1)
            throw new InvalidOperationException($"RECURRENCE_BOUND_EXCEEDED: '{pattern.PatternId}'.");
        var operations = string.Join(", ", pattern.ParticipantCellIds.Select(cellId => Reference(context, cellId)));
        var continuations = string.Join(", ", recurrence.ContinuationVariants.Select(Literal));
        var boundMessage = Literal($"RECURRENCE_BOUND_EXCEEDED: '{pattern.PatternId}'.");
        var lines = new List<string>
        {
            "public static async ValueTask<PatternOutcome> RunPattern(",
            "    JsonNode? input,",
            "    IReadOnlyDictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>> operations,",
            "    Func<bool>? cancelled = null)",
            "{",
            "    static async ValueTask<PatternOutcome> StepThrough(",
            "        IReadOnlyList<Func<JsonNode?, ValueTask<PatternOutcome>>> stepOperations,",
            "        JsonNode? start)",
            "    {",
            "        var value = start;",
            "        var result = new PatternOutcome(start);",
            "        foreach (var step in stepOperations)",
            "        {",
            "            result = await step(value).ConfigureAwait(false);",
            "            if (!string.Equals(result.Disposition, \"completed\", StringComparison.Ordinal)) return result;",
            "            value = result.Value;",
            "        }",
            "        return result;",
            "    }",
            $"    var participantOperations = new Func<JsonNode?, ValueTask<PatternOutcome>>[] {{ {operations} }};",
            $"    var continuations = new HashSet<string>(new[] {{ {continuations} }}, StringComparer.Ordinal);",
            $"    const string stopVariant = {Literal(recurrence.StopVariant)};",
            $"    const int maximumIterations = {recurrence.MaximumIterations.ToString(CultureInfo.InvariantCulture)};",
            $"    const string cancellationPolicy = {Literal(recurrence.CancellationPolicy)};",
            "    var current = input;",
            "    var iterations = 0;",
            "    while (true)",
            "    {",
            "        if (cancelled is not null && cancelled())",
            "        {",
            "            if (string.Equals(cancellationPolicy, \"complete-current\", StringComparison.Ordinal))",
            "            {",
            "                var completed = await StepThrough(participantOperations, current).ConfigureAwait(false);",
            "                return new PatternOutcome(completed.Value, \"CANCELLED\", \"cancelled\");",
            "            }",
            "            return new PatternOutcome(current, \"CANCELLED\", \"cancelled\");",
            "        }",
            "        var outcome = await StepThrough(participantOperations, current).ConfigureAwait(false);",
            "        if (!string.Equals(outcome.Disposition, \"completed\", StringComparison.Ordinal) ||",
            "            string.Equals(outcome.Variant, stopVariant, StringComparison.Ordinal)) return outcome;",
            "        if (outcome.Variant is null || !continuations.Contains(outcome.Variant)) return outcome;",
            "        if (iterations >= maximumIterations)",
            $"            throw new InvalidOperationException({boundMessage});",
            "        iterations++;",
            "        current = outcome.Value;",
            "    }",
            "}"
        };
        return string.Join("\n", lines);
    }

    private static IEnumerable<string> Header() =>
    [
        "public static async ValueTask<PatternOutcome> RunPattern(",
        "    JsonNode? input,",
        "    IReadOnlyDictionary<string, Func<JsonNode?, ValueTask<PatternOutcome>>> operations,",
        "    Func<bool>? cancelled = null)",
        "{",
        "    var current = input;",
        "    var outcome = new PatternOutcome(input);"
    ];

    private static IEnumerable<string> BranchLines(
        IReadOnlyList<string> participants,
        ExecutionPatternDecision decision,
        CodegenPatternContext context,
        string indent)
    {
        yield return $"{indent}branchField = {Literal(decision.Field)};";
        yield return participants.Any(cellId => string.Equals(cellId, decision.Field, StringComparison.Ordinal))
            ? $"{indent}branch = await {Reference(context, decision.Field)}(routed.Value).ConfigureAwait(false);"
            : $"{indent}branch = routed;";
    }

    private static ExecutionPatternDecision? DefaultDecision(
        ExecutionPattern pattern,
        IReadOnlyList<ExecutionPatternDecision> decisions)
    {
        foreach (var decision in decisions)
            if (decision.Default is JsonValue value && value.TryGetValue<bool>(out var flagged) && flagged)
                return decision;
        if (pattern.Selection?.DefaultDecisionId is { Length: > 0 } decisionId)
            foreach (var decision in decisions)
                if (string.Equals(decision.Field, decisionId, StringComparison.Ordinal))
                    return decision;
        return null;
    }

    private static string Reference(CodegenPatternContext context, string cellId)
    {
        var reference = context.OperationRef(cellId);
        if (string.IsNullOrEmpty(reference))
            throw new InvalidOperationException($"CODEGEN_OPERATION_REFERENCE_MISSING: '{cellId}'.");
        return reference;
    }

    private static string? Text(JsonNode? value) =>
        value is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;

    private static string Literal(string value)
    {
        var builder = new StringBuilder(value.Length + 2);
        builder.Append('"');
        foreach (var character in value)
        {
            switch (character)
            {
                case '"': builder.Append("\\\""); break;
                case '\\': builder.Append("\\\\"); break;
                case '\n': builder.Append("\\n"); break;
                case '\r': builder.Append("\\r"); break;
                case '\t': builder.Append("\\t"); break;
                default:
                    if (character < ' ')
                        builder.Append("\\u").Append(((int)character).ToString("x4", CultureInfo.InvariantCulture));
                    else
                        builder.Append(character);
                    break;
            }
        }
        builder.Append('"');
        return builder.ToString();
    }
}
