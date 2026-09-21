package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.regex.Pattern;

/** Target-native plan-v3 token scheduler. Capability authority is not interpreted here. */
public final class SemanticExecutionGraphScheduler {
    private static final Pattern PROVIDER_EVIDENCE_TOKEN = Pattern.compile("^[A-Za-z0-9][A-Za-z0-9._:-]*$");
    @FunctionalInterface
    public interface Provider {
        ProviderOutcome execute(Object input, ExecutionContext context) throws Exception;
    }

    public record ProviderOutcome(Object outcomeValue, String outcomeVariant, String disposition) {
        public ProviderOutcome(Object outcomeValue) { this(outcomeValue, null, "completed"); }
    }

    @FunctionalInterface
    public interface Effect { Object execute() throws Exception; }

    @FunctionalInterface
    public interface EffectSink { void accept(Map<String, Object> effect); }

    @FunctionalInterface
    public interface Cancelled { boolean isCancelled(); }

    @FunctionalInterface
    public interface TestimonySink { void accept(Map<String, Object> testimony); }

    @FunctionalInterface
    public interface Monotonic { double milliseconds(); }

    @FunctionalInterface
    public interface ContractAdmission {
        boolean admit(String contractId, Object value, String direction, String cellId) throws Exception;
    }

    public record BindingContext(
        Map<String, Object> edge,
        Map<String, Object> sourceCell,
        Map<String, Object> targetCell,
        String rootExecutionId,
        String sourceCellExecutionId
    ) {}

    @FunctionalInterface
    public interface BindingProjector {
        Object project(String bindingAuthorityId, Object value, BindingContext context) throws Exception;
    }

    public record Options(
        Map<String, Provider> providers,
        Cancelled cancelled,
        ContractAdmission admitContract,
        BindingProjector projectBinding,
        String rootExecutionId,
        EffectSink effectSink,
        TestimonySink testimonySink,
        Monotonic monotonic
    ) {
        public Options {
            providers = providers == null ? Map.of() : providers;
            monotonic = monotonic == null ? () -> System.nanoTime() / 1_000_000.0 : monotonic;
        }

        public Options(
            Map<String, Provider> providers,
            Cancelled cancelled,
            ContractAdmission admitContract,
            BindingProjector projectBinding,
            String rootExecutionId,
            EffectSink effectSink
        ) {
            this(providers, cancelled, admitContract, projectBinding, rootExecutionId, effectSink, null, null);
        }

        public static Options of(Map<String, Provider> providers) {
            return new Options(providers, null, null, null, null, null, null, null);
        }

        public static Builder builder(Map<String, Provider> providers) {
            return new Builder(providers);
        }

        public static final class Builder {
            private final Map<String, Provider> providers;
            private Cancelled cancelled;
            private ContractAdmission admitContract;
            private BindingProjector projectBinding;
            private String rootExecutionId;
            private EffectSink effectSink;
            private TestimonySink testimonySink;
            private Monotonic monotonic;

            private Builder(Map<String, Provider> providers) { this.providers = providers; }

            public Builder cancelled(Cancelled value) { this.cancelled = value; return this; }
            public Builder admitContract(ContractAdmission value) { this.admitContract = value; return this; }
            public Builder projectBinding(BindingProjector value) { this.projectBinding = value; return this; }
            public Builder rootExecutionId(String value) { this.rootExecutionId = value; return this; }
            public Builder effectSink(EffectSink value) { this.effectSink = value; return this; }
            public Builder testimonySink(TestimonySink value) { this.testimonySink = value; return this; }
            public Builder monotonic(Monotonic value) { this.monotonic = value; return this; }

            public Options build() {
                return new Options(providers, cancelled, admitContract, projectBinding, rootExecutionId,
                    effectSink, testimonySink, monotonic);
            }
        }
    }

    public record ExecutionContext(
        String graphId,
        String cellId,
        String cellExecutionId,
        String rootExecutionId,
        String providerProfileId,
        Map<String, Object> configuration,
        String primitiveProfileId,
        Object rootInput,
        Integer foldIndex,
        String altitude,
        String executionKind,
        Object decompositionInput,
        String iterationId,
        EffectSink effectSink
    ) {
        public ExecutionContext(
            String graphId,
            String cellId,
            String cellExecutionId,
            String rootExecutionId,
            String providerProfileId,
            Map<String, Object> configuration,
            String primitiveProfileId,
            Object rootInput,
            Integer foldIndex
        ) {
            this(graphId, cellId, cellExecutionId, rootExecutionId, providerProfileId, configuration, primitiveProfileId,
                rootInput, foldIndex, null, null, null, null, null);
        }

        public Object invokePhysicalEffect(String requestedProfileId, Object effectInput, Effect effect) throws Exception {
            if (!"physical".equals(altitude) || providerProfileId == null
                || primitiveProfileId == null || !requestedProfileId.equals(primitiveProfileId)) {
                throw new IllegalStateException("UNDECLARED_PHYSICAL_EFFECT: '" + requestedProfileId + "' from '" + cellId + "'.");
            }
            Object result = effect.execute();
            if (effectSink != null) {
                Map<String, Object> emitted = new LinkedHashMap<>();
                emitted.put("effectId", cellExecutionId + ":" + requestedProfileId);
                emitted.put("primitiveProfileId", requestedProfileId);
                emitted.put("cellExecutionId", cellExecutionId);
                emitted.put("providerProfileId", providerProfileId);
                emitted.put("inputDigest", GraphNormalizer.sha256(effectInput));
                emitted.put("outcomeDigest", GraphNormalizer.sha256(result));
                effectSink.accept(emitted);
            }
            return result;
        }

        public Object invokePhysicalEffect(String requestedProfileId, Effect effect) throws Exception {
            return invokePhysicalEffect(requestedProfileId, null, effect);
        }
    }

    private record Token(
        String cellId,
        Object input,
        String parentExecutionId,
        Map<String, Object> incomingEdge,
        String resumeExecutionId,
        Object resumeInput,
        String iterationId,
        List<String> returnIterationIds,
        List<Object> decompositionInputs,
        boolean cancellationRouted,
        // Graph-v2 activation identity. A broadcast activation key is shared by
        // every leg of one declared broadcast activation and by its descendant
        // tokens, so join settlements never mix separate activations of the
        // same static group. Only the direct leg token carries the admitted
        // dispatch authority and its declared branch ordinal.
        String broadcastActivationKey,
        String dispatchAuthorityId,
        int branchOrdinal,
        long activationOrder,
        // The provider activation whose declared port input this physical cell
        // consumes; it replaces the static-cell lookup used by graph-v1.
        String providerActivationKey
    ) {}

    private record Executed(ProviderOutcome outcome, String providerProfileId) {}

    private record PlanParts(Map<String, Object> graph, Map<String, Object> overlay, String planType) {}

