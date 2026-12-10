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

/// <summary>The host's generic provider operation: invoked with a bound provider
/// profile identity, the cell's input and what it is told of the cell (its
/// identity, the executing scenario's root input and the entering decomposition
/// input), it
/// answers a provider result envelope or a bare value.</summary>
public delegate ValueTask<JsonNode?> GraphProviderOperation(
    string providerProfileId,
    JsonNode? input,
    JsonObject context);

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
    JsonNode? RootInput = null,
    string? Altitude = null,
    string? AuthorityId = null)
{
    public async ValueTask<JsonNode?> InvokePhysicalEffectAsync(
        string requestedPrimitiveProfileId,
        Func<CancellationToken, ValueTask<JsonNode?>> effect,
        CancellationToken cancellationToken = default)
    {
        if (Altitude != "physical" || ProviderProfileId is null
            || !string.Equals(PrimitiveProfileId, requestedPrimitiveProfileId, StringComparison.Ordinal))
            throw new InvalidOperationException($"UNDECLARED_PHYSICAL_EFFECT: '{requestedPrimitiveProfileId}'");
        return await effect(cancellationToken);
    }
}

/// <summary>Target-native scheduler over immutable plan-v3/graph-v1 data and
/// plan-v4/graph-v2 data; graph-v2 dispatch authority is admitted by the shared
/// SEJ policy in the constructor, before any provider runs.</summary>
public sealed class SemanticExecutionGraphScheduler
{
    /// <summary>
    /// The declared bound on a branch outcome payload carried inside a
    /// settlement record. A larger payload is not embedded; the settlement
    /// carries its content digest and byte length instead.
    /// </summary>
    public const int SettlementOutcomePayloadByteBound = 16 * 1024;

    /// <summary>
    /// The declared bound on a payload carried inside an observed cell shape
    /// (admitted input, admitted outcome, exchange request or exchange
    /// response). A larger payload is not embedded; the shape carries its
    /// canonical digest and byte length instead. The observation authority
    /// declares the same bound and re-applies it at the channel seam.
    /// </summary>
    public const int ObservedPayloadByteBound = 4 * 1024;

    private sealed record Token(
        string CellId,
        JsonNode? Input,
        string? ParentExecutionId,
        string? ReturnExecutionId = null,
        string? IterationId = null,
        IReadOnlyList<string?>? ReturnIterationIds = null,
        IReadOnlyList<JsonNode?>? DecompositionInputs = null,
        JsonNode? EnteringInput = null,
        string? ReturnSourceCellId = null,
        // Graph-v2 activation identity. A broadcast activation key is shared by
        // every leg of one declared broadcast activation and by its downstream
        // tokens, so join settlements never mix separate activations of the
        // same static group. Only the direct leg token carries the admitted
        // dispatch authority and its declared branch ordinal.
        string? BroadcastActivationKey = null,
        string? DispatchAuthorityId = null,
        int BranchOrdinal = 0,
        long ActivationOrder = 0,
        // The provider activation whose declared port input this physical cell
        // consumes; it replaces the static-cell lookup used by graph-v1.
        string? ProviderActivationKey = null,
        // Graph-v1 cancellation: the recurrence authority whose edge the token
        // entered by, whose declared cancellationPolicy rules a cancellation
        // requested before it runs, and whether the token entered by a
        // declared cancellation route (it runs whatever is requested).
        string? RecurrenceAuthorityId = null,
        bool CancellationRouted = false,
        // Whether a return recorded EnteringInput, so a recorded JSON null is told apart
        // from none (conformance/suites/consumer-graph-execution.v1.json).
        bool HasEnteringInput = false);

