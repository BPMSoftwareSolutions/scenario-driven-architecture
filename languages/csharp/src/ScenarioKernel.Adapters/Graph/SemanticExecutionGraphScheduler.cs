using System.Diagnostics;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

public sealed record GraphProviderOutcome(
    JsonNode? OutcomeValue,
    string? OutcomeVariant = null,
    string Disposition = "completed");

public delegate ValueTask<GraphProviderOutcome> GraphProvider(
    JsonNode? input,
    GraphExecutionContext context,
    CancellationToken cancellationToken);

public delegate ValueTask<JsonNode?> GraphBindingProjector(
    string bindingAuthorityId,
    JsonNode? input,
    CancellationToken cancellationToken);

public sealed record GraphExecutionContext(
    string GraphId,
    string CellId,
    string CellExecutionId,
    string RootExecutionId,
    string? ProviderProfileId,
    JsonObject? Configuration,
    string? PrimitiveProfileId,
    JsonNode? DecompositionInput,
    int? FoldIndex = null,
    JsonNode? RootInput = null)
{
    public async ValueTask<JsonNode?> InvokePhysicalEffectAsync(
        string requestedPrimitiveProfileId,
        Func<CancellationToken, ValueTask<JsonNode?>> effect,
        CancellationToken cancellationToken = default)
    {
        if (ProviderProfileId is null || !string.Equals(PrimitiveProfileId, requestedPrimitiveProfileId, StringComparison.Ordinal))
            throw new InvalidOperationException($"UNDECLARED_PHYSICAL_EFFECT: '{requestedPrimitiveProfileId}'");
        return await effect(cancellationToken);
    }
}

/// <summary>Target-native scheduler over immutable plan-v3 graph data.</summary>
public sealed class SemanticExecutionGraphScheduler
{
    private sealed record Token(
        string CellId,
        JsonNode? Input,
        string? ParentExecutionId,
        string? ReturnExecutionId = null,
        string? IterationId = null,
        IReadOnlyList<string?>? ReturnIterationIds = null,
        IReadOnlyList<JsonNode?>? DecompositionInputs = null,
        JsonNode? EnteringInput = null,
        string? ReturnSourceCellId = null);

    private readonly JsonObject graph;
    private readonly IReadOnlyDictionary<string, GraphProvider> providers;
    private readonly GraphBindingProjector? projectBinding;
    private readonly Func<string, JsonNode?, CancellationToken, ValueTask<bool>>? admitContract;
    private readonly Action<JsonObject>? observationSink;
    private readonly Func<DateTimeOffset> wallClock;
    private readonly Func<long> monotonicClock;
    private readonly Dictionary<string, JsonObject> cells = new(StringComparer.Ordinal);
    private readonly Dictionary<string, List<JsonObject>> outgoing = new(StringComparer.Ordinal);
    private readonly Dictionary<string, JsonObject> bindings = new(StringComparer.Ordinal);
    private readonly Dictionary<string, JsonObject> groups = new(StringComparer.Ordinal);
    private readonly Dictionary<string, JsonObject> recurrences = new(StringComparer.Ordinal);
    private readonly Dictionary<string, JsonObject> decompositions = new(StringComparer.Ordinal);
    private readonly Dictionary<string, GraphProviderOutcome> providerOutcomeByParentExecution = new(StringComparer.Ordinal);
    private readonly Dictionary<string, JsonNode?> portInputByProviderCell = new(StringComparer.Ordinal);
    private readonly Dictionary<string, JsonNode?> scenarioInputByExecutionId = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string?> parentExecutionIdByExecutionId = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> cellIdByExecutionId = new(StringComparer.Ordinal);
    private readonly Dictionary<string, string> scenarioAncestorByCellId = new(StringComparer.Ordinal);
    private JsonNode? rootInput;