    // Per-invocation graph-v2 state. Port input, broadcast ordinals and join
    // settlements are keyed by activation identity, never by a static cell id,
    // so repeated and nested activations cannot overwrite each other.
    private static final class InvocationFrame {
        final Map<String, Integer> occurrences = new HashMap<>();
        final Map<String, Object> portInputByProviderActivation = new HashMap<>();
        final Map<String, Integer> broadcastActivationOrdinals = new HashMap<>();
        final Map<String, String> dispatchAuthorityByActivation = new HashMap<>();
        final Map<String, Map<String, Object>> joinSettlementStates = new HashMap<>();
        final Set<String> enqueuedJoinActivations = new HashSet<>();
        final Map<String, Integer> recurrenceCounts = new HashMap<>();
        final Map<String, Integer> recurrenceLimits = new HashMap<>();
        final Map<String, Integer> activeBranchScopes = new HashMap<>();
        // The branch scopes that currently hold a maximumActiveBranches slot.
        // A scope is acquired by the first admitted start inside its leg and
        // released only when that leg's settlement contribution commits, so a
        // decomposed leg keeps its slot across every descendant token.
        final Set<String> heldBranchScopes = new HashSet<>();
        final ArrayDeque<Token> ready = new ArrayDeque<>();
        final List<PendingStart> pending = new ArrayList<>();
        final List<InFlightOperation> inFlight = new ArrayList<>();
        final List<Map<String, Object>> cellTestimony = new ArrayList<>();
        final List<Map<String, Object>> edgeTestimony = new ArrayList<>();
        final BlockingQueue<InFlightOperation> completionQueue = new LinkedBlockingQueue<>();
        int logicalOrder;
        long nextActivationOrder;
        ProviderOutcome terminal;
        ExecutorService executor;
    }

    // Everything before the provider call, resolved once by the coordinator.
    // An immediate outcome (fold, junction, descent, rejection) commits without
    // ever holding an effect permit; a provider start becomes an owned future.
    private record PreparedCell(
        Map<String, Object> cell,
        String executionId,
        String profile,
        Object providerInput,
        Provider provider,
        ExecutionContext context,
        ProviderOutcome immediate
    ) {}

    private record PendingStart(
        PreparedCell prepared,
        Token token,
        String authorityId,
        int startSequence
    ) {}

    private record InFlightOperation(
        PendingStart start,
        CompletableFuture<ProviderOutcome> operation
    ) {}

    private final Map<String, Object> graph;
    private final Map<String, Object> overlay;
    private final Options effectiveOptions;
    private final String planType;
    private final Map<String, Object> dispatchAdmission;
    private Object rootInput;
    private String effectiveRootExecutionId;
    private final Map<String, Map<String, Object>> cells = new HashMap<>();
    private final Map<String, List<Map<String, Object>>> outgoing = new HashMap<>();
    private final Map<String, Map<String, Object>> bindings = new HashMap<>();
    private final Map<String, Map<String, Object>> groups = new HashMap<>();
    private final Map<String, Map<String, Object>> recurrences = new HashMap<>();
    private final Map<String, Map<String, Object>> decompositions = new HashMap<>();
    private final Map<String, Object> portInputByProviderCell = new HashMap<>();
    private final Map<String, ProviderOutcome> providerOutcomeByParentExecution = new HashMap<>();
    private final Map<String, Object> scenarioInputByExecutionId = new HashMap<>();
    private final Map<String, String> parentExecutionIdByExecutionId = new HashMap<>();
    private final Map<String, String> cellIdByExecutionId = new HashMap<>();
    private final Map<String, String> scenarioAncestorByCellId = new HashMap<>();

    public SemanticExecutionGraphScheduler(Map<String, Object> plan, Map<String, Provider> providers) {
        this(plan, Options.of(providers));
    }

    public SemanticExecutionGraphScheduler(Map<String, Object> plan, Options options) {
        this(planParts(plan), options);
    }

    private SemanticExecutionGraphScheduler(PlanParts parts, Options options) {
        this(parts.graph(), parts.overlay(), parts.planType(), options);
    }

    // The plan-free entry keeps graph-v1 callers working; a graph-v2 document
    // admits its dispatch declaration from the graph's own keys.
    public SemanticExecutionGraphScheduler(Map<String, Object> graph, Map<String, Object> overlay, Options options) {
        this(graph, overlay, null, options);
    }

    private SemanticExecutionGraphScheduler(
        Map<String, Object> graph,
        Map<String, Object> overlay,
        String suppliedPlanType,
        Options options
    ) {
        Map<String, Object> admission = new SemanticExecutionGraphValidator().validate(graph, overlay);
        if (!"ADMITTED".equals(admission.get("disposition"))) {
            throw new IllegalStateException(
                "GRAPH_SCHEDULER_ADMISSION_REJECTED: " + JsonDocuments.canonicalize(admission.get("findings")));
        }
        this.graph = graph;
        this.overlay = overlay;
        this.effectiveOptions = options == null ? Options.of(Map.of()) : options;
        boolean dispatchGraphV2 = "sda-semantic-execution-graph.v2".equals(text(graph.get("graphType")));
        this.planType = suppliedPlanType != null ? suppliedPlanType
            : dispatchGraphV2 ? "consumer-execution-embodiment-plan.v4" : "consumer-execution-embodiment-plan.v3";
        // Graph-v2 admission is the shared resolver's ruling, computed from
        // host facts before any provider can run. Missing or unadmitted
        // execution features and undeclared broadcast dispatch authorities
        // refuse here; dispatch declarations the shared policy rejects
        // propagate as its refusal.
        this.dispatchAdmission = dispatchGraphV2 ? admitDeclaredDispatch(null) : null;
        if (dispatchGraphV2) {
            // The first admitted profile settles declared joins with the shared
            // all-required reducer. A graph declaring any other join policy is
            // refused here, before a provider can run.
            for (Map<String, Object> group : objects(graph.get("edgeGroups"))) {
                if ("join".equals(text(group.get("kind"))) && !"all-required".equals(text(group.get("policy")))) {
                    throw new IllegalStateException("GRAPH_DISPATCH_JOIN_POLICY_UNSUPPORTED");
                }
            }
        }
        for (Map<String, Object> cell : objects(graph.get("cells"))) cells.put(text(cell.get("cellId")), cell);
        for (Map<String, Object> edge : objects(graph.get("edges"))) {
            outgoing.computeIfAbsent(text(object(edge.get("from")).get("cellId")), ignored -> new ArrayList<>()).add(edge);
        }
        outgoing.values().forEach(values -> values.sort(Comparator.comparing(item -> text(item.get("edgeId")))));
        for (Map<String, Object> binding : objects(overlay.get("providerBindings"))) bindings.put(text(binding.get("slotId")), binding);
        for (Map<String, Object> group : objects(graph.get("edgeGroups"))) groups.put(text(group.get("groupId")), group);
        for (Map<String, Object> recurrence : objects(graph.get("recurrenceAuthorities"))) recurrences.put(text(recurrence.get("recurrenceAuthorityId")), recurrence);
        for (Map<String, Object> decomposition : objects(graph.get("decompositions"))) decompositions.put(text(decomposition.get("parentCellId")), decomposition);
        for (Map<String, Object> cell : objects(graph.get("cells"))) {
            Map<String, Object> cursor = cell;
            while (cursor != null && !"scenario".equals(text(cursor.get("altitude")))) {
                cursor = cursor.get("parentCellId") == null ? null
                    : cells.get(text(cursor.get("parentCellId")));
            }
            if (cursor != null) scenarioAncestorByCellId.put(text(cell.get("cellId")), text(cursor.get("cellId")));
        }
    }