    // Per-invocation graph-v2 state. Port input, broadcast ordinals and join
    // settlements are keyed by activation identity, never by a static cell id,
    // so repeated and nested activations cannot overwrite each other.
    private sealed class InvocationFrame
    {
        public Dictionary<string, int> Occurrences { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, JsonNode?> PortInputByProviderActivation { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, int> BroadcastActivationOrdinals { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, string> DispatchAuthorityByActivation { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, JsonObject> JoinSettlementStates { get; } = new(StringComparer.Ordinal);
        public HashSet<string> EnqueuedJoinActivations { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, (DateTimeOffset Wall, long Monotonic)> PendingTimings { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, int> ActiveBranchScopes { get; } = new(StringComparer.Ordinal);
        // The branch scopes that currently hold a maximumActiveBranches slot.
        // A scope is acquired by the first admitted start inside its leg and
        // released only when that leg's settlement contribution commits, so a
        // decomposed leg keeps its slot across every descendant token.
        public HashSet<string> HeldBranchScopes { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, int> RecurrenceCounts { get; } = new(StringComparer.Ordinal);
        public Dictionary<string, int> RecurrenceLimits { get; } = new(StringComparer.Ordinal);
        public Queue<Token> Ready { get; } = new();
        public List<PendingStart> Pending { get; } = [];
        public List<InFlightOperation> InFlight { get; } = [];
        public JsonArray CellTestimony { get; } = new();
        public JsonArray EdgeTestimony { get; } = new();
        public int LogicalOrder { get; set; }
        public long NextActivationOrder { get; set; }
        public GraphProviderOutcome? Terminal { get; set; }
    }

    // Everything before the provider call, resolved once by the coordinator.
    // An immediate outcome (fold, junction, descent, rejection) commits without
    // ever holding an effect permit; a provider start becomes an owned task.
    private sealed record PreparedCell(
        JsonObject Cell,
        string ExecutionId,
        string? Profile,
        JsonNode? ProviderInput,
        GraphProvider? Provider,
        GraphExecutionContext? Context,
        GraphProviderOutcome? Immediate)
    {
        public static PreparedCell FromImmediate(JsonObject cell, string executionId, GraphProviderOutcome outcome, string? profile) =>
            new(cell, executionId, profile, null, null, null, outcome);
    }

    private sealed record PendingStart(
        PreparedCell Prepared,
        Token Token,
        string? AuthorityId,
        DateTimeOffset StartedAt,
        long StartedMono,
        long StartSequence);

    private sealed record InFlightOperation(
        PendingStart Start,
        Task<GraphProviderOutcome> Operation);

    private readonly JsonObject graph;
    private readonly string graphId;
    private readonly string canonicalGraphDigest;
    private readonly string realizedGraphDigest;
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

    /// <summary>The admitted dispatch authorities when this scheduler owns a
    /// graph-v2 plan; the shared resolver's ruling is stored before any provider
    /// can run and is preserved for the invocation's bookkeeping.</summary>
    public JsonObject? DispatchAdmission { get; private init; }

    public SemanticExecutionGraphScheduler(
        JsonObject plan,
        IReadOnlyDictionary<string, GraphProvider> providers,
        GraphBindingProjector? projectBinding = null,
        Func<string, JsonNode?, CancellationToken, ValueTask<bool>>? admitContract = null,
        Action<JsonObject>? observationSink = null,
        Func<DateTimeOffset>? wallClock = null,
        Func<long>? monotonicClock = null)
    {
        var planType = plan["executionEmbodimentPlanType"]?.GetValue<string>();
        if (planType is not ("consumer-execution-embodiment-plan.v3" or "consumer-execution-embodiment-plan.v4"))
            throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        graph = plan["canonicalGraph"]?.AsObject() ?? throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        var graphType = graph["graphType"]?.GetValue<string>();
        var dispatchGraphV2 = graphType == "sda-semantic-execution-graph.v2";
        if (planType != (dispatchGraphV2 ? "consumer-execution-embodiment-plan.v4" : "consumer-execution-embodiment-plan.v3"))
            throw new InvalidOperationException(dispatchGraphV2 ? "GRAPH_SCHEDULER_REQUIRES_PLAN_V4" : "GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        if (graphType is not ("sda-semantic-execution-graph.v1" or "sda-semantic-execution-graph.v2"))
            throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        var overlay = plan["realizationOverlay"]?.AsObject() ?? throw new InvalidOperationException("GRAPH_SCHEDULER_REQUIRES_OVERLAY_V1");
        var digest = Digest(graph);
        if (plan["canonicalGraphDigest"]?.GetValue<string>() != digest || overlay["canonicalGraphDigest"]?.GetValue<string>() != digest)
            throw new InvalidOperationException("CANONICAL_TOPOLOGY_DIVERGENCE");
        // The structural validator admits the graph and its overlay before any
        // dispatch admission or provider runs, as in every kernel.
        var admission = new SemanticExecutionGraphValidator().Validate(graph, overlay);
        if (admission["disposition"]?.GetValue<string>() != "ADMITTED")
            throw new InvalidOperationException("GRAPH_SCHEDULER_ADMISSION_REJECTED: " + admission["findings"]!.ToJsonString());
        graphId = Text(graph, "graphId");
        canonicalGraphDigest = digest;
        realizedGraphDigest = RealizedGraphDigest(digest, overlay);
        if (dispatchGraphV2)
        {
            DispatchAdmission = AdmitDeclaredDispatch(plan);
            // The first admitted profile settles declared joins with the shared
            // all-required reducer. A graph declaring any other join policy is
            // refused here, before a provider can run.
            foreach (var group in graph["edgeGroups"]!.AsArray().OfType<JsonObject>())
                if (string.Equals(Text(group, "kind"), "join", StringComparison.Ordinal)
                    && !string.Equals(Text(group, "policy"), "all-required", StringComparison.Ordinal))
                    throw new InvalidOperationException("GRAPH_DISPATCH_JOIN_POLICY_UNSUPPORTED");
        }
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

    // Graph-v2 admission is the shared resolver's ruling, computed from host
    // facts before any provider can run. Missing or unadmitted execution
    // features and undeclared broadcast dispatch authorities refuse here;
    // dispatch declarations the shared policy rejects propagate as its refusal.
    private JsonObject AdmitDeclaredDispatch(JsonObject plan)
    {
        var requiredExecutionFeatures =
            (graph["requiredExecutionFeatures"] ?? plan["requiredExecutionFeatures"]) as JsonArray;
        if (requiredExecutionFeatures is null || requiredExecutionFeatures.Count == 0
            || requiredExecutionFeatures.Any(feature => feature is not JsonValue value
                || !value.TryGetValue<string>(out var name)
                || !GraphDispatchPolicy.AdmitsExecutionFeature(name)))
            throw new InvalidOperationException("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED");
        var readyArbitration = (graph["readyArbitration"] ?? plan["readyArbitration"])?.GetValue<string>();
        if (readyArbitration != "causal-activation-order.v1")
            throw new InvalidOperationException("READY_ARBITRATION_UNSUPPORTED");
        var dispatchAuthorities =
            (graph["dispatchAuthorities"] ?? plan["dispatchAuthorities"]) as JsonArray ?? new JsonArray();
        var declaredAuthorityIds = new HashSet<string>(StringComparer.Ordinal);
        foreach (var authority in dispatchAuthorities.OfType<JsonObject>())
            if (authority["dispatchAuthorityId"]?.GetValue<string>() is { Length: > 0 } authorityId)
                declaredAuthorityIds.Add(authorityId);
        foreach (var group in graph["edgeGroups"]!.AsArray().OfType<JsonObject>())
            if (string.Equals(Text(group, "kind"), "broadcast", StringComparison.Ordinal)
                && (group["dispatchAuthorityId"]?.GetValue<string>() is not { Length: > 0 } dispatchAuthorityId
                    || !declaredAuthorityIds.Contains(dispatchAuthorityId)))
                throw new InvalidOperationException("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED");
        return GraphDispatchPolicy.Admit(dispatchAuthorities, requiredExecutionFeatures);
    }

    public async ValueTask<JsonObject> ExecuteAsync(
        JsonNode? input,
        string? suppliedRootExecutionId = null,
        CancellationToken cancellationToken = default) =>
        DispatchAdmission is null
            ? await ExecuteSerialV1Async(input, suppliedRootExecutionId, cancellationToken)
            : await ExecuteConcurrentV2Async(input, suppliedRootExecutionId, cancellationToken);

    // Graph-v1's exact token loop, moved verbatim. Graph-v1 digests, testimony
    // order and observed path digests must remain byte-identical, so this body
    // never consults the dispatch admission.
    private async ValueTask<JsonObject> ExecuteSerialV1Async(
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
            var token = queue.Dequeue();
            // A cancellation requested before a token runs: a token that entered
            // by a recurrence follows its authority's declared cancellationPolicy
            // (route-cancelled settles the cell cancelled and follows its
            // cancellation route; complete-current runs the cell, then the run
            // ends cancelled); any other token cancels at once, as the token's
            // own cancellation. A token that entered by a cancellation route runs.
            var recurrenceAuthority = token.RecurrenceAuthorityId is { } recurrenceAuthorityId
                && recurrences.TryGetValue(recurrenceAuthorityId, out var declaredRecurrence) ? declaredRecurrence : null;
            var cancellationPolicy = recurrenceAuthority?["cancellationPolicy"] is JsonValue policyValue
                && policyValue.TryGetValue<string>(out var declaredPolicy) ? declaredPolicy : null;
            var cancellationRequested = !token.CancellationRouted && cancellationToken.IsCancellationRequested;
            if (cancellationRequested && cancellationPolicy is not ("route-cancelled" or "complete-current"))
                cancellationToken.ThrowIfCancellationRequested();
            var routeCancellation = cancellationRequested && cancellationPolicy == "route-cancelled";
            var completeThenCancel = cancellationRequested && cancellationPolicy == "complete-current";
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
            if (decompositions.TryGetValue(token.CellId, out var decomposition) && token.ReturnExecutionId is null && !routeCancellation)
            {
                if (!await Admit(Text(cell["input"]!.AsObject(), "contractId"), token.Input, cancellationToken))
                {
                    var rejected = new GraphProviderOutcome(token.Input?.DeepClone(), "INPUT_REJECTED", "rejected");
                    var rejectedEntry = new JsonObject
                    {
                        ["testimonyType"] = "cell-execution-testimony.v1",
                        ["graphId"] = graphId,
                        ["canonicalGraphDigest"] = canonicalGraphDigest,
                        ["realizedGraphDigest"] = realizedGraphDigest,
                        ["cellId"] = token.CellId,
                        ["cellAltitude"] = cell["altitude"]?.DeepClone(),
                        ["cellExecutionId"] = executionId,
                        ["rootExecutionId"] = rootExecutionId,
                        ["parentCellExecutionId"] = token.ParentExecutionId,
                        ["occurrenceId"] = executionId,
                        ["inputContractId"] = cell["input"]?["contractId"]?.DeepClone(),
                        ["inputDigest"] = Digest(token.Input),
                        ["executionAuthorityId"] = cell["execution"]?["authorityId"]?.DeepClone(),
                        ["authorityDigest"] = cell["execution"]?["authorityDigest"]?.DeepClone(),
                        ["outcomeVariant"] = rejected.OutcomeVariant,
                        ["outcomeContractId"] = cell["outcome"]?["contractId"]?.DeepClone(),
                        ["outcomeDigest"] = Digest(rejected.OutcomeValue),
                        ["disposition"] = rejected.Disposition,
                        ["selectedEdgeIds"] = new JsonArray(),
                        ["logicalOrder"] = logicalOrder++
                    };
                    AttachOutcomeClassification(rejectedEntry, cell, "INPUT_REJECTED");
                    AttachSemanticAddress(rejectedEntry, cell);
                    StampTiming(rejectedEntry, cellStartedAt, cellStartedMono);
                    cellTestimony.Add(rejectedEntry);
                    ObserveTestimony(rejectedEntry, cell, token.Input, rejected.OutcomeValue);
                    ObserveFailure(cell, executionId, rootExecutionId, rejected);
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
            if (routeCancellation)
                outcome = new GraphProviderOutcome(token.Input?.DeepClone(), "CANCELLED", "cancelled");
            else if (token.ReturnExecutionId is not null &&
                string.Equals(cell["execution"]?["authorityId"]?.GetValue<string>(), "operation:sda-authority-transformation-port.v1", StringComparison.Ordinal))
            {
                var enteringInput = token.HasEnteringInput ? token.EnteringInput?.DeepClone() : token.Input?.DeepClone();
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
                ["graphId"] = graphId,
                ["canonicalGraphDigest"] = canonicalGraphDigest,
                ["realizedGraphDigest"] = realizedGraphDigest,
                ["cellId"] = token.CellId,
                ["cellAltitude"] = cell["altitude"]?.DeepClone(),
                ["cellExecutionId"] = executionId,
                ["rootExecutionId"] = rootExecutionId,
                ["parentCellExecutionId"] = token.ParentExecutionId,
                ["occurrenceId"] = executionId,
                ["inputContractId"] = cell["input"]?["contractId"]?.DeepClone(),
                ["inputDigest"] = Digest(token.Input),
                ["executionAuthorityId"] = cell["execution"]?["authorityId"]?.DeepClone(),
                ["authorityDigest"] = cell["execution"]?["authorityDigest"]?.DeepClone(),
                ["outcomeVariant"] = outcome.OutcomeVariant,
                ["outcomeContractId"] = cell["outcome"]?["contractId"]?.DeepClone(),
                ["outcomeDigest"] = Digest(outcome.OutcomeValue),
                ["disposition"] = outcome.Disposition,
                ["selectedEdgeIds"] = new JsonArray(selected.Select(edge => (JsonNode?)edge["edgeId"]?.DeepClone()).ToArray()),
                ["logicalOrder"] = logicalOrder++
            };
            AttachProviderBinding(cellEntry, cell, profile);
            if (token.IterationId is not null) cellEntry["iterationId"] = token.IterationId;
            AttachOutcomeClassification(cellEntry, cell, outcome.OutcomeVariant!);
            AttachSemanticAddress(cellEntry, cell);
            AttachProviderEvidence(cellEntry, cell, outcome.OutcomeValue);
            StampTiming(cellEntry, cellStartedAt, cellStartedMono);
            cellTestimony.Add(cellEntry);
            ObserveTestimony(cellEntry, cell, token.Input, outcome.OutcomeValue);
            ObserveFailure(cell, executionId, rootExecutionId, outcome);
            if (routeCancellation && selected.Count == 0)
                throw new InvalidOperationException(
                    $"RECURRENCE_CANCELLATION_ROUTE_MISSING: '{token.RecurrenceAuthorityId}' from '{token.CellId}'.");
            if (completeThenCancel)
                return SerialResult(new GraphProviderOutcome(outcome.OutcomeValue?.DeepClone(), "CANCELLED", "cancelled"), cellTestimony, edgeTestimony);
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
                    try { edgeInput = await projectBinding(bindingAuthorityId, edgeInput, cancellationToken); }
                    catch (Exception error) { ObserveEdgeFailure(edge, executionId, rootExecutionId, error); throw; }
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
                    ["graphId"] = graphId,
                    ["canonicalGraphDigest"] = canonicalGraphDigest,
                    ["edgeId"] = Text(edge, "edgeId"),
                    ["edgeAuthorityDigest"] = edge["authorityDigest"]?.DeepClone(),
                    ["sourceCellExecutionId"] = executionId,
                    ["sourceOutcomeDigest"] = Digest(outcome.OutcomeValue),
                    ["destinationCellId"] = Text(edge["to"]!.AsObject(), "cellId"),
                    ["destinationPortId"] = edge["to"]!["portId"]?.DeepClone(),
                    ["admissionDisposition"] = admission,
                    ["logicalOrder"] = logicalOrder++
                };
                if (edge["groupId"] is not null) edgeEntry["groupId"] = edge["groupId"]!.DeepClone();
                // A projected edge names its binding authority and the digest of
                // the value it carries, as every target's testimony does.
                if (edge["bindingAuthorityId"] is JsonValue projected)
                {
                    edgeEntry["bindingAuthorityId"] = projected.DeepClone();
                    edgeEntry["bindingResultDigest"] = Digest(edgeInput);
                }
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
                    Text(edge, "kind") == "return" ? token.CellId : null,
                    RecurrenceAuthorityId: Text(edge, "kind") == "recurrence" ? Text(edge, "recurrenceAuthorityId") : null,
                    CancellationRouted: Text(edge, "kind") == "cancellation",
                    HasEnteringInput: Text(edge, "kind") == "return" && decompositionInputs.Count > 0));
            }
        }
        if (terminal is null) throw new InvalidOperationException("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME");
        return SerialResult(terminal, cellTestimony, edgeTestimony);
    }

    // The graph-v1 result: the terminal outcome, its testimony and the digest
    // of its observed path.
    private static JsonObject SerialResult(GraphProviderOutcome terminal, JsonArray cellTestimony, JsonArray edgeTestimony)
    {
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

    // A failed or rejected cell outcome is published as its own failure
    // testimony: the declared code and bounded message plus the cell identity,
    // so a lane-only consumer can explain the failure without the operator
    // surface. The cell's own testimony event is unchanged.
    private static bool IsFailureOutcome(GraphProviderOutcome outcome) =>
        string.Equals(outcome.Disposition, "failed", StringComparison.Ordinal)
        || string.Equals(outcome.Disposition, "rejected", StringComparison.Ordinal)
        || (outcome.OutcomeValue is JsonObject value
            && value["code"] is JsonValue code
            && code.TryGetValue<string>(out var codeText)
            && string.Equals(codeText, "CELL_EXECUTION_FAILED", StringComparison.Ordinal));

    private void ObserveFailure(
        JsonObject cell,
        string executionId,
        string rootExecutionId,
        GraphProviderOutcome outcome,
        string phase = "cell-execution")
    {
        if (observationSink is null || !IsFailureOutcome(outcome)) return;
        var value = outcome.OutcomeValue as JsonObject;
        var code = value?["code"]?.GetValue<string>()
            ?? outcome.OutcomeVariant
            ?? (string.Equals(outcome.Disposition, "failed", StringComparison.Ordinal)
                ? "CELL_EXECUTION_FAILED" : "ADMISSION_REJECTED");
        var message = value?["message"]?.GetValue<string>() ?? string.Empty;
        var scope = new JsonObject
        {
            ["cellId"] = Text(cell, "cellId"),
            ["cellAltitude"] = cell["altitude"]?.DeepClone(),
            ["cellExecutionId"] = executionId,
            ["rootExecutionId"] = rootExecutionId,
            ["semanticAddress"] = cell["semanticAddress"]?.DeepClone(),
            ["disposition"] = outcome.Disposition,
            ["outcomeVariant"] = outcome.OutcomeVariant
        };
        try { observationSink(GraphObservationFailures.Record(phase, code, message, scope)); }
        catch { /* Observation is not execution authority. */ }
    }

    private void ObserveEdgeFailure(JsonObject edge, string executionId, string rootExecutionId, Exception error)
    {
        if (observationSink is null) return;
        var scope = new JsonObject
        {
            ["edgeId"] = Text(edge, "edgeId"),
            ["cellExecutionId"] = executionId,
            ["rootExecutionId"] = rootExecutionId,
            ["sourceCellId"] = edge["from"]?["cellId"]?.DeepClone(),
            ["destinationCellId"] = edge["to"]?["cellId"]?.DeepClone()
        };
        try { observationSink(GraphObservationFailures.Record("edge-binding", GraphObservationFailures.CodeFrom(error.Message), error.Message, scope)); }
        catch { /* Observation is not execution authority. */ }
    }

    // Graph-v2 bounded concurrent dispatch. One owner loop serializes every
    // graph mutation: it starts exactly the operations the shared plan-dispatch
    // admits, awaits the next owned completion without awaiting any operation
    // inline, commits it here, enqueues its routed contribution and repeats.
    // Worker continuations never touch the ready queue, joins or testimony.
    private async ValueTask<JsonObject> ExecuteConcurrentV2Async(
        JsonNode? input,
        string? suppliedRootExecutionId,
        CancellationToken cancellationToken)
    {
        var rootExecutionId = string.IsNullOrWhiteSpace(suppliedRootExecutionId)
            ? $"execution:{graph["graphId"]!.GetValue<string>()}" : suppliedRootExecutionId;
        rootInput = input;
        var invocation = new InvocationFrame();
        invocation.Ready.Enqueue(new Token(graph["rootCellId"]!.GetValue<string>(), input?.DeepClone(), null));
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
            invocation.RecurrenceLimits[authorityId] = limit;
        }
        var declaredAuthorities = (graph["dispatchAuthorities"] as JsonArray ?? new JsonArray())
            .OfType<JsonObject>().ToList();
        var authorityById = declaredAuthorities.ToDictionary(
            authority => Text(authority, "dispatchAuthorityId"), authority => authority, StringComparer.Ordinal);
        var admissions = DispatchAdmission!["admissions"]!.AsArray().OfType<JsonObject>()
            .ToDictionary(item => item["dispatchAuthorityId"]!.GetValue<string>(), item => item, StringComparer.Ordinal);
        // Invocation-wide effect capacity is the admitted authority bound; a
        // graph with no declared authority falls back to its declared budget or
        // to the verified host ceiling.
        var effectCeiling = admissions.Count == 0
            ? graph["executionBudget"]?["maximumInFlightEffects"]?.GetValue<int>() ?? GraphDispatchPolicy.HostMaximumInFlightEffects
            : admissions.Values.Min(item => item["effectPermits"]!.GetValue<int>());
        // The declared deadline starts when the invocation enters admission. It
        // is a scheduling fact for plan-dispatch; it never cancels siblings.
        var deadlineAt = graph["executionBudget"]?["deadlineMs"]?.GetValue<int>() is { } deadlineMs
            ? monotonicClock() + (long)deadlineMs * Stopwatch.Frequency / 1000
            : long.MaxValue;
        bool DeadlineExpired() => monotonicClock() >= deadlineAt;
        long startSequence = 0;
        while (invocation.Ready.Count > 0 || invocation.Pending.Count > 0 || invocation.InFlight.Count > 0)
        {
            var cancelled = cancellationToken.IsCancellationRequested;
            var deadlineExpired = DeadlineExpired();
            if (cancelled || deadlineExpired)
            {
                // Stop starting: queued and unprocessed tokens are dropped, and
                // no sibling cancellation is requested. Started operations are
                // drained before this invocation returns.
                invocation.Ready.Clear();
                if (invocation.Pending.Count > 0)
                    StartPlannedOperations(invocation, declaredAuthorities, authorityById, admissions, effectCeiling, cancelled, deadlineExpired, cancellationToken);
                invocation.Pending.Clear();
                if (invocation.InFlight.Count == 0) break;
                await AwaitNextCompletionAsync(invocation, rootExecutionId, cancellationToken);
                continue;
            }
            if (invocation.Ready.Count > 0)
            {
                var token = invocation.Ready.Dequeue();
                await ProcessReadyTokenAsync(invocation, token, rootExecutionId, startSequence++, cancellationToken);
                continue;
            }
            if (invocation.Pending.Count > 0)
            {
                StartPlannedOperations(invocation, declaredAuthorities, authorityById, admissions, effectCeiling, cancelled: false, deadlineExpired: false, cancellationToken);
                if (invocation.InFlight.Count == 0) continue;
                // A queued leg can only progress when a started operation
                // settles, so ownership returns to the completion set.
                await AwaitNextCompletionAsync(invocation, rootExecutionId, cancellationToken);
                continue;
            }
            await AwaitNextCompletionAsync(invocation, rootExecutionId, cancellationToken);
        }
        if (cancellationToken.IsCancellationRequested)
            // Graph-v1 surfaces a cancelled command as OperationCanceledException.
            // The concurrent path drains every started operation first and then
            // raises the same exception shape; the deliberate difference is that
            // already-started sibling work is observed and committed first.
            cancellationToken.ThrowIfCancellationRequested();
        if (DeadlineExpired()) throw new InvalidOperationException("GRAPH_DISPATCH_DEADLINE_EXPIRED");
        var terminal = invocation.Terminal ?? throw new InvalidOperationException("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME");
        var pathCells = new JsonArray(invocation.CellTestimony.Select(item => item!.AsObject())
            .OrderBy(item => item["logicalOrder"]?.GetValue<int>() ?? 0)
            .Select(source => (JsonNode)new JsonObject
            {
                ["cellId"] = source["cellId"]!.DeepClone(), ["occurrenceId"] = source["occurrenceId"]!.DeepClone(), ["iterationId"] = source["iterationId"]?.DeepClone(),
                ["outcomeVariant"] = source["outcomeVariant"]!.DeepClone(), ["disposition"] = source["disposition"]!.DeepClone()
            }).ToArray());
        var pathEdges = new JsonArray(invocation.EdgeTestimony.Select(item => item!.AsObject())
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
            ["cellTestimony"] = invocation.CellTestimony,
            ["edgeTestimony"] = invocation.EdgeTestimony,
            ["observedPathDigest"] = Digest(new JsonObject { ["cells"] = pathCells, ["edges"] = pathEdges })
        };
    }

    // Resolves one ready token through the coordinator. Immediate work commits
    // inline; a provider start becomes a pending operation for the next plan.
    private async ValueTask ProcessReadyTokenAsync(
        InvocationFrame invocation,
        Token token,
        string rootExecutionId,
        long startSequence,
        CancellationToken cancellationToken)
    {
        if (!cells.TryGetValue(token.CellId, out var cell)) throw new InvalidOperationException($"UNEXPECTED_CELL_EXECUTED: '{token.CellId}'");
        var occurrence = invocation.Occurrences[token.CellId] = invocation.Occurrences.GetValueOrDefault(token.CellId) + 1;
        var executionId = token.ReturnExecutionId ?? $"{rootExecutionId}:{token.CellId}:{occurrence}";
        if (!parentExecutionIdByExecutionId.ContainsKey(executionId))
            parentExecutionIdByExecutionId[executionId] = token.ParentExecutionId;
        if (!cellIdByExecutionId.ContainsKey(executionId))
            cellIdByExecutionId[executionId] = token.CellId;
        if (token.ReturnExecutionId is null && Text(cell, "altitude") == "scenario")
            scenarioInputByExecutionId[executionId] = token.Input;
        var cellStartedAt = wallClock();
        var cellStartedMono = monotonicClock();
        if (token.ReturnExecutionId is not null && invocation.PendingTimings.Remove(executionId, out var entered))
            (cellStartedAt, cellStartedMono) = entered;
        if (decompositions.TryGetValue(token.CellId, out var decomposition) && token.ReturnExecutionId is null)
        {
            if (!await Admit(Text(cell["input"]!.AsObject(), "contractId"), token.Input, cancellationToken))
            {
                var rejected = new GraphProviderOutcome(token.Input?.DeepClone(), "INPUT_REJECTED", "rejected");
                var rejectedEntry = new JsonObject
                {
                    ["testimonyType"] = "cell-execution-testimony.v1",
                    ["graphId"] = graphId,
                    ["canonicalGraphDigest"] = canonicalGraphDigest,
                    ["realizedGraphDigest"] = realizedGraphDigest,
                    ["cellId"] = token.CellId,
                    ["cellAltitude"] = cell["altitude"]?.DeepClone(),
                    ["cellExecutionId"] = executionId,
                    ["rootExecutionId"] = rootExecutionId,
                    ["parentCellExecutionId"] = token.ParentExecutionId,
                    ["occurrenceId"] = executionId,
                    ["inputContractId"] = cell["input"]?["contractId"]?.DeepClone(),
                    ["inputDigest"] = Digest(token.Input),
                    ["executionAuthorityId"] = cell["execution"]?["authorityId"]?.DeepClone(),
                    ["authorityDigest"] = cell["execution"]?["authorityDigest"]?.DeepClone(),
                    ["outcomeVariant"] = rejected.OutcomeVariant,
                    ["outcomeContractId"] = cell["outcome"]?["contractId"]?.DeepClone(),
                    ["outcomeDigest"] = Digest(rejected.OutcomeValue),
                    ["disposition"] = rejected.Disposition,
                    ["selectedEdgeIds"] = new JsonArray(),
                    ["logicalOrder"] = invocation.LogicalOrder++
                };
                AttachOutcomeClassification(rejectedEntry, cell, "INPUT_REJECTED");
                AttachSemanticAddress(rejectedEntry, cell);
                StampTiming(rejectedEntry, cellStartedAt, cellStartedMono);
                invocation.CellTestimony.Add(rejectedEntry);
                ObserveTestimony(rejectedEntry, cell, token.Input, rejected.OutcomeValue);
                ObserveFailure(cell, executionId, rootExecutionId, rejected);
                invocation.Terminal = rejected;
                return;
            }
            foreach (var entry in decomposition["entryCellIds"]!.AsArray().Select(item => item!.GetValue<string>()).Order())
                invocation.Ready.Enqueue(new Token(
                    entry,
                    token.Input?.DeepClone(),
                    executionId,
                    IterationId: token.IterationId,
                    ReturnIterationIds: (token.ReturnIterationIds ?? Array.Empty<string?>())
                        .Append(token.IterationId).ToArray(),
                    DecompositionInputs: (token.DecompositionInputs ?? Array.Empty<JsonNode?>())
                        .Append(token.Input?.DeepClone()).ToArray(),
                    // The branch scope identity descends with the entry tokens so
                    // the leg stays one admitted unit: its descendants are planned
                    // under the same authority, activation and branch ordinal, and
                    // only the leg's settlement releases the slot.
                    BroadcastActivationKey: token.BroadcastActivationKey,
                    DispatchAuthorityId: token.DispatchAuthorityId,
                    BranchOrdinal: token.BranchOrdinal,
                    ActivationOrder: token.ActivationOrder));
            invocation.PendingTimings[executionId] = (cellStartedAt, cellStartedMono);
            return;
        }
        PreparedCell prepared;
        if (token.ReturnExecutionId is not null &&
            string.Equals(cell["execution"]?["authorityId"]?.GetValue<string>(), "operation:sda-authority-transformation-port.v1", StringComparison.Ordinal))
        {
            var enteringInput = token.HasEnteringInput ? token.EnteringInput?.DeepClone() : token.Input?.DeepClone();
            prepared = await PrepareCellAsync(
                cell,
                enteringInput,
                enteringInput,
                executionId,
                rootExecutionId!,
                ScenarioRootInput(Text(cell, "cellId"), token.ParentExecutionId),
                token.ProviderActivationKey,
                invocation,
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
            prepared = PreparedCell.FromImmediate(
                cell, executionId,
                descentOutcome ?? new GraphProviderOutcome(token.Input?.DeepClone(), Variant(token.Input, cell)), null);
        }
        else if (!await Admit(Text(cell["input"]!.AsObject(), "contractId"), token.Input, cancellationToken))
            prepared = PreparedCell.FromImmediate(
                cell, executionId, new GraphProviderOutcome(token.Input?.DeepClone(), "INPUT_REJECTED", "rejected"), null);
        else
            prepared = await PrepareCellAsync(
                cell,
                token.Input,
                token.DecompositionInputs?.LastOrDefault(),
                executionId,
                rootExecutionId!,
                string.Equals(Text(cell, "altitude"), "scenario", StringComparison.Ordinal) && token.ReturnExecutionId is null
                    ? token.Input : ScenarioRootInput(Text(cell, "cellId"), token.ParentExecutionId),
                token.ProviderActivationKey,
                invocation,
                cancellationToken);
        if (prepared.Immediate is not null)
        {
            await CommitCellAsync(
                invocation, token, cell, executionId, rootExecutionId, prepared.Immediate, prepared.Profile,
                cellStartedAt, cellStartedMono, cancellationToken);
            return;
        }
        invocation.Pending.Add(new PendingStart(prepared, token, token.DispatchAuthorityId, cellStartedAt, cellStartedMono, startSequence));
    }

    // The shared plan-dispatch entry is authoritative for every declared
    // broadcast leg: this method builds the eligible descriptors in the
    // group's declared edgeIds order and starts exactly what it returns.
    private void StartPlannedOperations(
        InvocationFrame invocation,
        IReadOnlyList<JsonObject> declaredAuthorities,
        IReadOnlyDictionary<string, JsonObject> authorityById,
        IReadOnlyDictionary<string, JsonObject> admissions,
        int effectCeiling,
        bool cancelled,
        bool deadlineExpired,
        CancellationToken cancellationToken)
    {
        if (cancelled || deadlineExpired) return;
        // A pending operation whose leg already holds its branch scope is a
        // descendant of a running leg: the slot is already charged, so it
        // starts directly under the invocation-wide effect ceiling and never
        // competes for another branch permit.
        for (var index = 0; index < invocation.Pending.Count && invocation.InFlight.Count < effectCeiling; )
        {
            var pending = invocation.Pending[index];
            if (BranchScopeKey(pending.Token) is not { } heldKey || !invocation.HeldBranchScopes.Contains(heldKey))
            {
                index++;
                continue;
            }
            invocation.Pending.RemoveAt(index);
            StartPending(invocation, pending, cancellationToken);
        }
        foreach (var authority in declaredAuthorities)
        {
            var authorityId = Text(authority, "dispatchAuthorityId");
            // One descriptor per leg that does not yet hold its scope: the
            // leg's first pending operation is its entry into the plan. The
            // declared order stays causal: activation order, then branch
            // ordinal, then the order each operation became ready.
            var ready = invocation.Pending
                .Where(item => item.AuthorityId == authorityId
                    && (BranchScopeKey(item.Token) is not { } key || !invocation.HeldBranchScopes.Contains(key)))
                .GroupBy(item => BranchScopeKey(item.Token) ?? item.Prepared.ExecutionId, StringComparer.Ordinal)
                .Select(group => group.OrderBy(item => item.StartSequence).First())
                .OrderBy(item => item.Token.ActivationOrder).ThenBy(item => item.Token.BranchOrdinal).ToList();
            if (ready.Count == 0) continue;
            var descriptors = new JsonArray(ready.Select(item => (JsonNode)new JsonObject
            {
                ["branchId"] = item.Token.CellId,
                ["activationId"] = item.Token.BroadcastActivationKey,
                ["occurrenceId"] = item.Prepared.ExecutionId
            }).ToArray());
            var activeCount = invocation.ActiveBranchScopes.GetValueOrDefault(authorityId);
            var plan = GraphDispatchPolicy.Plan(
                authorityById[authorityId],
                descriptors,
                activeCount,
                admissions[authorityId]["capacity"]!.GetValue<int>() - activeCount,
                effectCeiling - invocation.InFlight.Count,
                cancelled,
                deadlineExpired);
            var byOccurrence = ready.ToDictionary(item => item.Prepared.ExecutionId, StringComparer.Ordinal);
            foreach (var descriptor in plan["start"]!.AsArray().OfType<JsonObject>())
            {
                var occurrenceId = descriptor["occurrenceId"]!.GetValue<string>();
                if (!byOccurrence.Remove(occurrenceId, out var pending))
                    throw new InvalidOperationException($"GRAPH_DISPATCH_PLAN_DESCRIPTOR_DIVERGENCE: '{occurrenceId}'");
                invocation.Pending.Remove(pending);
                StartPending(invocation, pending, cancellationToken);
            }
        }
        // Ordinary (non-broadcast) cells have no dispatch authority to plan
        // against; the invocation-wide admitted effect ceiling still bounds
        // them. The first profile does not arbitrate ordinary cells against
        // declared broadcast legs.
        for (var index = 0; index < invocation.Pending.Count && invocation.InFlight.Count < effectCeiling; )
        {
            if (invocation.Pending[index].AuthorityId is not null) { index++; continue; }
            var pending = invocation.Pending[index];
            invocation.Pending.RemoveAt(index);
            StartPending(invocation, pending, cancellationToken);
        }
    }

    // The branch scope identity a token carries: authority, broadcast
    // activation and declared branch ordinal. Descendant tokens inherit it
    // through decomposition and routing, so a leg is linked by its scope key,
    // never by a cell id. A token without an authority is not leg work.
    private static string? BranchScopeKey(Token token) =>
        token.DispatchAuthorityId is { } authorityId
            ? $"{authorityId}|{token.BroadcastActivationKey}|{token.BranchOrdinal}"
            : null;

    private void StartPending(InvocationFrame invocation, PendingStart pending, CancellationToken cancellationToken)
    {
        // The first start inside a leg admits and charges its branch scope;
        // every later descendant start in the same leg rides the held slot.
        if (pending.AuthorityId is { } authorityId && BranchScopeKey(pending.Token) is { } scopeKey
            && invocation.HeldBranchScopes.Add(scopeKey))
            invocation.ActiveBranchScopes[authorityId] = invocation.ActiveBranchScopes.GetValueOrDefault(authorityId) + 1;
        invocation.InFlight.Add(new InFlightOperation(pending, StartCell(pending.Prepared, cancellationToken)));
    }

    // The routed settlement contribution has committed; the leg that owns the
    // inherited branch scope releases its slot. Idempotent: duplicate
    // settlements and already-released scopes commit nothing further.
    private static void ReleaseBranchScope(InvocationFrame invocation, Token token)
    {
        if (BranchScopeKey(token) is not { } scopeKey || !invocation.HeldBranchScopes.Remove(scopeKey)) return;
        if (token.DispatchAuthorityId is { } authorityId)
            invocation.ActiveBranchScopes[authorityId] = invocation.ActiveBranchScopes.GetValueOrDefault(authorityId) - 1;
    }

    private async ValueTask AwaitNextCompletionAsync(
        InvocationFrame invocation,
        string rootExecutionId,
        CancellationToken cancellationToken)
    {
        await Task.WhenAny(invocation.InFlight.Select(item => item.Operation).ToArray());
        var completed = invocation.InFlight.Where(item => item.Operation.IsCompleted)
            .OrderBy(item => item.Start.StartSequence).ToList();
        foreach (var item in completed)
        {
            invocation.InFlight.Remove(item);
            var outcome = await item.Operation;
            await CommitCellAsync(
                invocation, item.Start.Token, item.Start.Prepared.Cell, item.Start.Prepared.ExecutionId,
                rootExecutionId, outcome, item.Start.Prepared.Profile,
                item.Start.StartedAt, item.Start.StartedMono, cancellationToken);
            // The branch scope is not released here: only the leg's routed
            // settlement contribution releases it, so a decomposed leg keeps
            // its slot across descendant operations.
        }
    }

    // Post-provider work for graph-v2, committed only on the coordinator: outcome
    // admission, variant, testimony, edge selection/routing, join reduction and
    // downstream enqueue.
    private async ValueTask CommitCellAsync(
        InvocationFrame invocation,
        Token token,
        JsonObject cell,
        string executionId,
        string rootExecutionId,
        GraphProviderOutcome outcome,
        string? profile,
        DateTimeOffset cellStartedAt,
        long cellStartedMono,
        CancellationToken cancellationToken)
    {
        outcome = outcome with { OutcomeVariant = outcome.OutcomeVariant ?? Variant(outcome.OutcomeValue, cell) };
        if (string.Equals(outcome.Disposition, "completed", StringComparison.Ordinal) &&
            !await Admit(Text(cell["outcome"]!.AsObject(), "contractId"), outcome.OutcomeValue, cancellationToken))
            outcome = new GraphProviderOutcome(outcome.OutcomeValue?.DeepClone(), "OUTCOME_REJECTED", "rejected");
        if (Text(cell, "altitude") == "provider" && token.ParentExecutionId is not null)
            providerOutcomeByParentExecution[token.ParentExecutionId] = outcome;
        var selected = SelectEdges(token.CellId, outcome.OutcomeVariant!, outcome.Disposition, invocation.RecurrenceCounts, invocation.RecurrenceLimits);
        // Every edge of one broadcast group selected by this commit shares one
        // activation identity, so the whole group is one activation and its legs
        // converge on one join scope.
        var broadcastActivations = new Dictionary<string, (string Key, string AuthorityId, long Order)>(StringComparer.Ordinal);
        var cellEntry = new JsonObject
        {
            ["testimonyType"] = "cell-execution-testimony.v1",
            ["graphId"] = graphId,
            ["canonicalGraphDigest"] = canonicalGraphDigest,
            ["realizedGraphDigest"] = realizedGraphDigest,
            ["cellId"] = token.CellId,
            ["cellAltitude"] = cell["altitude"]?.DeepClone(),
            ["cellExecutionId"] = executionId,
            ["rootExecutionId"] = rootExecutionId,
            ["parentCellExecutionId"] = token.ParentExecutionId,
            ["occurrenceId"] = executionId,
            ["inputContractId"] = cell["input"]?["contractId"]?.DeepClone(),
            ["inputDigest"] = Digest(token.Input),
            ["executionAuthorityId"] = cell["execution"]?["authorityId"]?.DeepClone(),
            ["authorityDigest"] = cell["execution"]?["authorityDigest"]?.DeepClone(),
            ["outcomeVariant"] = outcome.OutcomeVariant,
            ["outcomeContractId"] = cell["outcome"]?["contractId"]?.DeepClone(),
            ["outcomeDigest"] = Digest(outcome.OutcomeValue),
            ["disposition"] = outcome.Disposition,
            ["selectedEdgeIds"] = new JsonArray(selected.Select(edge => (JsonNode?)edge["edgeId"]?.DeepClone()).ToArray()),
            ["logicalOrder"] = invocation.LogicalOrder++
        };
        AttachProviderBinding(cellEntry, cell, profile);
        if (token.IterationId is not null) cellEntry["iterationId"] = token.IterationId;
        AttachOutcomeClassification(cellEntry, cell, outcome.OutcomeVariant!);
        AttachSemanticAddress(cellEntry, cell);
        AttachProviderEvidence(cellEntry, cell, outcome.OutcomeValue);
        StampTiming(cellEntry, cellStartedAt, cellStartedMono);
        invocation.CellTestimony.Add(cellEntry);
        ObserveTestimony(cellEntry, cell, token.Input, outcome.OutcomeValue);
        ObserveFailure(cell, executionId, rootExecutionId, outcome);
        if (selected.Count == 0)
        {
            invocation.Terminal = outcome;
            return;
        }
        foreach (var edge in selected)
        {
            var edgeStartedAt = wallClock();
            var edgeStartedMono = monotonicClock();
            var edgeIterationId = Text(edge, "kind") == "recurrence"
                ? $"iteration:{Text(edge, "recurrenceAuthorityId")}:{invocation.RecurrenceCounts[Text(edge, "recurrenceAuthorityId")]}"
                : token.IterationId;
            if (edge["joinSlotId"] is JsonValue joinSlotId)
            {
                CommitJoinEdge(invocation, token, edge, cell, joinSlotId.GetValue<string>(), outcome, executionId, edgeIterationId, edgeStartedAt, edgeStartedMono, cancellationToken);
                continue;
            }
            JsonNode? edgeInput = outcome.OutcomeValue?.DeepClone();
            if (edge["bindingAuthorityId"] is JsonValue bindingValue)
            {
                var bindingAuthorityId = bindingValue.GetValue<string>();
                if (projectBinding is null) throw new InvalidOperationException($"UNDECLARED_EDGE_BINDING_MECHANIC: '{bindingAuthorityId}'");
                try { edgeInput = await projectBinding(bindingAuthorityId, edgeInput, cancellationToken); }
                catch (Exception error) { ObserveEdgeFailure(edge, executionId, rootExecutionId, error); throw; }
            }
            RecordEdgeTestimony(invocation, edge, executionId, outcome.OutcomeValue, "admitted", edgeIterationId, edgeStartedAt, edgeStartedMono);
            var destination = Text(edge["to"]!.AsObject(), "cellId");
            var destinationCell = cells[destination];
            var returnExecutionId = Text(edge, "kind") == "return"
                ? token.ParentExecutionId ?? $"{rootExecutionId}:{destination}:1" : null;
            var iterationId = Text(edge, "kind") == "recurrence"
                ? $"iteration:{Text(edge, "recurrenceAuthorityId")}:{invocation.RecurrenceCounts[Text(edge, "recurrenceAuthorityId")]}"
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
            // Descendant tokens (sequence and return paths inside a leg) keep
            // the token's branch scope identity until the leg settles; a
            // declared broadcast edge mints the next activation's identity.
            var broadcastActivationKey = token.BroadcastActivationKey;
            string? dispatchAuthorityId = token.DispatchAuthorityId;
            var branchOrdinal = token.BranchOrdinal;
            long activationOrder = token.ActivationOrder;
            if (edge["groupId"] is JsonValue groupValue
                && groups.TryGetValue(groupValue.GetValue<string>(), out var group)
                && string.Equals(Text(group, "kind"), "broadcast", StringComparison.Ordinal))
            {
                var groupId = groupValue.GetValue<string>();
                if (!broadcastActivations.TryGetValue(groupId, out var activation))
                {
                    var ordinal = invocation.BroadcastActivationOrdinals.GetValueOrDefault(groupId);
                    invocation.BroadcastActivationOrdinals[groupId] = ordinal + 1;
                    activation = ($"{groupId}#{ordinal}", Text(group, "dispatchAuthorityId"), invocation.NextActivationOrder++);
                    invocation.DispatchAuthorityByActivation[activation.Key] = activation.AuthorityId;
                    broadcastActivations[groupId] = activation;
                }
                broadcastActivationKey = activation.Key;
                dispatchAuthorityId = activation.AuthorityId;
                branchOrdinal = BroadcastBranchOrdinal(group, Text(edge, "edgeId"));
                activationOrder = activation.Order;
            }
            var providerActivationKey = string.Equals(Text(cell, "altitude"), "provider", StringComparison.Ordinal)
                && string.Equals(Text(destinationCell, "altitude"), "physical", StringComparison.Ordinal)
                ? executionId : null;
            invocation.Ready.Enqueue(new Token(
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
                Text(edge, "kind") == "return" ? token.CellId : null,
                broadcastActivationKey,
                dispatchAuthorityId,
                branchOrdinal,
                activationOrder,
                providerActivationKey,
                HasEnteringInput: Text(edge, "kind") == "return" && decompositionInputs.Count > 0));
        }
    }

    // A completion routed on an edge carrying joinSlotId is one terminal branch
    // settlement. The shared reduce-completion entry owns slot bookkeeping and
    // the join ruling; this adapter only supplies the fact and acts on the
    // returned route. An exact duplicate commits nothing further.
    private void CommitJoinEdge(
        InvocationFrame invocation,
        Token token,
        JsonObject edge,
        JsonObject cell,
        string slotId,
        GraphProviderOutcome outcome,
        string executionId,
        string? edgeIterationId,
        DateTimeOffset startedAt,
        long startedMono,
        CancellationToken cancellationToken)
    {
        var joinGroupId = Text(edge, "groupId");
        if (!groups.TryGetValue(joinGroupId, out var joinAuthority))
            throw new InvalidOperationException($"GRAPH_DISPATCH_JOIN_GROUP_MISSING: '{joinGroupId}'");
        var authorityId = token.DispatchAuthorityId
            ?? (token.BroadcastActivationKey is { } activation ? invocation.DispatchAuthorityByActivation.GetValueOrDefault(activation) : null)
            ?? throw new InvalidOperationException("GRAPH_DISPATCH_JOIN_WITHOUT_AUTHORITY");
        var dispatchAuthority = graph["dispatchAuthorities"]!.AsArray().OfType<JsonObject>()
            .FirstOrDefault(item => Text(item, "dispatchAuthorityId") == authorityId)
            ?? throw new InvalidOperationException($"GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '{authorityId}'");
        var activationKey = token.BroadcastActivationKey ?? executionId;
        var joinKey = $"{joinGroupId}:{activationKey}";
        if (!invocation.JoinSettlementStates.TryGetValue(joinKey, out var state))
            state = InitialJoinState(joinAuthority);
        var completion = new JsonObject
        {
            ["occurrenceId"] = executionId,
            ["branchId"] = slotId,
            ["slotId"] = slotId,
            ["disposition"] = outcome.Disposition,
            ["terminal"] = true,
            ["afterCancellation"] = cancellationToken.IsCancellationRequested,
            // The settled branch's admitted outcome envelope travels with the
            // metadata so the declared join can project the branch outcomes into
            // the capability's outcome contract. It is size-bounded: an envelope
            // over the bound is referenced by digest and byte length instead.
            ["outcomeEnvelope"] = SettlementOutcomeEnvelope(cell, outcome)
        };
        var reduced = GraphDispatchPolicy.Reduce(dispatchAuthority, joinAuthority, completion, state);
        var status = reduced["status"]!.GetValue<string>();
        // The leg's settlement contribution has reached the convergence
        // boundary, so the leg releases its branch scope here. Link by the
        // inherited branch scope key (authority, activation, branch ordinal),
        // never by cell id: a decomposed leg's contributor is a descendant.
        // The release is synchronous inside this commit: no new leg can be
        // planned until the whole contribution is recorded below.
        ReleaseBranchScope(invocation, token);
        if (status == "IGNORED") return;
        invocation.JoinSettlementStates[joinKey] = reduced["state"]!.AsObject();
        var admission = "buffered";
        if (status == "SETTLED" && reduced["join"] is JsonObject join && join["status"]!.GetValue<string>() == "ADMITTED")
        {
            admission = "admitted";
            // One join activation enqueues its declared join cell exactly once,
            // even when two settlements become complete in the same reduction.
            if (invocation.EnqueuedJoinActivations.Add(joinKey))
                invocation.Ready.Enqueue(new Token(
                    join["joinCellId"]!.GetValue<string>(),
                    join["settlements"]!.DeepClone(),
                    token.ParentExecutionId,
                    IterationId: token.IterationId,
                    BroadcastActivationKey: token.BroadcastActivationKey));
        }
        RecordEdgeTestimony(invocation, edge, executionId, outcome.OutcomeValue, admission, edgeIterationId, startedAt, startedMono);
    }

    private static JsonObject InitialJoinState(JsonObject joinAuthority)
    {
        var settlements = new JsonObject();
        foreach (var slot in (joinAuthority["requiredSlotIds"] as JsonArray) ?? new JsonArray())
            settlements[slot!.GetValue<string>()] = null;
        return new JsonObject { ["settlements"] = settlements };
    }

    // The branch's admitted outcome envelope: the declared outcome contract of
    // the settling cell and the value the kernel admitted against it. The
    // envelope is content-bounded; over the bound the payload is referenced by
    // canonical digest and byte length so no settlement record grows with a
    // provider body.
    public static JsonObject SettlementOutcomeEnvelope(JsonObject cell, GraphProviderOutcome outcome)
    {
        var contractId = cell["outcome"]?["contractId"]?.DeepClone();
        var payload = outcome.OutcomeValue?.DeepClone();
        var encoded = payload?.ToJsonString(new JsonSerializerOptions
        {
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
            WriteIndented = false
        });
        var byteLength = encoded is null ? 0 : Encoding.UTF8.GetByteCount(encoded);
        if (byteLength > SettlementOutcomePayloadByteBound)
            return new JsonObject
            {
                ["contractId"] = contractId,
                ["payloadRef"] = new JsonObject
                {
                    ["digest"] = Digest(payload!),
                    ["byteLength"] = byteLength
                }
            };
        return new JsonObject
        {
            ["contractId"] = contractId,
            ["payload"] = payload
        };
    }

    /// <summary>
    /// The observed shape of an admitted value: its declared contract and the
    /// payload, or over the declared bound only the canonical digest and byte
    /// length of the payload. The same rule as the settlement envelope, at the
    /// smaller observation bound.
    /// </summary>
    public static JsonObject ObservedShape(JsonNode? contractId, JsonNode? payload)
    {
        var encoded = payload?.ToJsonString(new JsonSerializerOptions
        {
            Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
            WriteIndented = false
        });
        var byteLength = encoded is null ? 0 : Encoding.UTF8.GetByteCount(encoded);
        if (byteLength > ObservedPayloadByteBound)
            return new JsonObject
            {
                ["contractId"] = contractId?.DeepClone(),
                ["payloadRef"] = new JsonObject
                {
                    ["digest"] = Digest(payload!),
                    ["byteLength"] = byteLength
                }
            };
        return new JsonObject
        {
            ["contractId"] = contractId?.DeepClone(),
            ["payload"] = payload?.DeepClone()
        };
    }

    // The admitted input and admitted outcome shapes travel the observation
    // channel, never the bounded testimony document: they are declared
    // observation evidence under the telemetry authority's shape fields, while
    // the testimony schema declares no shape member. The sink receives its own
    // copy so the returned testimony stays schema-conformant.
    private void ObserveTestimony(JsonObject testimony, JsonObject cell, JsonNode? input, JsonNode? outcome)
    {
        if (observationSink is null) return;
        var observedEntry = (JsonObject)testimony.DeepClone();
        AttachShapes(observedEntry, cell, input, outcome);
        observationSink(observedEntry);
    }

    // The admitted input and admitted outcome shapes of one observed testimony
    // copy. The shape names are declared observation authority; the scheduler
    // only emits them from the cell's own declared contracts and the values it
    // admitted. A provider or physical value is projected to the redacted
    // evidence the lane already publishes (declared scalar evidence plus the
    // port's exchange shapes); raw effect payload members never enter a shape,
    // whichever cell the value reached.
    private static void AttachShapes(JsonObject testimony, JsonObject cell, JsonNode? input, JsonNode? outcome)
    {
        testimony["inputShape"] = ObservedShape(cell["input"]?["contractId"], SafeShapePayload(cell, input));
        testimony["outcomeShape"] = ObservedShape(cell["outcome"]?["contractId"], SafeShapePayload(cell, outcome));
    }

    private static JsonNode? SafeShapePayload(JsonObject cell, JsonNode? value)
    {
        if (value is not JsonObject source) return value;
        var altitude = cell["altitude"]?.GetValue<string>();
        // A provider/physical value is projected by altitude; any other
        // altitude whose value carries the declared effect-evidence markers is
        // projected too, so a raw effect body can never ride a shape.
        var effectEvidence = ProviderEvidenceFields.Any(field => source.ContainsKey(field));
        if (altitude is not ("provider" or "physical") && !effectEvidence) return value;
        var projected = new JsonObject();
        if (source["contractId"] is not null) projected["contractId"] = source["contractId"]!.DeepClone();
        if (source["disposition"] is not null) projected["disposition"] = source["disposition"]!.DeepClone();
        foreach (var field in ProviderEvidenceFields)
            if (source[field] is not null) projected[field] = source[field]!.DeepClone();
        if (source["httpStatus"] is JsonValue statusValue && statusValue.TryGetValue<int>(out var httpStatus))
            projected["httpStatus"] = httpStatus;
        return projected;
    }

    private static int BroadcastBranchOrdinal(JsonObject group, string edgeId)
    {
        var declared = (group["edgeIds"] as JsonArray) ?? new JsonArray();
        for (var index = 0; index < declared.Count; index++)
            if (declared[index]!.GetValue<string>() == edgeId) return index;
        throw new InvalidOperationException($"GRAPH_DISPATCH_BROADCAST_EDGE_UNDECLARED: '{edgeId}'");
    }

    private void RecordEdgeTestimony(
        InvocationFrame invocation,
        JsonObject edge,
        string sourceExecutionId,
        JsonNode? sourceOutcome,
        string admission,
        string? iterationId,
        DateTimeOffset startedAt,
        long startedMono)
    {
        var edgeEntry = new JsonObject
        {
            ["testimonyType"] = "edge-execution-testimony.v1",
            ["graphId"] = graphId,
            ["canonicalGraphDigest"] = canonicalGraphDigest,
            ["edgeId"] = Text(edge, "edgeId"),
            ["edgeAuthorityDigest"] = edge["authorityDigest"]?.DeepClone(),
            ["sourceCellExecutionId"] = sourceExecutionId,
            ["sourceOutcomeDigest"] = Digest(sourceOutcome),
            ["destinationCellId"] = Text(edge["to"]!.AsObject(), "cellId"),
            ["destinationPortId"] = edge["to"]!["portId"]?.DeepClone(),
            ["admissionDisposition"] = admission,
            ["logicalOrder"] = invocation.LogicalOrder++
        };
        if (edge["groupId"] is not null) edgeEntry["groupId"] = edge["groupId"]!.DeepClone();
        if (iterationId is not null) edgeEntry["iterationId"] = iterationId;
        var targetAddress = Text(cells[Text(edge["to"]!.AsObject(), "cellId")], "semanticAddress");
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
        StampTiming(edgeEntry, startedAt, startedMono);
        invocation.EdgeTestimony.Add(edgeEntry);
        observationSink?.Invoke(edgeEntry);
    }

    // Graph-v1's provider path. It is the graph-v2 Prepare/Start split composed
    // inline, so both paths share one implementation of binding resolution,
    // declared port input, context construction and exception conversion.
    private async ValueTask<(GraphProviderOutcome Outcome, string? Profile)> ExecuteCellAsync(
        JsonObject cell,
        JsonNode? input,
        JsonNode? decompositionInput,
        string executionId,
        string rootExecutionId,
        JsonNode? scenarioRoot,
        CancellationToken cancellationToken)
    {
        var prepared = await PrepareCellAsync(cell, input, decompositionInput, executionId, rootExecutionId, scenarioRoot, null, null, cancellationToken);
        if (prepared.Immediate is not null) return (prepared.Immediate, prepared.Profile);
        var raw = await StartCell(prepared, cancellationToken);
        return (raw with { OutcomeVariant = raw.OutcomeVariant ?? Variant(raw.OutcomeValue, cell) }, prepared.Profile);
    }

    // Everything before the provider call: fold, junction, binding resolution,
    // declared port-input write and provider-input read. A graph-v2 frame keys
    // port input by provider activation; graph-v1 keeps its static-cell map.
    private async ValueTask<PreparedCell> PrepareCellAsync(
        JsonObject cell,
        JsonNode? input,
        JsonNode? decompositionInput,
        string executionId,
        string rootExecutionId,
        JsonNode? scenarioRoot,
        string? providerActivationKey,
        InvocationFrame? frame,
        CancellationToken cancellationToken)
    {
        var execution = cell["execution"]!.AsObject();
        // Kernel-native `for-each` fold: the scheduler owns iteration, ordering and bound.
        if (Text(execution, "authorityId") == "operation:for-each")
        {
            var (foldOutcome, foldProfile) = await ExecuteFoldAsync(cell, input, executionId, rootExecutionId, scenarioRoot, cancellationToken);
            return PreparedCell.FromImmediate(cell, executionId, foldOutcome, foldProfile);
        }
        var slot = execution["providerSlotId"]?.GetValue<string>();
        if (slot is null && Text(execution, "kind") == "junction")
        {
            // A boolean-selection junction is kernel-native: the scheduler states
            // the TRUE/FALSE variant from the admitted predicate, exactly as Node.
            var variant = Text(execution, "authorityId") == "junction:boolean-selection.v1"
                ? (Truthy(input) ? "TRUE" : "FALSE")
                : Variant(input, cell);
            return PreparedCell.FromImmediate(cell, executionId, new GraphProviderOutcome(input?.DeepClone(), variant), null);
        }
        JsonObject? binding = null;
        var hasBinding = slot is not null && bindings.TryGetValue(slot, out binding);
        if (string.Equals(Text(cell, "altitude"), "physical", StringComparison.Ordinal)
            && execution["observational"] is JsonValue observationalValue
            && observationalValue.TryGetValue<bool>(out var observational) && observational)
        {
            if (slot is not null && !hasBinding) throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{slot}'");
            return PreparedCell.FromImmediate(cell, executionId, new GraphProviderOutcome(input?.DeepClone(), Variant(input, cell)), null);
        }
        if (!hasBinding) throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{slot}'");
        var profile = Text(binding!, "providerProfileId");
        if (!providers.TryGetValue(profile, out var provider)) throw new InvalidOperationException($"PROVIDER_BINDING_DIVERGENCE: '{profile}'");
        if (string.Equals(Text(cell, "altitude"), "provider", StringComparison.Ordinal))
        {
            if (frame is null) portInputByProviderCell[Text(cell, "cellId")] = input?.DeepClone();
            else frame.PortInputByProviderActivation[executionId] = input?.DeepClone();
        }
        var invocationInput = input;
        if (string.Equals(Text(cell, "altitude"), "physical", StringComparison.Ordinal)
            && cell["parentCellId"]?.GetValue<string>() is { } providerCellId)
        {
            if (frame is null)
            {
                if (portInputByProviderCell.TryGetValue(providerCellId, out var providerInput)) invocationInput = providerInput;
            }
            else if (providerActivationKey is not null
                && frame.PortInputByProviderActivation.TryGetValue(providerActivationKey, out var providerInput))
                invocationInput = providerInput;
        }
        var context = new GraphExecutionContext(
            Text(graph, "graphId"), Text(cell, "cellId"), executionId, rootExecutionId, profile,
            execution["configuration"] as JsonObject, execution["primitiveProfileId"]?.GetValue<string>(),
            decompositionInput?.DeepClone(), RootInput: scenarioRoot?.DeepClone(), Altitude: cell["altitude"]?.GetValue<string>(),
            AuthorityId: execution["authorityId"]?.GetValue<string>());
        return new PreparedCell(cell, executionId, profile, invocationInput, provider, context, null);
    }

    // Calls the provider delegate once and converts the ValueTask to an owned
    // Task immediately, so the coordinator can track it without awaiting it.
    private Task<GraphProviderOutcome> StartCell(PreparedCell prepared, CancellationToken cancellationToken) =>
        StartCellCore(prepared, cancellationToken);

    private async Task<GraphProviderOutcome> StartCellCore(PreparedCell prepared, CancellationToken cancellationToken)
    {
        try
        {
            return await prepared.Provider!(prepared.ProviderInput?.DeepClone(), prepared.Context!, cancellationToken);
        }
        catch (Exception error)
        {
            // A cell's refusal is a cell outcome, not an invocation failure: the
            // declared graph owns the failure edge. This mirrors the Node
            // scheduler's CELL_EXECUTION_FAILED containment exactly.
            return new GraphProviderOutcome(
                new JsonObject { ["code"] = "CELL_EXECUTION_FAILED", ["message"] = error.Message },
                "FAILURE", "failed");
        }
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
                configuration, execution["primitiveProfileId"]?.GetValue<string>(), null, index, scenarioRoot?.DeepClone(),
                cell["altitude"]?.GetValue<string>(), execution["authorityId"]?.GetValue<string>());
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
    // The binding of the cell's provider slot names its profile and digest in the
    // testimony, as every target's does.
    private void AttachProviderBinding(JsonObject cellEntry, JsonObject cell, string? profile)
    {
        if (cell["execution"]?["providerSlotId"] is JsonValue slot && slot.TryGetValue<string>(out var slotId)
            && bindings.TryGetValue(slotId, out var binding))
        {
            cellEntry["providerProfileId"] = binding["providerProfileId"]?.DeepClone();
            cellEntry["providerProfileDigest"] = binding["providerProfileDigest"]?.DeepClone();
        }
        else if (profile is not null) cellEntry["providerProfileId"] = profile;
    }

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
        // Only bounded provider-evidence scalars cross into testimony: a stage or
        // disposition token, a non-negative exchange count and status, the
        // redaction flag. A member of any other type or shape is dropped.
        var evidence = new JsonObject();
        if (EvidenceToken(outcome["reachedStage"]) is { } stage) evidence["reachedStage"] = stage;
        if (EvidenceCount(outcome["exchangeCount"]) is { } exchangeCount) evidence["exchangeCount"] = exchangeCount;
        if (EvidenceToken(outcome["transportDisposition"]) is { } transport) evidence["transportDisposition"] = transport;
        if (outcome["redactionVerified"] is JsonValue redactionValue && redactionValue.GetValueKind() is JsonValueKind.True or JsonValueKind.False)
            evidence["redactionVerified"] = redactionValue.GetValueKind() == JsonValueKind.True;
        if (EvidenceCount(outcome["httpStatus"]) is { } httpStatus) evidence["httpStatus"] = httpStatus;
        if (evidence.Count > 0) testimony["providerEvidence"] = evidence;
    }

    private static string? EvidenceToken(JsonNode? value) =>
        value is JsonValue text && text.GetValueKind() == JsonValueKind.String
            && System.Text.RegularExpressions.Regex.IsMatch(text.GetValue<string>(), "^[A-Za-z0-9][A-Za-z0-9._:-]*$", System.Text.RegularExpressions.RegexOptions.CultureInvariant)
            ? text.GetValue<string>() : null;

    // A non-negative integer evidence member, read from its JSON text so every
    // numeric representation of the value answers alike.
    private static JsonNode? EvidenceCount(JsonNode? value) =>
        value is JsonValue number && number.GetValueKind() == JsonValueKind.Number
            && long.TryParse(number.ToJsonString(), NumberStyles.None, CultureInfo.InvariantCulture, out _)
            ? number.DeepClone() : null;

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

    /// <summary>The declared record kind of the public run-graph projection,
    /// emitted once at plan capture: after compile and before execution.</summary>
    public const string CapturedObservationType = "execution-graph-captured.v1";

    /// <summary>
    /// The declared public record of a composed execution graph: identity
    /// scalars, cells (id, altitude, kind, authorityId, parent, address,
    /// ports) and edges (id, kind, endpoints, declared selection). Two
    /// declared identities ride each cell verbatim: the canonical cell's
    /// execution.authorityId, and the compiled outcome port's variants and
    /// variantClassifications. Raw plan members -- execution configuration,
    /// provider bindings and slots, source pointers and digests, and the
    /// invocation input -- never enter it. Every member the record reads is
    /// required by the canonical cell and edge schemas: a canonical graph that
    /// does not carry one is malformed and refused by name, never filled,
    /// omitted or skipped (conformance/suites/execution-graph-captured-record.v1.json).
    /// </summary>
    public static JsonObject PublicProjection(JsonObject canonicalGraph, string canonicalGraphDigest)
    {
        if (string.IsNullOrEmpty(canonicalGraphDigest)) throw CapturedMemberMissing("graph", "canonicalGraphDigest");
        if (canonicalGraph["cells"] is not JsonArray graphCells) throw CapturedMemberMissing("graph", "cells");
        if (canonicalGraph["edges"] is not JsonArray graphEdges) throw CapturedMemberMissing("graph", "edges");
        var graphId = CapturedRequired("graph", "graphId", canonicalGraph["graphId"]);
        var cells = new JsonArray();
        for (var index = 0; index < graphCells.Count; index++) cells.Add(CapturedCell(graphCells[index], index));
        var edges = new JsonArray();
        for (var index = 0; index < graphEdges.Count; index++) edges.Add(CapturedEdge(graphEdges[index], index));
        return new JsonObject
        {
            ["observationType"] = CapturedObservationType,
            ["graphId"] = graphId,
            ["canonicalGraphDigest"] = canonicalGraphDigest,
            ["cells"] = cells,
            ["edges"] = edges
        };
    }

    private static InvalidOperationException CapturedMemberMissing(string owner, string member) =>
        new($"EXECUTION_GRAPH_CAPTURED_MEMBER_MISSING:{owner}:{member}");

    private static JsonNode CapturedRequired(string owner, string member, JsonNode? value) =>
        value?.DeepClone() ?? throw CapturedMemberMissing(owner, member);

    private static JsonObject CapturedRequiredObject(string owner, string member, JsonNode? value) =>
        value as JsonObject ?? throw CapturedMemberMissing(owner, member);

    // The owner a refusal names: the declared identity, or the item's position.
    private static string CapturedOwner(JsonNode? item, string identity, string position) =>
        item is JsonObject declared && declared[identity] is JsonNode id
            ? (id is JsonValue value && value.TryGetValue<string>(out var text) ? text : id.ToJsonString())
            : position;

    private static JsonObject CapturedCell(JsonNode? item, int index)
    {
        var owner = CapturedOwner(item, "cellId", $"cells/{index}");
        var cell = CapturedRequiredObject(owner, "cell", item);
        var cellId = CapturedRequired(owner, "cellId", cell["cellId"]);
        var altitude = CapturedRequired(owner, "altitude", cell["altitude"]);
        var execution = CapturedRequiredObject(owner, "execution", cell["execution"]);
        var kind = CapturedRequired(owner, "execution.kind", execution["kind"]);
        var authorityId = DeclaredAuthorityId(owner, execution["authorityId"]);
        // A root cell declares a null parent; an absent parent is not a root.
        if (!cell.TryGetPropertyValue("parentCellId", out var parentCellId)) throw CapturedMemberMissing(owner, "parentCellId");
        var semanticAddress = CapturedRequired(owner, "semanticAddress", cell["semanticAddress"]);
        return new JsonObject
        {
            ["cellId"] = cellId,
            ["altitude"] = altitude,
            ["kind"] = kind,
            ["authorityId"] = authorityId,
            ["parentCellId"] = parentCellId?.DeepClone(),
            ["semanticAddress"] = semanticAddress,
            ["ports"] = new JsonObject
            {
                ["input"] = PortProjection(owner, "input", cell["input"]),
                ["outcome"] = DeclaredOutcomePort(owner, cell["outcome"])
            }
        };
    }

    private static JsonObject CapturedEdge(JsonNode? item, int index)
    {
        var owner = CapturedOwner(item, "edgeId", $"edges/{index}");
        var edge = CapturedRequiredObject(owner, "edge", item);
        var projected = new JsonObject
        {
            ["edgeId"] = CapturedRequired(owner, "edgeId", edge["edgeId"]),
            ["kind"] = CapturedRequired(owner, "kind", edge["kind"]),
            ["from"] = EndpointProjection(owner, "from", edge["from"]),
            ["to"] = EndpointProjection(owner, "to", edge["to"])
        };
        if (edge["selectsVariant"] is not null) projected["selectsVariant"] = edge["selectsVariant"]!.DeepClone();
        if (edge["groupId"] is not null) projected["groupId"] = edge["groupId"]!.DeepClone();
        return projected;
    }

    private static JsonObject PortProjection(string owner, string member, JsonNode? value)
    {
        var port = CapturedRequiredObject(owner, member, value);
        return new JsonObject
        {
            ["portId"] = CapturedRequired(owner, $"{member}.portId", port["portId"]),
            ["contractId"] = CapturedRequired(owner, $"{member}.contractId", port["contractId"])
        };
    }

    // The cell's declared execution authority identity, copied verbatim. Every
    // compiled cell declares one; a cell without it is a compile defect that is
    // surfaced here, never filled with a default.
    private static JsonNode DeclaredAuthorityId(string owner, JsonNode? value) =>
        value is JsonValue declared && declared.TryGetValue<string>(out var authorityId) && authorityId.Length > 0
            ? declared.DeepClone()
            : throw new InvalidOperationException($"EXECUTION_GRAPH_CAPTURED_AUTHORITY_ID_MISSING: '{owner}'.");

    // The compiled outcome port's identity (portId, contractId) plus its declared
    // variants and variant classifications, each copied verbatim when the
    // compiled port declares it. Only string identities travel: a declared
    // member of any other shape is a compile defect that is surfaced here.
    private static JsonObject DeclaredOutcomePort(string owner, JsonNode? port)
    {
        var outcome = PortProjection(owner, "outcome", port);
        if (port!["variants"] is JsonNode variants)
        {
            if (variants is not JsonArray declared || declared.Any(item =>
                    item is not JsonValue value || !value.TryGetValue<string>(out var variant) || variant.Length == 0))
                throw new InvalidOperationException(
                    $"EXECUTION_GRAPH_CAPTURED_OUTCOME_VARIANTS_INVALID: '{owner}'.");
            outcome["variants"] = declared.DeepClone();
        }
        if (port["variantClassifications"] is JsonNode classifications)
        {
            if (classifications is not JsonObject declared || declared.Any(item =>
                    item.Value is not JsonValue value || !value.TryGetValue<string>(out var classification) || classification.Length == 0))
                throw new InvalidOperationException(
                    $"EXECUTION_GRAPH_CAPTURED_OUTCOME_CLASSIFICATIONS_INVALID: '{owner}'.");
            outcome["variantClassifications"] = declared.DeepClone();
        }
        return outcome;
    }

    private static JsonObject EndpointProjection(string owner, string member, JsonNode? value)
    {
        var endpoint = CapturedRequiredObject(owner, member, value);
        return new JsonObject
        {
            ["cellId"] = CapturedRequired(owner, $"{member}.cellId", endpoint["cellId"]),
            ["portId"] = CapturedRequired(owner, $"{member}.portId", endpoint["portId"])
        };
    }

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

    // A JSON null has no JsonNode: it digests as the canonical text "null", the
    // same bytes the Node resolver hashes (canonical-json sha256(null)).
    internal static string Digest(JsonNode? value) => CanonicalJsonDigest.Sha256(value);
}