    public SemanticExecutionGraphScheduler(
        JsonObject plan,
        IReadOnlyDictionary<string, GraphProvider> providers,
        GraphBindingProjector? projectBinding = null,
        Func<string, JsonNode?, CancellationToken, ValueTask<bool>>? admitContract = null,
        Action<JsonObject>? observationSink = null,
        Func<DateTimeOffset>? wallClock = null,
        Func<long>? monotonicClock = null)
    {
        if (plan["executionEmbodimentPlanType"]?.GetValue<string>() != "consumer-execution-embodiment-plan.v3")
            throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        graph = plan["canonicalGraph"]?.AsObject() ?? throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        var overlay = plan["realizationOverlay"]?.AsObject() ?? throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_OVERLAY_V1");
        if (graph["graphType"]?.GetValue<string>() != "sda-semantic-execution-graph.v1")
            throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        var digest = Digest(graph);
        if (plan["canonicalGraphDigest"]?.GetValue<string>() != digest || overlay["canonicalGraphDigest"]?.GetValue<string>() != digest)
            throw new InvalidOperationException("CANONICAL_TOPOLOGY_DIVERGENCE");
        this.providers = providers;
        this.projectBinding = projectBinding;
        this.admitContract = admitContract;
        this.observationSink = observationSink;
        this.wallClock = wallClock ?? (() => DateTimeOffset.UtcNow);
        this.monotonicClock = monotonicClock ?? Stopwatch.GetTimestamp;
        foreach (var cell in graph["cells"]!.AsArray().Select(item => item!.AsObject())) cells.Add(Text(cell, "cellId"), cell);
        foreach (var edge in graph["edges"]!.AsArray().Select(item => item!.AsObject()))
        {
            var from = Text(edge["from"]!.AsObject(), "cellId");
            if (!outgoing.TryGetValue(from, out var values)) outgoing[from] = values = [];
            values.Add(edge);
        }
        foreach (var values in outgoing.Values) values.Sort((left, right) => string.CompareOrdinal(Text(left, "edgeId"), Text(right, "edgeId")));
        foreach (var binding in overlay["providerBindings"]!.AsArray().Select(item => item!.AsObject())) bindings.Add(Text(binding, "slotId"), binding);
        foreach (var group in graph["edgeGroups"]!.AsArray().Select(item => item!.AsObject())) groups.Add(Text(group, "groupId"), group);
        foreach (var recurrence in graph["recurrenceAuthorities"]!.AsArray().Select(item => item!.AsObject())) recurrences.Add(Text(recurrence, "recurrenceAuthorityId"), recurrence);
        foreach (var decomposition in graph["decompositions"]!.AsArray().Select(item => item!.AsObject())) decompositions.Add(Text(decomposition, "parentCellId"), decomposition);
        foreach (var cell in graph["cells"]!.AsArray().Select(item => item!.AsObject()))
        {
            JsonObject? cursor = cell;
            while (cursor is not null && Text(cursor, "altitude") != "scenario")
                cursor = cursor["parentCellId"]?.GetValue<string>() is { } parent ? cells.GetValueOrDefault(parent) : null;
            if (cursor is not null) scenarioAncestorByCellId[Text(cell, "cellId")] = Text(cursor, "cellId");
        }
    }