    private static PlanParts planParts(Map<String, Object> plan) {
        String planType = text(plan.get("executionEmbodimentPlanType"));
        if (!"consumer-execution-embodiment-plan.v3".equals(planType)
            && !"consumer-execution-embodiment-plan.v4".equals(planType)) {
            throw new IllegalArgumentException("GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        }
        Map<String, Object> graph = object(plan.get("canonicalGraph"));
        Map<String, Object> overlay = object(plan.get("realizationOverlay"));
        String graphType = text(graph.get("graphType"));
        boolean dispatchGraphV2 = "sda-semantic-execution-graph.v2".equals(graphType);
        if (!planType.equals(dispatchGraphV2
            ? "consumer-execution-embodiment-plan.v4" : "consumer-execution-embodiment-plan.v3")) {
            throw new IllegalArgumentException(dispatchGraphV2
                ? "GRAPH_SCHEDULER_REQUIRES_PLAN_V4" : "GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        }
        if (!"sda-semantic-execution-graph.v1".equals(graphType) && !dispatchGraphV2) {
            throw new IllegalArgumentException("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        }
        String digest = GraphNormalizer.sha256(graph);
        if (!digest.equals(plan.get("canonicalGraphDigest")) || !digest.equals(overlay.get("canonicalGraphDigest"))) {
            throw new IllegalArgumentException("CANONICAL_TOPOLOGY_DIVERGENCE");
        }
        return new PlanParts(graph, overlay, planType);
    }

    // Graph-v2 admission is the shared resolver's ruling, computed from host
    // facts before any provider can run. Missing or unadmitted execution
    // features and undeclared broadcast dispatch authorities refuse here;
    // dispatch declarations the shared policy rejects propagate as its
    // refusal. The optional plan supplies the declaration when the graph does
    // not carry it.
    private Map<String, Object> admitDeclaredDispatch(Map<String, Object> plan) {
        Object featuresValue = graph.get("requiredExecutionFeatures") != null
            ? graph.get("requiredExecutionFeatures")
            : plan == null ? null : plan.get("requiredExecutionFeatures");
        List<String> requiredExecutionFeatures = strings(featuresValue);
        if (requiredExecutionFeatures.isEmpty()
            || requiredExecutionFeatures.stream().anyMatch(feature -> !GraphDispatchPolicy.admitsExecutionFeature(feature))) {
            throw new IllegalStateException("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED");
        }
        Object arbitration = graph.get("readyArbitration") != null
            ? graph.get("readyArbitration")
            : plan == null ? null : plan.get("readyArbitration");
        if (!"causal-activation-order.v1".equals(text(arbitration))) {
            throw new IllegalStateException("READY_ARBITRATION_UNSUPPORTED");
        }
        Object authoritiesValue = graph.get("dispatchAuthorities") != null
            ? graph.get("dispatchAuthorities")
            : plan == null ? null : plan.get("dispatchAuthorities");
        List<Map<String, Object>> dispatchAuthorities = new ArrayList<>();
        if (authoritiesValue instanceof List<?> declared) {
            for (Object item : declared) dispatchAuthorities.add(object(item));
        }
        Set<String> declaredAuthorityIds = new HashSet<>();
        for (Map<String, Object> authority : dispatchAuthorities) {
            String authorityId = nullableText(authority.get("dispatchAuthorityId"));
            if (authorityId != null && !authorityId.isEmpty()) declaredAuthorityIds.add(authorityId);
        }
        for (Map<String, Object> group : objects(graph.get("edgeGroups"))) {
            if (!"broadcast".equals(text(group.get("kind")))) continue;
            String authorityId = nullableText(group.get("dispatchAuthorityId"));
            if (authorityId == null || authorityId.isEmpty() || !declaredAuthorityIds.contains(authorityId)) {
                throw new IllegalStateException("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED");
            }
        }
        return GraphDispatchPolicy.admit(dispatchAuthorities, requiredExecutionFeatures);
    }

    public Map<String, Object> execute(Object input) throws Exception {
        return execute(input, null);
    }

    public Map<String, Object> execute(Object input, String suppliedRootExecutionId) throws Exception {
        return dispatchAdmission == null
            ? executeSerialV1(input, suppliedRootExecutionId)
            : executeConcurrentV2(input, suppliedRootExecutionId);
    }

    // Graph-v1's exact token loop, moved verbatim. Graph-v1 digests, testimony
    // order and observed path digests must remain byte-identical, so this body
    // never consults the dispatch admission.
    private Map<String, Object> executeSerialV1(Object input, String suppliedRootExecutionId) throws Exception {
        String rootExecutionId = suppliedRootExecutionId != null && !suppliedRootExecutionId.isBlank()
            ? suppliedRootExecutionId
            : effectiveOptions.rootExecutionId() != null && !effectiveOptions.rootExecutionId().isBlank()
                ? effectiveOptions.rootExecutionId()
                : "execution:" + graph.get("graphId");
        effectiveRootExecutionId = rootExecutionId;
        String canonicalDigest = GraphNormalizer.canonicalGraphDigest(graph);
        String realizedDigest = GraphNormalizer.realizedGraphDigest(graph, overlay);
        rootInput = input;
        ArrayDeque<Token> queue = new ArrayDeque<>();
        queue.add(token(text(graph.get("rootCellId")), input, null, null, null, null, null, null, null, false));
        Map<String, Integer> occurrences = new HashMap<>();
        Map<String, Integer> recurrenceCount = new HashMap<>();
        Map<String, Integer> recurrenceLimit = new HashMap<>();
        for (Map<String, Object> authority : objects(graph.get("recurrenceAuthorities"))) {
            String authorityId = text(authority.get("recurrenceAuthorityId"));
            int limit = authority.get("maximumIterations") instanceof Number maximum ? maximum.intValue() : 0;
            if (authority.get("budgetContractId") != null && authority.get("budgetValuePath") != null) {
                if (!admit(text(authority.get("budgetContractId")), input, "input", text(graph.get("rootCellId")))) {
                    throw new IllegalStateException("RECURRENCE_BUDGET_CONTRACT_REJECTED: '" + authorityId + "'.");
                }
                Object declared = valueAtPath(input, text(authority.get("budgetValuePath")));
                if (!isInteger(declared) || ((Number) declared).longValue() < 1) {
                    throw new IllegalStateException("RECURRENCE_BUDGET_VALUE_REJECTED: '" + authorityId + "' at '" + authority.get("budgetValuePath") + "'.");
                }
                limit = Math.min(limit, ((Number) declared).intValue());
            }
            recurrenceLimit.put(authorityId, limit);
        }
        Map<String, Map<String, Object>> joinBuffers = new HashMap<>();
        Set<String> completedFirstJoins = new HashSet<>();
        List<Map<String, Object>> cellTestimony = new ArrayList<>();
        List<Map<String, Object>> edgeTestimony = new ArrayList<>();
        int logicalOrder = 0;
        ProviderOutcome terminal = null;
        while (!queue.isEmpty()) {
            Token token = queue.removeFirst();
            Map<String, Object> cell = cells.get(token.cellId());
            if (cell == null) throw new IllegalStateException("UNEXPECTED_CELL_EXECUTED: '" + token.cellId() + "'.");
            Map<String, Object> recurrenceAuthority = token.incomingEdge() != null && "recurrence".equals(text(token.incomingEdge().get("kind")))
                ? recurrences.get(text(token.incomingEdge().get("recurrenceAuthorityId"))) : null;
            boolean cancellationRequested = !token.cancellationRouted()
                && effectiveOptions.cancelled() != null && effectiveOptions.cancelled().isCancelled();
            if (cancellationRequested && (recurrenceAuthority == null || "immediate".equals(text(recurrenceAuthority.get("cancellationPolicy"))))) {
                Object outcome = terminal != null ? terminal.outcomeValue() : token.input();
                return result("cancelled", outcome, "CANCELLED", cellTestimony, edgeTestimony);
            }
            boolean routeCancellation = cancellationRequested
                && recurrenceAuthority != null && "route-cancelled".equals(text(recurrenceAuthority.get("cancellationPolicy")));
            boolean completeThenCancel = cancellationRequested
                && recurrenceAuthority != null && "complete-current".equals(text(recurrenceAuthority.get("cancellationPolicy")));
            int occurrence = occurrences.merge(token.cellId(), 1, Integer::sum);
            String cellExecutionId = token.resumeExecutionId() != null
                ? token.resumeExecutionId() : rootExecutionId + ":" + token.cellId() + ":" + occurrence;
            if (!parentExecutionIdByExecutionId.containsKey(cellExecutionId)) {
                parentExecutionIdByExecutionId.put(cellExecutionId, token.parentExecutionId());
            }
            if (!cellIdByExecutionId.containsKey(cellExecutionId)) {
                cellIdByExecutionId.put(cellExecutionId, token.cellId());
            }
            if (token.resumeExecutionId() == null && "scenario".equals(text(cell.get("altitude")))) {
                scenarioInputByExecutionId.put(cellExecutionId, token.input());
            }
            Map<String, Object> decomposition = decompositions.get(token.cellId());
            if (decomposition != null && token.resumeExecutionId() == null && !routeCancellation) {
                if (!admit(text(object(cell.get("input")).get("contractId")), token.input(), "input", token.cellId())) {
                    ProviderOutcome rejected = new ProviderOutcome(token.input(), "INPUT_REJECTED", "rejected");
                    complete(cell, cellExecutionId, token, rejected, List.of(), canonicalDigest, realizedDigest, cellTestimony, logicalOrder++);
                    terminal = rejected;
                    continue;
                }
                List<String> entries = strings(decomposition.get("entryCellIds"));
                entries.sort(String::compareTo);
                for (String entryCellId : entries) {
                    queue.add(token(entryCellId, token.input(), cellExecutionId, null, null, null,
                        token.iterationId(), appendString(token.returnIterationIds(), token.iterationId()),
                        appendObject(token.decompositionInputs(), token.input()), false));
                }
                continue;
            }
            ProviderOutcome completed;
            String profile = null;
            if (routeCancellation) {
                completed = new ProviderOutcome(token.input(), "CANCELLED", "cancelled");
            } else if (token.resumeExecutionId() != null
                && "operation:sda-authority-transformation-port.v1".equals(text(object(cell.get("execution")).get("authorityId")))) {
                Object enteringInput = token.resumeInput() != null ? token.resumeInput() : token.input();
                List<Object> decompositionInputs = new ArrayList<>(
                    token.decompositionInputs() == null ? List.of() : token.decompositionInputs());
                decompositionInputs.add(enteringInput);
                Token resumed = new Token(token.cellId(), enteringInput, token.parentExecutionId(), token.incomingEdge(),
                    token.resumeExecutionId(), token.resumeInput(), token.iterationId(), token.returnIterationIds(),
                    decompositionInputs, token.cancellationRouted());
                Executed executed = executeCell(cell, cellExecutionId, rootExecutionId, resumed);
                completed = executed.outcome();
                profile = executed.providerProfileId();
            } else if (token.resumeExecutionId() != null) {
                ProviderOutcome descentOutcome = null;
                Map<String, Object> incomingEdge = token.incomingEdge();
                if (incomingEdge != null && "return".equals(text(incomingEdge.get("kind")))) {
                    Map<String, Object> returnSource = cells.get(text(object(incomingEdge.get("from")).get("cellId")));
                    if (returnSource != null && "physical".equals(text(returnSource.get("altitude")))
                        && returnSource.get("parentCellId") != null) {
                        Map<String, Object> providerParent = cells.get(text(returnSource.get("parentCellId")));
                        if (providerParent != null && "provider".equals(text(providerParent.get("altitude")))) {
                            descentOutcome = providerOutcomeByParentExecution.get(token.resumeExecutionId());
                        }
                    }
                }
                completed = descentOutcome != null
                    ? descentOutcome
                    : new ProviderOutcome(token.input(), inferVariant(token.input(), cell), "completed");
            } else if (!admit(text(object(cell.get("input")).get("contractId")), token.input(), "input", token.cellId())) {
                completed = new ProviderOutcome(token.input(), "INPUT_REJECTED", "rejected");
            } else {
                Executed executed = executeCell(cell, cellExecutionId, rootExecutionId, token);
                completed = executed.outcome();
                profile = executed.providerProfileId();
            }
            if ("completed".equals(completed.disposition())
                && !admit(text(object(cell.get("outcome")).get("contractId")), completed.outcomeValue(), "outcome", token.cellId())) {
                completed = new ProviderOutcome(completed.outcomeValue(), "OUTCOME_REJECTED", "rejected");
            }
            if ("provider".equals(text(cell.get("altitude"))) && token.parentExecutionId() != null) {
                providerOutcomeByParentExecution.put(token.parentExecutionId(), completed);
            }
            List<Map<String, Object>> selected = selectEdges(cell, completed, recurrenceCount, recurrenceLimit);
            complete(cell, cellExecutionId, token, completed, selected, canonicalDigest, realizedDigest, cellTestimony, logicalOrder++);
            if (routeCancellation && selected.isEmpty()) {
                throw new IllegalStateException("RECURRENCE_CANCELLATION_ROUTE_MISSING: '"
                    + recurrenceAuthority.get("recurrenceAuthorityId") + "' from '" + token.cellId() + "'.");
            }
            if (completeThenCancel) {
                return result("cancelled", completed.outcomeValue(), "CANCELLED", cellTestimony, edgeTestimony);
            }
            if (selected.isEmpty()) {
                terminal = completed;
                continue;
            }
            for (Map<String, Object> edge : selected) {
                Map<String, Object> target = cells.get(text(object(edge.get("to")).get("cellId")));
                Object edgeInput = completed.outcomeValue();
                if (edge.get("bindingAuthorityId") != null) {
                    if (effectiveOptions.projectBinding() == null) {
                        throw new IllegalStateException("UNDECLARED_EDGE_BINDING_MECHANIC: '" + edge.get("bindingAuthorityId") + "'.");
                    }
                    edgeInput = effectiveOptions.projectBinding().project(
                        text(edge.get("bindingAuthorityId")), completed.outcomeValue(),
                        new BindingContext(edge, cell, target, rootExecutionId, cellExecutionId));
                }
                String admissionDisposition = "admitted";
                if ("join".equals(text(edge.get("kind")))) {
                    Map<String, Object> group = groups.get(text(edge.get("groupId")));
                    String bufferKey = edge.get("groupId") + ":" + object(edge.get("to")).get("cellId") + ":"
                        + (token.iterationId() != null ? token.iterationId() : rootExecutionId);
                    if ("first-admitted".equals(text(group.get("policy"))) && completedFirstJoins.contains(bufferKey)) {
                        admissionDisposition = "cancelled";
                    } else {
                        Map<String, Object> buffer = joinBuffers.computeIfAbsent(bufferKey, ignored -> new LinkedHashMap<>());
                        buffer.put(text(edge.get("joinSlotId")), edgeInput);
                        boolean ready = "first-admitted".equals(text(group.get("policy")))
                            || strings(group.get("requiredSlotIds")).stream().allMatch(buffer::containsKey);
                        if (!ready) {
                            admissionDisposition = "buffered";
                        } else {
                            Map<String, Object> joined = new LinkedHashMap<>();
                            buffer.entrySet().stream().sorted(Map.Entry.comparingByKey())
                                .forEach(entry -> joined.put(entry.getKey(), entry.getValue()));
                            edgeInput = joined;
                            joinBuffers.remove(bufferKey);
                            if ("first-admitted".equals(text(group.get("policy")))) completedFirstJoins.add(bufferKey);
                        }
                    }
                }
                String iterationId = "recurrence".equals(text(edge.get("kind")))
                    ? "iteration:" + edge.get("recurrenceAuthorityId") + ":" + recurrenceCount.get(text(edge.get("recurrenceAuthorityId")))
                    : token.iterationId();
                List<String> returnIterationIds = token.returnIterationIds() == null ? List.of() : token.returnIterationIds();
                List<Object> decompositionInputs = token.decompositionInputs() == null ? List.of() : token.decompositionInputs();
                String destinationIterationId = "return".equals(text(edge.get("kind"))) && !returnIterationIds.isEmpty()
                    ? returnIterationIds.get(returnIterationIds.size() - 1) : iterationId;
                List<String> destinationReturnIterationIds = "return".equals(text(edge.get("kind")))
                    ? new ArrayList<>(returnIterationIds.subList(0, Math.max(0, returnIterationIds.size() - 1))) : returnIterationIds;
                List<Object> destinationDecompositionInputs = "return".equals(text(edge.get("kind")))
                    ? new ArrayList<>(decompositionInputs.subList(0, Math.max(0, decompositionInputs.size() - 1))) : decompositionInputs;
                Map<String, Object> evidence = new LinkedHashMap<>();
                evidence.put("testimonyType", "edge-execution-testimony.v1");
                evidence.put("graphId", graph.get("graphId"));
                evidence.put("canonicalGraphDigest", canonicalDigest);
                evidence.put("edgeId", edge.get("edgeId"));
                evidence.put("edgeAuthorityDigest", edge.get("authorityDigest"));
                evidence.put("sourceCellExecutionId", cellExecutionId);
                evidence.put("sourceOutcomeDigest", GraphNormalizer.sha256(completed.outcomeValue()));
                if (edge.get("bindingAuthorityId") != null) {
                    evidence.put("bindingAuthorityId", edge.get("bindingAuthorityId"));
                    evidence.put("bindingResultDigest", GraphNormalizer.sha256(edgeInput));
                }
                evidence.put("destinationCellId", object(edge.get("to")).get("cellId"));
                evidence.put("destinationPortId", object(edge.get("to")).get("portId"));
                if (edge.get("groupId") != null) evidence.put("groupId", edge.get("groupId"));
                if (iterationId != null) evidence.put("iterationId", iterationId);
                evidence.put("admissionDisposition", admissionDisposition);
                evidence.put("logicalOrder", logicalOrder++);
                attachSemanticAddress(evidence, target, admissionDisposition);
                edgeTestimony.add(evidence);
                if (!"admitted".equals(admissionDisposition)) continue;
                queue.add(token(text(object(edge.get("to")).get("cellId")), edgeInput, token.parentExecutionId(), edge,
                    "return".equals(text(edge.get("kind")))
                        ? (token.parentExecutionId() != null ? token.parentExecutionId() : rootExecutionId + ":" + target.get("cellId") + ":1") : null,
                    "return".equals(text(edge.get("kind"))) && !decompositionInputs.isEmpty()
                        ? decompositionInputs.get(decompositionInputs.size() - 1) : null,
                    destinationIterationId, destinationReturnIterationIds, destinationDecompositionInputs,
                    "cancellation".equals(text(edge.get("kind")))));
            }
        }
        if (terminal == null) {
            List<Map<String, Object>> pendingJoins = new ArrayList<>();
            List<String> keys = new ArrayList<>(joinBuffers.keySet());
            keys.sort(String::compareTo);
            for (String key : keys) {
                List<String> received = new ArrayList<>(joinBuffers.get(key).keySet());
                received.sort(String::compareTo);
                Map<String, Object> pending = new LinkedHashMap<>();
                pending.put("key", key);
                pending.put("receivedSlotIds", received);
                pendingJoins.add(pending);
            }
            throw new IllegalStateException("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME: "
                + JsonDocuments.canonicalize(Map.of("pendingJoins", pendingJoins)));
        }
        return result(terminal.disposition(), terminal.outcomeValue(), terminal.outcomeVariant(), cellTestimony, edgeTestimony);
    }

    private void complete(
        Map<String, Object> cell,
        String cellExecutionId,
        Token token,
        ProviderOutcome completed,
        List<Map<String, Object>> selected,
        String canonicalDigest,
        String realizedDigest,
        List<Map<String, Object>> sink,
        int logicalOrder
    ) {
        Map<String, Object> execution = object(cell.get("execution"));
        String slot = nullableText(execution.get("providerSlotId"));
        Map<String, Object> binding = slot == null ? null : bindings.get(slot);
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("testimonyType", "cell-execution-testimony.v1");
        evidence.put("graphId", graph.get("graphId"));
        evidence.put("canonicalGraphDigest", canonicalDigest);
        evidence.put("realizedGraphDigest", realizedDigest);
        evidence.put("cellId", cell.get("cellId"));
        evidence.put("cellAltitude", cell.get("altitude"));
        evidence.put("cellExecutionId", cellExecutionId);
        evidence.put("rootExecutionId", effectiveRootExecutionId);
        evidence.put("parentCellExecutionId", token.parentExecutionId());
        if (token.iterationId() != null) evidence.put("iterationId", token.iterationId());
        evidence.put("occurrenceId", cellExecutionId);
        evidence.put("inputContractId", object(cell.get("input")).get("contractId"));
        evidence.put("inputDigest", GraphNormalizer.sha256(token.input()));
        evidence.put("executionAuthorityId", execution.get("authorityId"));
        evidence.put("authorityDigest", execution.get("authorityDigest"));
        if (binding != null) {
            evidence.put("providerProfileId", binding.get("providerProfileId"));
            evidence.put("providerProfileDigest", binding.get("providerProfileDigest"));
        }
        Map<String, Object> providerEvidence = providerEvidenceFor(cell, completed);
        if (providerEvidence != null) evidence.put("providerEvidence", providerEvidence);
        evidence.put("outcomeContractId", object(cell.get("outcome")).get("contractId"));
        evidence.put("outcomeDigest", GraphNormalizer.sha256(completed.outcomeValue()));
        evidence.put("outcomeVariant", completed.outcomeVariant());
        String classification = declaredOutcomeClassification(cell, completed.outcomeVariant());
        if (classification != null) evidence.put("outcomeClassification", classification);
        evidence.put("disposition", completed.disposition());
        evidence.put("selectedEdgeIds", selected.stream().map(edge -> edge.get("edgeId")).toList());
        evidence.put("logicalOrder", logicalOrder);
        attachSemanticAddress(evidence, cell, null);
        sink.add(evidence);
    }

    private Map<String, Object> result(
        String disposition,
        Object outcome,
        String outcomeVariant,
        List<Map<String, Object>> cellTestimony,
        List<Map<String, Object>> edgeTestimony
    ) {
        List<Map<String, Object>> pathCells = new ArrayList<>();
        for (Map<String, Object> item : cellTestimony) {
            Map<String, Object> reduced = new LinkedHashMap<>();
            reduced.put("cellId", item.get("cellId"));
            reduced.put("occurrenceId", item.get("occurrenceId"));
            reduced.put("iterationId", item.get("iterationId"));
            reduced.put("outcomeVariant", item.get("outcomeVariant"));
            reduced.put("disposition", item.get("disposition"));
            pathCells.add(reduced);
        }
        List<Map<String, Object>> pathEdges = new ArrayList<>();
        for (Map<String, Object> item : edgeTestimony) {
            Map<String, Object> reduced = new LinkedHashMap<>();
            reduced.put("edgeId", item.get("edgeId"));
            reduced.put("iterationId", item.get("iterationId"));
            reduced.put("admissionDisposition", item.get("admissionDisposition"));
            pathEdges.add(reduced);
        }
        Map<String, Object> observed = new LinkedHashMap<>();
        observed.put("cells", pathCells);
        observed.put("edges", pathEdges);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", disposition);
        result.put("outcome", outcome);
        result.put("outcomeVariant", outcomeVariant);
        result.put("cellTestimony", cellTestimony);
        result.put("edgeTestimony", edgeTestimony);
        result.put("observedPathDigest", GraphNormalizer.sha256(observed));
        return result;
    }

    private Object scenarioRootInput(String cellId, String parentExecutionId) {
        String expectedScenarioCellId = scenarioAncestorByCellId.get(cellId);
        String cursor = parentExecutionId;
        while (cursor != null) {
            if (scenarioInputByExecutionId.containsKey(cursor)
                && java.util.Objects.equals(cellIdByExecutionId.get(cursor), expectedScenarioCellId)) {
                return scenarioInputByExecutionId.get(cursor);
            }
            cursor = parentExecutionIdByExecutionId.get(cursor);
        }
        return rootInput;
    }

    private Executed executeCell(Map<String, Object> cell, String cellExecutionId, String rootExecutionId, Token token) throws Exception {
        Object scenarioRoot = "scenario".equals(text(cell.get("altitude"))) && token.resumeExecutionId() == null
            ? token.input() : scenarioRootInput(text(cell.get("cellId")), token.parentExecutionId());
        Map<String, Object> execution = object(cell.get("execution"));
        if ("operation:for-each".equals(execution.get("authorityId"))) {
            return executeFold(cell, token.input(), cellExecutionId, rootExecutionId, scenarioRoot);
        }
        String slot = nullableText(execution.get("providerSlotId"));
        Map<String, Object> binding = slot == null ? null : bindings.get(slot);
        Provider provider = binding == null ? null : effectiveOptions.providers().get(text(binding.get("providerProfileId")));
        if ("physical".equals(text(cell.get("altitude"))) && Boolean.TRUE.equals(execution.get("observational"))) {
            if (slot != null && binding == null) {
                throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'.");
            }
            return new Executed(new ProviderOutcome(token.input(), inferVariant(token.input(), cell), "completed"), null);
        }
        if (slot != null && (binding == null || provider == null)) {
            throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'.");
        }
        if (provider == null && !"junction".equals(text(execution.get("kind")))) {
            throw new IllegalStateException("UNDECLARED_EXECUTION_MECHANIC: '" + cell.get("cellId") + "'.");
        }
        if ("provider".equals(text(cell.get("altitude")))) {
            portInputByProviderCell.put(text(cell.get("cellId")), token.input());
        }
        Object decompositionInput = token.decompositionInputs() != null && !token.decompositionInputs().isEmpty()
            ? token.decompositionInputs().get(token.decompositionInputs().size() - 1) : null;
        String profile = binding != null ? text(binding.get("providerProfileId")) : null;
        ExecutionContext context = new ExecutionContext(
            text(graph.get("graphId")), text(cell.get("cellId")), cellExecutionId, rootExecutionId, profile,
            execution.get("configuration") instanceof Map<?, ?> raw ? object(raw) : null,
            nullableText(execution.get("primitiveProfileId")), scenarioRoot, null,
            nullableText(cell.get("altitude")), nullableText(execution.get("kind")),
            decompositionInput, token.iterationId(), effectiveOptions.effectSink());
        if (provider == null && "junction".equals(text(execution.get("kind")))
            && "junction:boolean-selection.v1".equals(text(execution.get("authorityId")))) {
            return new Executed(new ProviderOutcome(token.input(), truthy(token.input()) ? "TRUE" : "FALSE", "completed"), profile);
        }
        if (provider == null) {
            return new Executed(providerOutcome(token.input(), cell), profile);
        }
        Object invocationInput = "physical".equals(text(cell.get("altitude"))) && cell.get("parentCellId") != null
            ? portInputByProviderCell.getOrDefault(text(cell.get("parentCellId")), token.input())
            : token.input();
        try {
            return new Executed(providerOutcome(provider.execute(invocationInput, context), cell), profile);
        } catch (Exception error) {
            Map<String, Object> value = new LinkedHashMap<>();
            value.put("code", "CELL_EXECUTION_FAILED");
            value.put("message", error.getMessage() != null ? error.getMessage() : String.valueOf(error));
            return new Executed(new ProviderOutcome(value, "FAILURE", "failed"), profile);
        }
    }

    private Executed executeFold(Map<String, Object> cell, Object input, String cellExecutionId, String rootExecutionId, Object scenarioRoot) throws Exception {
        Map<String, Object> execution = object(cell.get("execution"));
        Map<String, Object> configuration = execution.get("configuration") instanceof Map<?, ?> raw ? object(raw) : Map.of();
        Object collection = valueAtPath(input, text(configuration.get("collectionValuePath")));
        if (!(collection instanceof List<?> items)) {
            Map<String, Object> value = new LinkedHashMap<>();
            value.put("code", "FOR_EACH_COLLECTION_REJECTED");
            value.put("path", configuration.get("collectionValuePath"));
            return new Executed(new ProviderOutcome(value, "FAILURE", "failed"), null);
        }
        if (!admit(nullableText(configuration.get("collectionContractId")), collection, "input", text(cell.get("cellId")))) {
            return new Executed(new ProviderOutcome(input, "INPUT_REJECTED", "rejected"), null);
        }
        Object maximumValue = configuration.get("maximumIterations");
        int maximum = maximumValue instanceof Number number ? number.intValue() : 0;
        if (!isInteger(maximumValue) || maximum < 1 || items.size() > maximum) {
            throw new IllegalStateException("FOR_EACH_BOUND_EXCEEDED: '" + cell.get("cellId") + "'.");
        }
        String slot = nullableText(execution.get("providerSlotId"));
        Map<String, Object> binding = slot == null ? null : bindings.get(slot);
        Provider provider = binding == null ? null : effectiveOptions.providers().get(text(binding.get("providerProfileId")));
        if (binding == null || provider == null) {
            throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'.");
        }
        String profile = text(binding.get("providerProfileId"));
        List<Object> results = new ArrayList<>();
        for (int index = 0; index < items.size(); index++) {
            if (!admit(nullableText(configuration.get("elementContractId")), items.get(index), "input", text(cell.get("cellId")))) {
                return new Executed(new ProviderOutcome(input, "INPUT_REJECTED", "rejected"), null);
            }
            ExecutionContext context = new ExecutionContext(
                text(graph.get("graphId")), text(cell.get("cellId")), cellExecutionId, rootExecutionId, profile,
                configuration, nullableText(execution.get("primitiveProfileId")), scenarioRoot, index,
                nullableText(cell.get("altitude")), nullableText(execution.get("kind")),
                null, null, effectiveOptions.effectSink());
            results.add(providerOutcome(provider.execute(items.get(index), context), cell).outcomeValue());
        }
        return new Executed(new ProviderOutcome(results, "SUCCESS", "completed"), profile);
    }

    private List<Map<String, Object>> selectEdges(
        Map<String, Object> cell,
        ProviderOutcome completed,
        Map<String, Integer> recurrenceCount,
        Map<String, Integer> recurrenceLimit
    ) {
        String variant = completed.outcomeVariant();
        String disposition = completed.disposition();
        List<Map<String, Object>> candidates = new ArrayList<>();
        for (Map<String, Object> edge : outgoing.getOrDefault(text(cell.get("cellId")), List.of())) {
            String kind = text(edge.get("kind"));
            if ("failed".equals(disposition) || "rejected".equals(disposition)) {
                if ("failure".equals(kind) || ("selection".equals(kind) && variant.equals(edge.get("selectsVariant")))) candidates.add(edge);
            } else if ("cancelled".equals(disposition)) {
                if ("cancellation".equals(kind)) candidates.add(edge);
            } else if (!"failure".equals(kind) && !"cancellation".equals(kind)) {
                candidates.add(edge);
            }
        }
        List<Map<String, Object>> selections = new ArrayList<>();
        for (Map<String, Object> edge : candidates) if ("selection".equals(edge.get("kind"))) selections.add(edge);
        if (!selections.isEmpty()) {
            List<Map<String, Object>> matched = new ArrayList<>();
            for (Map<String, Object> edge : selections) if (variant.equals(edge.get("selectsVariant"))) matched.add(edge);
            Map<String, Object> group = null;
            for (Map<String, Object> candidateGroup : objects(graph.get("edgeGroups"))) {
                String groupId = text(candidateGroup.get("groupId"));
                boolean used = false;
                for (Map<String, Object> edge : selections) {
                    if (groupId.equals(edge.get("groupId"))) { used = true; break; }
                }
                if (used) { group = candidateGroup; break; }
            }
            Map<String, Object> fallback = null;
            if (group != null && group.get("defaultEdgeId") != null) {
                for (Map<String, Object> edge : selections) {
                    if (text(group.get("defaultEdgeId")).equals(text(edge.get("edgeId")))) { fallback = edge; break; }
                }
            }
            if (!matched.isEmpty()) {
                candidates = matched;
            } else if (fallback != null) {
                candidates = new ArrayList<>(List.of(fallback));
            } else {
                List<Map<String, Object>> withoutSelection = new ArrayList<>();
                for (Map<String, Object> edge : candidates) if (!"selection".equals(edge.get("kind"))) withoutSelection.add(edge);
                candidates = withoutSelection;
            }
        }
        List<Map<String, Object>> recurrence = new ArrayList<>();
        for (Map<String, Object> edge : candidates) {
            if ("recurrence".equals(edge.get("kind")) && variant.equals(edge.get("selectsVariant"))) recurrence.add(edge);
        }
        for (Map<String, Object> edge : recurrence) {
            String authorityId = text(edge.get("recurrenceAuthorityId"));
            int count = recurrenceCount.merge(authorityId, 1, Integer::sum);
            int limit = recurrenceLimit.containsKey(authorityId)
                ? recurrenceLimit.get(authorityId)
                : (recurrences.get(authorityId).get("maximumIterations") instanceof Number maximum ? maximum.intValue() : 0);
            if (count > limit) throw new IllegalStateException("RECURRENCE_BOUND_EXCEEDED: '" + authorityId + "'.");
        }
        List<Map<String, Object>> result = !recurrence.isEmpty() ? recurrence : withoutRecurrence(candidates, variant);
        result.sort(Comparator.comparing(edge -> text(edge.get("edgeId"))));
        return result;
    }

    private static List<Map<String, Object>> withoutRecurrence(List<Map<String, Object>> candidates, String variant) {
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> edge : candidates) {
            if (!"recurrence".equals(edge.get("kind")) || variant.equals(edge.get("selectsVariant"))) result.add(edge);
        }
        return result;
    }

    private static String declaredOutcomeClassification(Map<String, Object> cell, String completedVariant) {
        if (completedVariant == null) return null;
        Object declared = object(cell.get("outcome")).get("variantClassifications");
        if (!(declared instanceof Map<?, ?> classifications)) return null;
        Object classification = classifications.get(completedVariant);
        return "success".equals(classification) || "failure".equals(classification) ? text(classification) : null;
    }

    // The declared display entry status. A declared classification wins; only an
    // undeclared variant falls back to the mechanical disposition. The kernel
    // states the status token, never a glyph.
    private static String entryStatus(String classification, String disposition) {
        if ("success".equals(classification)) return "completed";
        if ("failure".equals(classification)) return "failed";
        if (disposition == null || disposition.isEmpty()) return "unobserved";
        return "completed".equals(disposition) ? "completed" : "failed";
    }

    private static String admissionStatus(String admission) {
        if ("admitted".equals(admission)) return "completed";
        if ("rejected".equals(admission) || "cancelled".equals(admission)) return "failed";
        return "unobserved";
    }

    // The declared per-event address and display entry: the declared status
    // token and the declared semantic address as its text. No prose is composed.
    private static void attachSemanticAddress(Map<String, Object> testimony, Map<String, Object> cell, String admission) {
        Object declaredAddress = cell.get("semanticAddress");
        if (!(declaredAddress instanceof String semanticAddress) || semanticAddress.isEmpty()) return;
        testimony.put("semanticAddress", semanticAddress);
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("status", admission == null
            ? entryStatus(nullableText(testimony.get("outcomeClassification")), nullableText(testimony.get("disposition")))
            : admissionStatus(admission));
        entry.put("text", semanticAddress);
        if (admission != null) entry.put("admission", admission);
        testimony.put("display", Map.of("entry", entry));
    }

    private static Map<String, Object> providerEvidenceFor(Map<String, Object> cell, ProviderOutcome completed) {
        String altitude = nullableText(cell.get("altitude"));
        if (!"provider".equals(altitude) && !"physical".equals(altitude)) return null;
        if (!(completed.outcomeValue() instanceof Map<?, ?> value)) return null;
        Map<String, Object> evidence = new LinkedHashMap<>();
        if (value.get("reachedStage") instanceof String reachedStage && PROVIDER_EVIDENCE_TOKEN.matcher(reachedStage).matches()) {
            evidence.put("reachedStage", reachedStage);
        }
        if (isInteger(value.get("exchangeCount")) && ((Number) value.get("exchangeCount")).longValue() >= 0) {
            evidence.put("exchangeCount", value.get("exchangeCount"));
        }
        if (value.get("transportDisposition") instanceof String transportDisposition
            && PROVIDER_EVIDENCE_TOKEN.matcher(transportDisposition).matches()) {
            evidence.put("transportDisposition", transportDisposition);
        }
        if (value.get("redactionVerified") instanceof Boolean redactionVerified) {
            evidence.put("redactionVerified", redactionVerified);
        }
        if (isInteger(value.get("httpStatus")) && ((Number) value.get("httpStatus")).longValue() >= 0) {
            evidence.put("httpStatus", value.get("httpStatus"));
        }
        return evidence.isEmpty() ? null : evidence;
    }

    private static ProviderOutcome providerOutcome(Object value, Map<String, Object> cell) {
        if (value instanceof ProviderOutcome outcome) {
            return new ProviderOutcome(
                outcome.outcomeValue(),
                outcome.outcomeVariant() != null ? outcome.outcomeVariant() : inferVariant(outcome.outcomeValue(), cell),
                outcome.disposition() != null ? outcome.disposition() : "completed");
        }
        return new ProviderOutcome(value, inferVariant(value, cell), "completed");
    }

    private static String inferVariant(Object value, Map<String, Object> cell) {
        if (value instanceof Boolean flag) return flag ? "TRUE" : "FALSE";
        List<String> variants = strings(object(cell.get("outcome")).get("variants"));
        if (value instanceof String routed && variants.contains(routed)) return routed;
        if (value instanceof Map<?, ?>) {
            for (String key : List.of("outcomeVariant", "variant", "route", "disposition", "status", "kind")) {
                String candidate = nullableText(object(value).get(key));
                if (candidate != null) return candidate;
            }
        }
        return variants.size() == 1 ? variants.get(0) : "SUCCESS";
    }

    private static boolean truthy(Object value) {
        if (value == null) return false;
        if (value instanceof Boolean flag) return flag;
        if (value instanceof String string) return !string.isEmpty();
        if (value instanceof Number number) return number.doubleValue() != 0;
        return true;
    }

    private static Object valueAtPath(Object value, String declaredPath) {
        List<String> segments = new ArrayList<>();
        if (declaredPath.startsWith("/")) {
            for (String segment : declaredPath.substring(1).split("/", -1)) {
                segments.add(segment.replace("~1", "/").replace("~0", "~"));
            }
        } else {
            segments.addAll(List.of(declaredPath.split("\\.")));
        }
        Object current = value;
        for (String segment : segments) {
            if (segment.isEmpty()) continue;
            if (current instanceof List<?> list) {
                try {
                    int index = Integer.parseInt(segment);
                    if (index < 0 || index >= list.size()) return null;
                    current = list.get(index);
                } catch (NumberFormatException error) {
                    return null;
                }
            } else if (current instanceof Map<?, ?> map) {
                if (!map.containsKey(segment)) return null;
                current = map.get(segment);
            } else {
                return null;
            }
        }
        return current;
    }

    private boolean admit(String contractId, Object value, String direction, String cellId) throws Exception {
        if (effectiveOptions.admitContract() == null) return true;
        return effectiveOptions.admitContract().admit(contractId, value, direction, cellId);
    }

    private static Token token(
        String cellId,
        Object input,
        String parentExecutionId,
        Map<String, Object> incomingEdge,
        String resumeExecutionId,
        Object resumeInput,
        String iterationId,
        List<String> returnIterationIds,
        List<Object> decompositionInputs,
        boolean cancellationRouted
    ) {
        return new Token(cellId, input, parentExecutionId, incomingEdge, resumeExecutionId, resumeInput,
            iterationId, returnIterationIds, decompositionInputs, cancellationRouted);
    }

    private static List<String> appendString(List<String> values, String value) {
        List<String> result = new ArrayList<>(values == null ? List.of() : values);
        result.add(value);
        return result;
    }

    private static List<Object> appendObject(List<Object> values, Object value) {
        List<Object> result = new ArrayList<>(values == null ? List.of() : values);
        result.add(value);
        return result;
    }

    private static boolean isInteger(Object value) {
        return value instanceof Byte || value instanceof Short || value instanceof Integer || value instanceof Long;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) { return (Map<String, Object>) value; }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> objects(Object value) { return (List<Map<String, Object>>) value; }

    private static List<String> strings(Object value) {
        if (!(value instanceof List<?> values)) return new ArrayList<>();
        return new ArrayList<>(values.stream().map(String::valueOf).toList());
    }

    private static String text(Object value) { return String.valueOf(value); }
    private static String nullableText(Object value) { return value == null ? null : String.valueOf(value); }
}