    public async ValueTask<JsonObject> ExecuteAsync(
        JsonNode? input,
        string? suppliedRootExecutionId = null,
        CancellationToken cancellationToken = default)
    {
        var rootExecutionId = string.IsNullOrWhiteSpace(suppliedRootExecutionId)
            ? $"execution:{graph["graphId"]!.GetValue<string>()}" : suppliedRootExecutionId;
        rootInput = input;
        var queue = new Queue<Token>();
        queue.Enqueue(new Token(graph["rootCellId"]!.GetValue<string>(), input?.DeepClone(), null));
        var occurrences = new Dictionary<string, int>(StringComparer.Ordinal);
        var recurrenceCounts = new Dictionary<string, int>(StringComparer.Ordinal);
        var recurrenceLimits = new Dictionary<string, int>(StringComparer.Ordinal);
        foreach (var (authorityId, authority) in recurrences)
        {
            var limit = authority["maximumIterations"]!.GetValue<int>();
            if (authority["budgetContractId"] is not null && authority["budgetValuePath"] is JsonValue pathValue)
            {
                if (!await Admit(authority["budgetContractId"]!.GetValue<string>(), input, cancellationToken))
                    throw new InvalidOperationException($"RECURRENCE_BUDGET_CONTRACT_REJECTED: '{authorityId}'.");
                var declared = AtDeclaredPath(input, pathValue.GetValue<string>());
                if (declared is not JsonValue budgetValue || !budgetValue.TryGetValue<int>(out var budget) || budget < 1)
                    throw new InvalidOperationException($"RECURRENCE_BUDGET_VALUE_REJECTED: '{authorityId}'.");
                limit = Math.Min(limit, budget);
            }
            recurrenceLimits[authorityId] = limit;
        }
        var joins = new Dictionary<string, JsonObject>(StringComparer.Ordinal);
        var completedFirstJoins = new HashSet<string>(StringComparer.Ordinal);
        var cellTestimony = new JsonArray();
        var edgeTestimony = new JsonArray();
        var logicalOrder = 0;
        GraphProviderOutcome? terminal = null;
        var pendingTimings = new Dictionary<string, (DateTimeOffset Wall, long Monotonic)>(StringComparer.Ordinal);
        while (queue.Count > 0)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var token = queue.Dequeue();
            if (!cells.TryGetValue(token.CellId, out var cell)) throw new InvalidOperationException($"UNEXPECTED_CELL_EXECUTED: '{token.CellId}'");
            var occurrence = occurrences[token.CellId] = occurrences.GetValueOrDefault(token.CellId) + 1;
            var executionId = token.ReturnExecutionId ?? $"{rootExecutionId}:{token.CellId}:{occurrence}";
            if (!parentExecutionIdByExecutionId.ContainsKey(executionId))
                parentExecutionIdByExecutionId[executionId] = token.ParentExecutionId;
            if (!cellIdByExecutionId.ContainsKey(executionId))
                cellIdByExecutionId[executionId] = token.CellId;
            if (token.ReturnExecutionId is null && Text(cell, "altitude") == "scenario")
                scenarioInputByExecutionId[executionId] = token.Input;
            var cellStartedAt = wallClock();
            var cellStartedMono = monotonicClock();
            if (token.ReturnExecutionId is not null && pendingTimings.Remove(executionId, out var entered))
                (cellStartedAt, cellStartedMono) = entered;
            if (decompositions.TryGetValue(token.CellId, out var decomposition) && token.ReturnExecutionId is null)
            {
                if (!await Admit(Text(cell["input"]!.AsObject(), "contractId"), token.Input, cancellationToken))
                {
                    var rejected = new GraphProviderOutcome(token.Input?.DeepClone(), "INPUT_REJECTED", "rejected");
                    var rejectedEntry = new JsonObject
                    {
                        ["testimonyType"] = "cell-execution-testimony.v1",
                        ["cellId"] = token.CellId,
                        ["cellAltitude"] = cell["altitude"]?.DeepClone(),
                        ["cellExecutionId"] = executionId,
                        ["rootExecutionId"] = rootExecutionId,
                        ["parentCellExecutionId"] = token.ParentExecutionId,
                        ["occurrenceId"] = executionId,
                        ["outcomeVariant"] = rejected.OutcomeVariant,
                        ["outcomeContractId"] = cell["outcome"]?["contractId"]?.DeepClone(),
                        ["disposition"] = rejected.Disposition,
                        ["selectedEdgeIds"] = new JsonArray(),
                        ["logicalOrder"] = logicalOrder++
                    };
                    AttachOutcomeClassification(rejectedEntry, cell, "INPUT_REJECTED");
                    AttachSemanticAddress(rejectedEntry, cell);
                    StampTiming(rejectedEntry, cellStartedAt, cellStartedMono);
                    cellTestimony.Add(rejectedEntry);
                    observationSink?.Invoke(rejectedEntry);
                    terminal = rejected;
                    continue;
                }
                foreach (var entry in decomposition["entryCellIds"]!.AsArray().Select(item => item!.GetValue<string>()).Order())
                    queue.Enqueue(new Token(
                        entry,
                        token.Input?.DeepClone(),
                        executionId,
                        IterationId: token.IterationId,
                        ReturnIterationIds: (token.ReturnIterationIds ?? Array.Empty<string?>())
                            .Append(token.IterationId).ToArray(),
                        DecompositionInputs: (token.DecompositionInputs ?? Array.Empty<JsonNode?>())
                            .Append(token.Input?.DeepClone()).ToArray()));
                pendingTimings[executionId] = (cellStartedAt, cellStartedMono);
                continue;
            }
            GraphProviderOutcome outcome;
            string? profile = null;
            if (token.ReturnExecutionId is not null &&
                string.Equals(cell["execution"]?["authorityId"]?.GetValue<string>(), "operation:sda-authority-transformation-port.v1", StringComparison.Ordinal))
            {
                var enteringInput = token.EnteringInput?.DeepClone() ?? token.Input?.DeepClone();
                (outcome, profile) = await ExecuteCellAsync(
                    cell,
                    enteringInput,
                    enteringInput,
                    executionId,
                    rootExecutionId!,
                    ScenarioRootInput(Text(cell, "cellId"), token.ParentExecutionId),
                    cancellationToken);
            }
            else if (token.ReturnExecutionId is not null)
            {
                GraphProviderOutcome? descentOutcome = null;
                if (cells.TryGetValue(token.ReturnSourceCellId ?? string.Empty, out var returnSource)
                    && Text(returnSource, "altitude") == "physical"
                    && returnSource["parentCellId"]?.GetValue<string>() is { } providerParentCellId
                    && cells.TryGetValue(providerParentCellId, out var providerParent)
                    && Text(providerParent, "altitude") == "provider")
                    providerOutcomeByParentExecution.TryGetValue(token.ReturnExecutionId, out descentOutcome);
                outcome = descentOutcome ?? new GraphProviderOutcome(token.Input?.DeepClone(), Variant(token.Input, cell));
            }
            else if (!await Admit(Text(cell["input"]!.AsObject(), "contractId"), token.Input, cancellationToken))
                outcome = new GraphProviderOutcome(token.Input?.DeepClone(), "INPUT_REJECTED", "rejected");
            else
            {
                (outcome, profile) = await ExecuteCellAsync(
                    cell,
                    token.Input,
                    token.DecompositionInputs?.LastOrDefault(),
                    executionId,
                    rootExecutionId!,
                    string.Equals(Text(cell, "altitude"), "scenario", StringComparison.Ordinal) && token.ReturnExecutionId is null
                        ? token.Input : ScenarioRootInput(Text(cell, "cellId"), token.ParentExecutionId),
                    cancellationToken);
            }
            if (string.Equals(outcome.Disposition, "completed", StringComparison.Ordinal) &&
                !await Admit(Text(cell["outcome"]!.AsObject(), "contractId"), outcome.OutcomeValue, cancellationToken))
                outcome = new GraphProviderOutcome(outcome.OutcomeValue?.DeepClone(), "OUTCOME_REJECTED", "rejected");
            if (Text(cell, "altitude") == "provider" && token.ParentExecutionId is not null)
                providerOutcomeByParentExecution[token.ParentExecutionId] = outcome;
            var selected = SelectEdges(token.CellId, outcome.OutcomeVariant!, outcome.Disposition, recurrenceCounts, recurrenceLimits);
            var cellEntry = new JsonObject
            {
                ["testimonyType"] = "cell-execution-testimony.v1",
                ["cellId"] = token.CellId,
                ["cellAltitude"] = cell["altitude"]?.DeepClone(),
                ["cellExecutionId"] = executionId,
                ["rootExecutionId"] = rootExecutionId,
                ["parentCellExecutionId"] = token.ParentExecutionId,
                ["occurrenceId"] = executionId,
                ["outcomeVariant"] = outcome.OutcomeVariant,
                ["outcomeContractId"] = cell["outcome"]?["contractId"]?.DeepClone(),
                ["disposition"] = outcome.Disposition,
                ["selectedEdgeIds"] = new JsonArray(selected.Select(edge => (JsonNode?)edge["edgeId"]?.DeepClone()).ToArray()),
                ["logicalOrder"] = logicalOrder++
            };
            if (profile is not null) cellEntry["providerProfileId"] = profile;
            if (token.IterationId is not null) cellEntry["iterationId"] = token.IterationId;
            AttachOutcomeClassification(cellEntry, cell, outcome.OutcomeVariant!);
            AttachSemanticAddress(cellEntry, cell);
            AttachProviderEvidence(cellEntry, cell, outcome.OutcomeValue);
            StampTiming(cellEntry, cellStartedAt, cellStartedMono);
            cellTestimony.Add(cellEntry);
            observationSink?.Invoke(cellEntry);
            if (selected.Count == 0)
            {
                terminal = outcome;
                continue;
            }
            foreach (var edge in selected)
            {
                var edgeStartedAt = wallClock();
                var edgeStartedMono = monotonicClock();
                JsonNode? edgeInput = outcome.OutcomeValue?.DeepClone();
                if (edge["bindingAuthorityId"] is JsonValue bindingValue)
                {
                    var bindingAuthorityId = bindingValue.GetValue<string>();
                    if (projectBinding is null) throw new InvalidOperationException($"UNDECLARED_EDGE_BINDING_MECHANIC: '{bindingAuthorityId}'");
                    edgeInput = await projectBinding(bindingAuthorityId, edgeInput, cancellationToken);
                }
                var admission = "admitted";
                if (Text(edge, "kind") == "join")
                {
                    var target = Text(edge["to"]!.AsObject(), "cellId");
                    var key = $"{Text(edge, "groupId")}:{target}:{token.IterationId ?? rootExecutionId}";
                    var group = groups[Text(edge, "groupId")];
                    var firstAdmitted = Text(group, "policy") == "first-admitted";
                    if (firstAdmitted && completedFirstJoins.Contains(key))
                    {
                        admission = "cancelled";
                    }
                    else
                    {
                        if (!joins.TryGetValue(key, out var buffer)) joins[key] = buffer = new JsonObject();
                        buffer[Text(edge, "joinSlotId")] = edgeInput;
                        var ready = firstAdmitted ||
                            (group["requiredSlotIds"]?.AsArray().All(item => buffer.ContainsKey(item!.GetValue<string>())) ?? true);
                        if (ready)
                        {
                            edgeInput = buffer.DeepClone();
                            joins.Remove(key);
                            if (firstAdmitted) completedFirstJoins.Add(key);
                        }
                        else admission = "buffered";
                    }
                }
                var edgeEntry = new JsonObject
                {
                    ["testimonyType"] = "edge-execution-testimony.v1",
                    ["edgeId"] = Text(edge, "edgeId"),
                    ["sourceCellExecutionId"] = executionId,
                    ["destinationCellId"] = Text(edge["to"]!.AsObject(), "cellId"),
                    ["groupId"] = edge["groupId"]?.DeepClone(),
                    ["admissionDisposition"] = admission,
                    ["logicalOrder"] = logicalOrder++
                };
                // The edge's iteration identity: a recurrence edge opens a new
                // iteration; every other edge stays in the token's iteration.
                // Node stamps exactly this field into the observed path digest.
                var edgeIterationId = Text(edge, "kind") == "recurrence"
                    ? $"iteration:{Text(edge, "recurrenceAuthorityId")}:{recurrenceCounts[Text(edge, "recurrenceAuthorityId")]}"
                    : token.IterationId;
                if (edgeIterationId is not null) edgeEntry["iterationId"] = edgeIterationId;
                var edgeTarget = cells[Text(edge["to"]!.AsObject(), "cellId")];
                var targetAddress = Text(edgeTarget, "semanticAddress");
                if (!string.IsNullOrEmpty(targetAddress))
                {
                    edgeEntry["semanticAddress"] = targetAddress;
                    edgeEntry["display"] = new JsonObject
                    {
                        ["entry"] = new JsonObject
                        {
                            ["status"] = AdmissionStatus(admission),
                            ["text"] = targetAddress,
                            ["admission"] = admission
                        }
                    };
                }
                StampTiming(edgeEntry, edgeStartedAt, edgeStartedMono);
                edgeTestimony.Add(edgeEntry);
                observationSink?.Invoke(edgeEntry);
                if (admission != "admitted") continue;
                var destination = Text(edge["to"]!.AsObject(), "cellId");
                var returnExecutionId = Text(edge, "kind") == "return"
                    ? token.ParentExecutionId ?? $"{rootExecutionId}:{destination}:1" : null;
                var iterationId = Text(edge, "kind") == "recurrence"
                    ? $"iteration:{Text(edge, "recurrenceAuthorityId")}:{recurrenceCounts[Text(edge, "recurrenceAuthorityId")]}"
                    : token.IterationId;
                var returnIterationIds = token.ReturnIterationIds ?? Array.Empty<string?>();
                var decompositionInputs = token.DecompositionInputs ?? Array.Empty<JsonNode?>();
                var destinationIterationId = Text(edge, "kind") == "return" && returnIterationIds.Count > 0
                    ? returnIterationIds[^1] : iterationId;
                var destinationReturnIterationIds = Text(edge, "kind") == "return"
                    ? returnIterationIds.Take(Math.Max(0, returnIterationIds.Count - 1)).ToArray()
                    : returnIterationIds;
                var destinationDecompositionInputs = Text(edge, "kind") == "return"
                    ? decompositionInputs.Take(Math.Max(0, decompositionInputs.Count - 1)).ToArray()
                    : decompositionInputs;
                queue.Enqueue(new Token(
                    destination,
                    edgeInput,
                    token.ParentExecutionId,
                    returnExecutionId,
                    destinationIterationId,
                    destinationReturnIterationIds,
                    destinationDecompositionInputs,
                    Text(edge, "kind") == "return" && decompositionInputs.Count > 0
                        ? decompositionInputs[^1]?.DeepClone()
                        : null,
                    Text(edge, "kind") == "return" ? token.CellId : null));
            }
        }
        if (terminal is null) throw new InvalidOperationException("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME");
        var pathCells = new JsonArray(cellTestimony.Select(item => item!.AsObject())
            .OrderBy(item => item["logicalOrder"]?.GetValue<int>() ?? 0)
            .Select(source => (JsonNode)new JsonObject
            {
                ["cellId"] = source["cellId"]!.DeepClone(), ["occurrenceId"] = source["occurrenceId"]!.DeepClone(), ["iterationId"] = source["iterationId"]?.DeepClone(),
                ["outcomeVariant"] = source["outcomeVariant"]!.DeepClone(), ["disposition"] = source["disposition"]!.DeepClone()
            }).ToArray());
        var pathEdges = new JsonArray(edgeTestimony.Select(item => item!.AsObject())
            .OrderBy(item => item["logicalOrder"]?.GetValue<int>() ?? 0)
            .Select(source => (JsonNode)new JsonObject
            {
                ["edgeId"] = source["edgeId"]!.DeepClone(), ["iterationId"] = source["iterationId"]?.DeepClone(),
                ["admissionDisposition"] = source["admissionDisposition"]!.DeepClone()
            }).ToArray());
        return new JsonObject
        {
            ["disposition"] = terminal.Disposition,
            ["outcome"] = terminal.OutcomeValue?.DeepClone(),
            ["outcomeVariant"] = terminal.OutcomeVariant,
            ["cellTestimony"] = cellTestimony,
            ["edgeTestimony"] = edgeTestimony,
            ["observedPathDigest"] = Digest(new JsonObject { ["cells"] = pathCells, ["edges"] = pathEdges })
        };
    }

    private JsonNode? ScenarioRootInput(string cellId, string? parentExecutionId)
    {
        scenarioAncestorByCellId.TryGetValue(cellId, out var expectedScenarioCellId);
        var cursor = parentExecutionId;
        while (cursor is not null)
        {
            if (scenarioInputByExecutionId.TryGetValue(cursor, out var input) &&
                cellIdByExecutionId.GetValueOrDefault(cursor) == expectedScenarioCellId)
                return input;
            cursor = parentExecutionIdByExecutionId.GetValueOrDefault(cursor);
        }
        return rootInput;
    }

    private async ValueTask<(GraphProviderOutcome Outcome, string? Profile)> ExecuteCellAsync(
        JsonObject cell,
        JsonNode? input,
        JsonNode? decompositionInput,
        string executionId,
        string rootExecutionId,
        JsonNode? scenarioRoot,
        CancellationToken cancellationToken)
    {
        var execution = cell["execution"]!.AsObject();
        // Kernel-native `for-each` fold: the scheduler owns iteration, ordering and bound.
        if (Text(execution, "authorityId") == "operation:for-each")
            return await ExecuteFoldAsync(cell, input, executionId, rootExecutionId, scenarioRoot, cancellationToken);
        var slot = execution["providerSlotId"]?.GetValue<string>();
        if (slot is null && Text(execution, "kind") == "junction")
        {
            // A boolean-selection junction is kernel-native: the scheduler states
            // the TRUE/FALSE variant from the admitted predicate, exactly as Node.
            var variant = Text(execution, "authorityId") == "junction:boolean-selection.v1"
                ? (Truthy(input) ? "TRUE" : "FALSE")
                : Variant(input, cell);
            return (new GraphProviderOutcome(input?.DeepClone(), variant), null);
        }
        JsonObject? binding = null;
        var hasBinding = slot is not null && bindings.TryGetValue(slot, out binding);
        if (string.Equals(Text(cell, "altitude"), "physical", StringComparison.Ordinal)
            && execution["observational"] is JsonValue observationalValue
            && observationalValue.TryGetValue<bool>(out var observational) && observational)
        {
            if (slot is not null && !hasBinding) throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{slot}'");
            return (new GraphProviderOutcome(input?.DeepClone(), Variant(input, cell)), null);
        }
        if (!hasBinding) throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{slot}'");
        var profile = Text(binding!, "providerProfileId");
        if (!providers.TryGetValue(profile, out var provider)) throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{profile}'");
        if (string.Equals(Text(cell, "altitude"), "provider", StringComparison.Ordinal))
            portInputByProviderCell[Text(cell, "cellId")] = input?.DeepClone();
        var invocationInput = input;
        if (string.Equals(Text(cell, "altitude"), "physical", StringComparison.Ordinal)
            && cell["parentCellId"]?.GetValue<string>() is { } providerCellId
            && portInputByProviderCell.TryGetValue(providerCellId, out var providerInput))
            invocationInput = providerInput;
        GraphProviderOutcome raw;
        try
        {
            raw = await provider(invocationInput?.DeepClone(), new GraphExecutionContext(
                Text(graph, "graphId"), Text(cell, "cellId"), executionId, rootExecutionId, profile,
                execution["configuration"] as JsonObject, execution["primitiveProfileId"]?.GetValue<string>(),
                decompositionInput?.DeepClone(), RootInput: scenarioRoot?.DeepClone()), cancellationToken);
        }
        catch (Exception error)
        {
            // A cell's refusal is a cell outcome, not an invocation failure: the
            // declared graph owns the failure edge. This mirrors the Node
            // scheduler's CELL_EXECUTION_FAILED containment exactly.
            return (new GraphProviderOutcome(
                new JsonObject { ["code"] = "CELL_EXECUTION_FAILED", ["message"] = error.Message },
                "FAILURE", "failed"), profile);
        }
        return (raw with { OutcomeVariant = raw.OutcomeVariant ?? Variant(raw.OutcomeValue, cell) }, profile);
    }

    private async ValueTask<bool> Admit(string contractId, JsonNode? value, CancellationToken cancellationToken)
    {
        if (admitContract is null) return true;
        return await admitContract(contractId, value, cancellationToken).ConfigureAwait(false);
    }

    private void StampTiming(JsonObject testimony, DateTimeOffset startedAt, long startedMono)
    {
        var completedAt = wallClock();
        var completedMono = monotonicClock();
        testimony["startedAt"] = FormatTimestamp(startedAt);
        testimony["completedAt"] = FormatTimestamp(completedAt);
        testimony["durationMilliseconds"] = (completedMono - startedMono) * 1000.0 / Stopwatch.Frequency;
    }

    private static string FormatTimestamp(DateTimeOffset value) =>
        value.ToUniversalTime().ToString("yyyy-MM-dd'T'HH:mm:ss.fffffff'Z'", CultureInfo.InvariantCulture);

    private async ValueTask<(GraphProviderOutcome Outcome, string? Profile)> ExecuteFoldAsync(
        JsonObject cell,
        JsonNode? input,
        string executionId,
        string rootExecutionId,
        JsonNode? scenarioRoot,
        CancellationToken cancellationToken)
    {
        var execution = cell["execution"]!.AsObject();
        var configuration = execution["configuration"] as JsonObject;
        var collection = AtDeclaredPath(input, configuration?["collectionValuePath"]?.GetValue<string>() ?? string.Empty);
        if (collection is not JsonArray array)
            return (new GraphProviderOutcome(new JsonObject
            {
                ["code"] = "FOR_EACH_COLLECTION_REJECTED",
                ["path"] = configuration?["collectionValuePath"]?.DeepClone()
            }, "FAILURE", "failed"), null);
        if (configuration?["collectionContractId"] is JsonValue collectionContract &&
            !await Admit(collectionContract.GetValue<string>(), collection, cancellationToken))
            return (new GraphProviderOutcome(input?.DeepClone(), "INPUT_REJECTED", "rejected"), null);
        var maximum = configuration?["maximumIterations"]?.GetValue<int>() ?? 0;
        if (maximum < 1 || array.Count > maximum)
            throw new InvalidOperationException($"FOR_EACH_BOUND_EXCEEDED: '{Text(cell, "cellId")}'.");
        var slot = execution["providerSlotId"]?.GetValue<string>();
        if (slot is null || !bindings.TryGetValue(slot, out var binding))
            throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{slot}'");
        var profile = Text(binding, "providerProfileId");
        if (!providers.TryGetValue(profile, out var provider))
            throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{profile}'");
        var results = new JsonArray();
        for (var index = 0; index < array.Count; index++)
        {
            if (configuration?["elementContractId"] is JsonValue elementContract &&
                !await Admit(elementContract.GetValue<string>(), array[index], cancellationToken))
                return (new GraphProviderOutcome(input?.DeepClone(), "INPUT_REJECTED", "rejected"), null);
            var context = new GraphExecutionContext(
                Text(graph, "graphId"), Text(cell, "cellId"), executionId, rootExecutionId, profile,
                configuration, execution["primitiveProfileId"]?.GetValue<string>(), null, index, scenarioRoot?.DeepClone());
            var raw = await provider(array[index]?.DeepClone(), context, cancellationToken);
            results.Add(raw.OutcomeValue?.DeepClone());
        }
        return (new GraphProviderOutcome(results, "SUCCESS", "completed"), profile);
    }

    private List<JsonObject> SelectEdges(
        string cellId, string variant, string disposition,
        Dictionary<string, int> recurrenceCounts, IReadOnlyDictionary<string, int> recurrenceLimits)
    {
        var routes = outgoing.GetValueOrDefault(cellId, []).Where(edge =>
        {
            var kind = Text(edge, "kind");
            if (disposition is "failed" or "rejected") return kind == "failure" || kind == "selection" && Text(edge, "selectsVariant") == variant;
            if (disposition == "cancelled") return kind == "cancellation";
            return kind is not "failure" and not "cancellation";
        }).ToList();
        var selections = routes.Where(edge => Text(edge, "kind") == "selection").ToList();
        if (selections.Count > 0)
        {
            var matched = selections.Where(edge => Text(edge, "selectsVariant") == variant).ToList();
            var group = selections.Select(edge => groups.GetValueOrDefault(Text(edge, "groupId"))).FirstOrDefault(item => item is not null);
            var fallbackId = group?["defaultEdgeId"]?.GetValue<string>();
            var fallback = fallbackId is null ? null : selections.FirstOrDefault(edge => Text(edge, "edgeId") == fallbackId);
            routes = matched.Count > 0 ? matched : fallback is not null ? [fallback] : routes.Where(edge => Text(edge, "kind") != "selection").ToList();
        }
        var recurrence = routes.Where(edge => Text(edge, "kind") == "recurrence" && Text(edge, "selectsVariant") == variant).ToList();
        routes = recurrence.Count > 0 ? recurrence : routes.Where(edge => Text(edge, "kind") != "recurrence").ToList();
        foreach (var edge in routes.Where(edge => Text(edge, "kind") == "recurrence"))
        {
            var authorityId = Text(edge, "recurrenceAuthorityId");
            var count = recurrenceCounts[authorityId] = recurrenceCounts.GetValueOrDefault(authorityId) + 1;
            if (count > recurrenceLimits[authorityId]) throw new InvalidOperationException($"RECURRENCE_BOUND_EXCEEDED: '{authorityId}'");
        }
        return routes.OrderBy(edge => Text(edge, "edgeId"), StringComparer.Ordinal).ToList();
    }

    private static readonly string[] ProviderEvidenceFields =
    [
        "reachedStage", "exchangeCount", "transportDisposition", "redactionVerified"
    ];

    private static void AttachOutcomeClassification(JsonObject testimony, JsonObject cell, string variant)
    {
        if (cell["outcome"]?["variantClassifications"] is not JsonObject classifications) return;
        if (classifications[variant] is JsonValue declared && declared.TryGetValue<string>(out var classification) &&
            classification is "success" or "failure")
            testimony["outcomeClassification"] = classification;
    }

    // The declared display entry status. A declared classification wins; only an
    // undeclared variant falls back to the mechanical disposition. The kernel
    // states the status token, never a glyph.
    private static string EntryStatus(string? classification, string? disposition)
    {
        if (classification == "success") return "completed";
        if (classification == "failure") return "failed";
        if (string.IsNullOrEmpty(disposition)) return "unobserved";
        return disposition == "completed" ? "completed" : "failed";
    }

    private static string AdmissionStatus(string admission) => admission switch
    {
        "admitted" => "completed",
        "rejected" or "cancelled" => "failed",
        _ => "unobserved"
    };

    // The declared per-event address and display entry: the declared status
    // token and the declared semantic address as its text. No prose is composed.
    private static void AttachSemanticAddress(JsonObject testimony, JsonObject cell, string? admission = null)
    {
        var address = Text(cell, "semanticAddress");
        if (string.IsNullOrEmpty(address)) return;
        testimony["semanticAddress"] = address;
        var status = admission is null
            ? EntryStatus(testimony["outcomeClassification"]?.GetValue<string>(), testimony["disposition"]?.GetValue<string>())
            : AdmissionStatus(admission);
        var entry = new JsonObject { ["status"] = status, ["text"] = address };
        if (admission is not null) entry["admission"] = admission;
        testimony["display"] = new JsonObject { ["entry"] = entry };
    }

    private static void AttachProviderEvidence(JsonObject testimony, JsonObject cell, JsonNode? outcomeValue)
    {
        var altitude = cell["altitude"] is JsonValue altitudeValue && altitudeValue.TryGetValue<string>(out var name)
            ? name : null;
        if (altitude is not ("provider" or "physical") || outcomeValue is not JsonObject outcome) return;
        JsonObject? evidence = null;
        foreach (var field in ProviderEvidenceFields)
        {
            if (outcome[field] is not JsonNode value) continue;
            evidence ??= new JsonObject();
            evidence[field] = value.DeepClone();
        }
        if (outcome["httpStatus"] is JsonValue statusValue && statusValue.TryGetValue<int>(out var httpStatus) && httpStatus >= 0)
        {
            evidence ??= new JsonObject();
            evidence["httpStatus"] = httpStatus;
        }
        if (evidence is not null) testimony["providerEvidence"] = evidence;
    }

    private static string Variant(JsonNode? value, JsonObject cell)
    {
        if (value is JsonValue primitive && primitive.TryGetValue<bool>(out var flag)) return flag ? "TRUE" : "FALSE";
        var variants = cell["outcome"]?["variants"]?.AsArray();
        if (value is JsonValue textValue && textValue.TryGetValue<string>(out var routed) && variants?.Any(item => item?.GetValue<string>() == routed) == true)
            return routed;
        if (value is JsonObject source)
            foreach (var key in new[] { "outcomeVariant", "variant", "route", "disposition", "status", "kind" })
                if (source[key] is JsonValue routedValue && routedValue.TryGetValue<string>(out var text)) return text;
        return variants?.Count == 1 ? variants[0]!.GetValue<string>() : "SUCCESS";
    }

    // JavaScript truthiness for the kernel-native boolean-selection junction:
    // null/undefined, false, zero/NaN and the empty string are false; every
    // object, array and non-empty string is true.
    private static bool Truthy(JsonNode? value)
    {
        if (value is null) return false;
        if (value is JsonObject or JsonArray) return true;
        if (value is not JsonValue scalar) return true;
        if (scalar.TryGetValue<bool>(out var flag)) return flag;
        if (scalar.TryGetValue<double>(out var number)) return number != 0 && !double.IsNaN(number);
        if (scalar.TryGetValue<string>(out var text)) return text.Length > 0;
        return true;
    }

    private static JsonNode? AtDeclaredPath(JsonNode? value, string declaredPath)
    {
        var segments = declaredPath.StartsWith('/')
            ? declaredPath[1..].Split('/', StringSplitOptions.RemoveEmptyEntries)
            : declaredPath.Split('.', StringSplitOptions.RemoveEmptyEntries);
        JsonNode? current = value;
        foreach (var raw in segments)
        {
            var segment = raw.Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal);
            current = current is JsonArray array && int.TryParse(segment, out var index)
                ? index >= 0 && index < array.Count ? array[index] : null
                : current?[segment];
        }
        return current;
    }

    public static string CanonicalGraphDigest(JsonNode graph) => Digest(graph);

    /// <summary>The realized identity: the canonical graph plus its canonical overlay.</summary>
    public static string RealizedGraphDigest(string canonicalGraphDigest, JsonNode overlay)
    {
        var normalized = (JsonObject)overlay.DeepClone();
        var collated = Comparer<string>.Create(GraphCanonical.CompareCollated);
        if (normalized["providerBindings"] is JsonArray bindings)
            normalized["providerBindings"] = new JsonArray(bindings.OfType<JsonObject>()
                .OrderBy(item => item["slotId"]?.GetValue<string>(), collated)
                .Select(item => (JsonNode?)item.DeepClone()).ToArray());
        if (normalized["physicalCells"] is JsonArray cells)
            normalized["physicalCells"] = new JsonArray(cells.OfType<JsonObject>()
                .OrderBy(item => item["cellId"]?.GetValue<string>(), collated)
                .Select(item => (JsonNode?)item.DeepClone()).ToArray());
        if (normalized["physicalEdges"] is JsonArray edges)
            normalized["physicalEdges"] = new JsonArray(edges.OfType<JsonObject>()
                .OrderBy(item => item["edgeId"]?.GetValue<string>(), collated)
                .Select(item => (JsonNode?)item.DeepClone()).ToArray());
        return Digest(new JsonObject
        {
            ["canonicalGraphDigest"] = canonicalGraphDigest,
            ["overlay"] = normalized
        });
    }

    private static string Text(JsonObject source, string property) => source[property]?.GetValue<string>() ?? string.Empty;

    private static string Digest(JsonNode value)
    {
        var canonical = Canonical(value);
        return $"sha256:{Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(canonical.ToJsonString(new JsonSerializerOptions
        {
            WriteIndented = false,
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping
        })))).ToLowerInvariant()}";
    }

    private static JsonNode Canonical(JsonNode? value)
    {
        if (value is JsonArray array) return new JsonArray(array.Select(item => item is null ? null : Canonical(item)).ToArray());
        if (value is not JsonObject source) return value?.DeepClone() ?? JsonValue.Create((string?)null)!;
        var result = new JsonObject();
        foreach (var item in source.OrderBy(item => item.Key, StringComparer.Ordinal)) result[item.Key] = item.Value is null ? null : Canonical(item.Value);
        return result;
    }
}
