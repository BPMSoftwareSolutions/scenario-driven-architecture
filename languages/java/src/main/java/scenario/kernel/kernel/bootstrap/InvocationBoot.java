package scenario.kernel.kernel.bootstrap;

import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.platform.ExecutionGraphCaptured;
import scenario.kernel.platform.GraphNormalizer;
import scenario.kernel.platform.SemanticContractCatalogAdmission;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredChangeProvider;
import scenario.kernel.platform.SemanticExecutionGraphExecutionProvider;

/**
 * One end-to-end invocation of a declared capability (python
 * {@code kernel/bootstrap/invocation_boot.py}, csharp {@code bootstrap/InvocationBoot.cs}).
 *
 * <p>It owns the boot's irreducible mechanics: the declared execution-delivery
 * and authority reads, the trusted-context gate, the declared input binding, and
 * the carrier that resolves the declared operations to platform mechanics. The
 * declared meaning lives in the authority it reads; this class chooses none of
 * it.
 *
 * <p>Every read is one operation on the provider the host binds to the
 * declared-read port, through the delivery's {@link DeclaredReadPort.DeclaredReads}
 * (ADR-0020, rule D17). Python's database session, its session evidence, pinned
 * sessions, impersonation, connection strings, credential realization, boot
 * credentials and process isolation are ledgered debt (KV-001, KV-005, KV-006)
 * and have no counterpart here; the trusted channel's verification material is
 * supplied by the host, never read from the environment (KV-005).
 */
public final class InvocationBoot {
    /**
     * The declared read that resolves a projected application reference
     * ({@code {ref, digest}}) to the selected authority's document bytes. The ref
     * stays opaque; the boot names the declared read seam, never an estate
     * namespace.
     */
    public static final String PROJECTED_APPLICATION_DOCUMENT_READ_ID = "projected-application-document";

    // The declared observation projection the observe verb materializes; the
    // kernel's own ground identities, held by every kernel's boot.
    private static final String OBSERVE_VERB = "observe";
    private static final String OBSERVATION_PROJECTION_CAPABILITY = "read-observation-projection";
    private static final String OBSERVATION_PROJECTION_REQUEST = "observation-projection-request.v1";

    private static final SemanticTransformationEngine ENGINE = new SemanticTransformationEngine();

    private InvocationBoot() {}

    /** A request input the declared input mapping or contract refuses. */
    public static final class CapabilityInputError extends IllegalStateException {
        private static final long serialVersionUID = 1L;

        public CapabilityInputError(String code) {
            super(code);
        }
    }

    /** The host seam the projected capability invocation port resolves through. */
    @FunctionalInterface
    public interface DeclaredApplicationResolver {
        Map<String, Object> resolve(String reference, String digest) throws Exception;
    }

    /** The carrier host member that holds the boot's {@link DeliveryInvocation}. */
    public static final String DELIVERY_INVOCATION = "deliveryInvocation";

    /**
     * Re-enters a delivery's boot for a request-named nested child (python
     * {@code invoke_declared_capability_in_session}): the child reads through the
     * parent delivery's own declared reads under the parent's host configuration,
     * with its own root and the extended invocation chain.
     */
    @FunctionalInterface
    public interface DeliveryInvocation {
        Map<String, Object> invoke(Map<String, Object> request, List<String> invocationChain, String rootExecutionId,
            Consumer<Map<String, Object>> onObservation, Consumer<Map<String, Object>> onTestimony) throws Exception;
    }

    /** The boot a nested child of {@code delivery} runs through: the same reads, root path and host configuration. */
    public static DeliveryInvocation deliveryInvocation(Invocation delivery) {
        return (request, invocationChain, rootExecutionId, onObservation, onTestimony) -> invokeDeclaredCapability(
            new Invocation(request, delivery.reads, delivery.sdaRoot)
                .invocationChain(invocationChain)
                .rootExecutionId(rootExecutionId)
                .onObservation(onObservation)
                .onTestimony(onTestimony)
                .outputContext(Map.of("json", true))
                .providerAuthorityPath(delivery.providerAuthorityPath)
                .trustedVerification(delivery.trustedVerification)
                .executeDeclaredChange(delivery.executeDeclaredChange));
    }

    /** What one invocation runs with. Every member but the request, the reads and the root is optional. */
    public static final class Invocation {
        final Map<String, Object> request;
        final DeclaredReadPort.DeclaredReads reads;
        final Path sdaRoot;
        Consumer<Map<String, Object>> onObservation;
        Consumer<Map<String, Object>> onTestimony;
        Consumer<Map<String, Object>> onPlan;
        String stopWhenStateMember;
        Map<String, Object> outputContext;
        List<String> invocationChain;
        SemanticExecutionGraphDeclaredChangeProvider.DeclaredChangeExecutor executeDeclaredChange;
        String rootExecutionId;
        Object providerAuthorityPath;
        Map<String, Object> trustedVerification;
        java.time.Clock clock;

        public Invocation(Map<String, Object> request, DeclaredReadPort.DeclaredReads reads, Path sdaRoot) {
            this.request = request;
            this.reads = reads;
            this.sdaRoot = sdaRoot;
        }

        /** The delivery's observation sink; observation is never execution authority. */
        public Invocation onObservation(Consumer<Map<String, Object>> value) { onObservation = value; return this; }
        public Invocation onTestimony(Consumer<Map<String, Object>> value) { onTestimony = value; return this; }
        /** Receives the running state once, at plan capture. */
        public Invocation onPlan(Consumer<Map<String, Object>> value) { onPlan = value; return this; }
        /** The operation row's declared stop ({@code stopWhen.stateMember}). */
        public Invocation stopWhenStateMember(String value) { stopWhenStateMember = value; return this; }
        public Invocation outputContext(Map<String, Object> value) { outputContext = value; return this; }
        public Invocation invocationChain(List<String> value) { invocationChain = value; return this; }
        /** The host's declared-change runner (the transaction is the host's, KV-001). */
        public Invocation executeDeclaredChange(SemanticExecutionGraphDeclaredChangeProvider.DeclaredChangeExecutor value) {
            executeDeclaredChange = value;
            return this;
        }
        /** The carried root of a request-named nested child; a root invocation leaves it null. */
        public Invocation rootExecutionId(String value) { rootExecutionId = value; return this; }
        /** The host's clock every observed instant is read from; absent, the process's own wall clock (KV-006 debt). */
        public Invocation clock(java.time.Clock value) { clock = value; return this; }
        /** The host's provider authority, merged into the registry (D15). */
        public Invocation providerAuthorityPath(Object value) { providerAuthorityPath = value; return this; }
        /** The host trusted channel's verification material; null fails a carried context closed. */
        public Invocation trustedVerification(Map<String, Object> value) { trustedVerification = value; return this; }
    }

    /** The host seam the projected capability invocation port resolves an application reference through. */
    public static DeclaredApplicationResolver declaredApplicationResolver(DeclaredReadPort.DeclaredReads reads) {
        return (reference, digest) -> {
            Map<String, Object> input = new LinkedHashMap<>();
            input.put("ref", reference);
            input.put("digest", digest);
            Map<String, Object> result = reads.read(PROJECTED_APPLICATION_DOCUMENT_READ_ID, input, Map.of("rowLimit", 1L));
            if (!(result.get("recordsets") instanceof List<?> recordsets) || recordsets.isEmpty()
                || !(recordsets.get(0) instanceof List<?> first) || first.isEmpty()
                || !(first.get(0) instanceof Map<?, ?> row)) {
                return null;
            }
            if (!(AuthorityRead.contentDocument(row.get("content_bytes")) instanceof Map<?, ?> document)) {
                throw new IllegalStateException("PROJECTED_APPLICATION_DOCUMENT_NOT_OBJECT");
            }
            return AuthorityRead.cast(document);
        };
    }

    /** The capability's own CLI interface configuration: input mapping, display, readings. */
    public static Map<String, Object> readCliConfiguration(AuthorityRead.Bundle bundle) {
        if (bundle.graphSource().get("interfaceAuthority") instanceof Map<?, ?> interfaceAuthority) {
            for (Object declared : list(interfaceAuthority.get("interfaces"))) {
                if (declared instanceof Map<?, ?> entry && "cli".equals(entry.get("kind"))
                    && entry.get("configuration") instanceof Map<?, ?> configuration) {
                    return new LinkedHashMap<>(AuthorityRead.cast(configuration));
                }
            }
        }
        List<?> recordsets = list(bundle.authority().get("recordsets"));
        for (int index = 1; index <= 2 && index < recordsets.size(); index++) {
            for (Object record : list(recordsets.get(index))) {
                if (!(record instanceof Map<?, ?> row) || !(row.get("source_path") instanceof String sourcePath)
                    || !sourcePath.endsWith("interfaces.authority.json")
                    || !(row.get("content_bytes") instanceof Map<?, ?> content)
                    || !(content.get("base64") instanceof String encoded)) {
                    continue;
                }
                Object document;
                try {
                    document = JsonDocuments.parse(new String(Base64.getDecoder().decode(encoded), StandardCharsets.UTF_8));
                } catch (RuntimeException unreadable) {
                    continue;
                }
                if (document instanceof Map<?, ?> authority) {
                    for (Object declared : list(authority.get("interfaces"))) {
                        if (declared instanceof Map<?, ?> entry && "cli".equals(entry.get("kind"))
                            && entry.get("configuration") instanceof Map<?, ?> configuration) {
                            return new LinkedHashMap<>(AuthorityRead.cast(configuration));
                        }
                    }
                }
            }
        }
        return new LinkedHashMap<>();
    }

    /** The interface's declared reading whose altitudes cover every selected altitude, or {@code default}. */
    public static String deriveReading(Object readings, Object observationAltitudes) {
        List<?> selected = list(observationAltitudes);
        for (Object entry : list(readings)) {
            if (entry instanceof Map<?, ?> map && map.get("reading") instanceof String reading
                && map.get("altitudes") instanceof List<?> altitudes && altitudes.containsAll(selected)) {
                return reading;
            }
        }
        return "default";
    }

    /** One invocation through the delivery's declared reads. */
    public static Map<String, Object> invokeDeclaredCapability(Invocation invocation) throws Exception {
        Map<String, Object> request = invocation.request;
        DeclaredReadPort.DeclaredReads reads = invocation.reads;
        Consumer<Map<String, Object>> observe = value -> {
            if (invocation.onObservation == null) return;
            try {
                invocation.onObservation.accept(value);
            } catch (RuntimeException ignored) {
                // Observation is not execution authority.
            }
        };
        int authoritiesFrom = reads.assembledAuthorities().size();
        Map<String, Object> timings = new LinkedHashMap<>();
        timings.put("unit", "milliseconds");
        Map<String, Object> queries = new LinkedHashMap<>();
        timings.put("queries", queries);
        Phases phases = new Phases(observe, timings, invocation.clock);

        Map<String, Object> delivery = phases.measure("readExecutionDelivery", () -> DeliveryRead.readExecutionDelivery(reads));
        Map<String, Object> selection = new LinkedHashMap<>();
        selection.put("capabilityId", request.get("subject"));
        selection.put("target", delivery.get("defaultTarget"));
        Object requestScenarioId = truthy(request.get("scenarioId")) ? request.get("scenarioId") : request.get("scenario");
        if (requestScenarioId != null) selection.put("scenarioId", requestScenarioId);
        if (request.get("namespace") != null) selection.put("namespaceId", request.get("namespace"));
        AuthorityRead.Bundle bundle = phases.measure("readAuthority",
            () -> AuthorityRead.readAuthority(reads, selection, false, "closure", false, null, queries));
        Map<String, Object> cli = readCliConfiguration(bundle);
        Map<String, Object> selected = rootRow(bundle);

        // The invocation's trusted context, when the request carries one, is
        // verified against the resolved framing before any operation runs: an
        // invalid context is a non-execution outcome. The verified context and its
        // decision travel on the carrier so a request-named nested invocation
        // inherits a narrowed reference; a request that carries none is unchanged.
        Map<String, Object> trustedContext = null;
        Map<String, Object> trustedDecision = null;
        if (request.get("trustedContext") != null) {
            Map<String, Object> framing = new LinkedHashMap<>();
            framing.put("capabilityId", request.get("subject"));
            if (selected.get("namespace_id") != null) framing.put("namespace", selected.get("namespace_id"));
            if (selected.get("scenario_id") != null) framing.put("scenarioId", selected.get("scenario_id"));
            if (request.get("verb") != null) framing.put("operation", request.get("verb"));
            Map<String, Object> presented = new LinkedHashMap<>();
            presented.put("generation", bundle.authority().get("snapshotId"));
            presented.put("requestDigest", TrustedInvocationAuthority.trustedInvocationRequestDigest(request));
            Map<String, Object> decision = TrustedInvocationAuthority.verifyTrustedInvocation(
                request.get("trustedContext"), framing, presented, invocation.trustedVerification);
            if (!"allow".equals(decision.get("disposition"))) {
                throw TrustedInvocationAuthority.trustedInvocationRefusal(decision);
            }
            trustedContext = request.get("trustedContext") instanceof Map<?, ?> carried ? AuthorityRead.cast(carried) : null;
            trustedDecision = decision;
        }

        // The binding and admission gate execution only: a declared compile-only
        // stop returns the compiled plan before any cell runs, and the compiled
        // graph and its digest are a function of the declared sources, never the
        // invocation input (U12), so the compile-only path keeps the parsed input
        // verbatim.
        Object caseInput = canonicalInput(request, cli, bundle.graphSource(), invocation.stopWhenStateMember == null);

        // The observed testimony is admitted by its declared altitude. The
        // altitude vocabulary is the interface's declared readings' altitude
        // union; the requested altitudes are admitted against it where the
        // interface declares one.
        boolean observing = OBSERVE_VERB.equals(String.valueOf(request.get("verb")));
        Set<String> selectedAltitudes = null;
        Map<String, String> planAltitudes = new LinkedHashMap<>();
        boolean[] coverage = {false};
        if (observing) {
            Set<String> vocabulary = new LinkedHashSet<>();
            for (Object entry : list(cli.get("readings"))) {
                if (entry instanceof Map<?, ?> map) {
                    for (Object altitude : list(map.get("altitudes"))) vocabulary.add(String.valueOf(altitude));
                }
            }
            List<?> requested = request.get("observationAltitudes") instanceof List<?> altitudes ? altitudes : null;
            if (!vocabulary.isEmpty() && requested != null) {
                for (Object altitude : requested) {
                    if (!vocabulary.contains(String.valueOf(altitude))) {
                        throw new IllegalStateException("CAPABILITY_OBSERVATION_ALTITUDE_NOT_OFFERED");
                    }
                }
            }
            selectedAltitudes = new LinkedHashSet<>();
            if (requested != null) {
                for (Object altitude : requested) selectedAltitudes.add(String.valueOf(altitude));
            } else {
                selectedAltitudes.addAll(vocabulary);
            }
        }
        Set<String> altitudes = selectedAltitudes;

        Map<String, Object> graphSource = AuthorityRead.cast(DeclarationCache.copyJson(bundle.graphSource()));
        graphSource.put("input", caseInput);
        Map<String, Object> display = declaredDisplay(graphSource, cli);
        Map<String, Object> facts = new LinkedHashMap<>(invocation.outputContext != null
            ? invocation.outputContext : Map.of("envelope", true));
        facts.put("displayRequested", Boolean.TRUE.equals(request.get("display")));
        facts.put("displayAvailable", displayAvailable(display, graphSource));
        facts.put("formatRequested", request.get("format") != null);
        Object outputExperience = CommandOutput.resolveOutput(facts);

        Map<String, Object> captured = new LinkedHashMap<>();
        RuntimeException[] recordFailure = {null};
        // The instance's own root as the invocation will stamp it on its facts: the
        // carried root of a request-named nested child, otherwise the captured
        // canonical graph's run default root. It stays unheld while the runtime
        // holds no root; a root is never synthesized from declared sources.
        String[] instanceRoot = {invocation.rootExecutionId != null && !invocation.rootExecutionId.isEmpty()
            ? invocation.rootExecutionId : null};
        Map<String, Object> decided = trustedDecision;
        DeclaredOperationCarrier.StateObserver capture = (state, operation, binding) -> {
            if (!captured.containsKey("plan") && state instanceof Map<?, ?> stateMap
                && stateMap.get("canonicalGraph") instanceof Map<?, ?> stateGraph) {
                captured.put("plan", stateMap);
                // The declared public circuit record travels the observation
                // channel once, at plan capture: after compile and before
                // execution. A canonical graph the record cannot be built from is
                // kept and fails the invocation once the carrier returns.
                Map<String, Object> record = null;
                String rootIdentity = invocation.rootExecutionId != null
                    ? invocation.rootExecutionId : "execution:" + stateGraph.get("graphId");
                try {
                    record = ExecutionGraphCaptured.record(stateGraph, stateMap.get("canonicalGraphDigest"), rootIdentity);
                } catch (RuntimeException error) {
                    recordFailure[0] = error;
                }
                if (record != null) {
                    if (instanceRoot[0] == null) instanceRoot[0] = rootIdentity;
                    // The root's own admission evidence rides the observation
                    // channel immediately before the graph-capture observation; a
                    // nested child's admission is its own fact at the provider seam.
                    for (Map<String, Object> admission
                        : ExecutionFactEnvelope.rootAdmissionFacts(stateGraph, invocation.rootExecutionId, decided)) {
                        observe.accept(ExecutionFactEnvelope.stamp(admission, invocation.clock));
                    }
                    observe.accept(ExecutionFactEnvelope.stamp(record, invocation.clock));
                }
                if (altitudes != null && stateGraph.get("cells") instanceof List<?> cells) {
                    planAltitudes.clear();
                    for (Object cell : cells) {
                        if (cell instanceof Map<?, ?> cellMap && cellMap.get("cellId") instanceof String cellId) {
                            planAltitudes.put(cellId, cellMap.get("altitude") instanceof String altitude ? altitude : null);
                        }
                    }
                    coverage[0] = !planAltitudes.isEmpty() && altitudes.containsAll(planAltitudes.values());
                }
                if (invocation.onPlan != null) {
                    try {
                        invocation.onPlan.accept(AuthorityRead.cast(stateMap));
                    } catch (RuntimeException ignored) {
                        // State observation is not execution authority.
                    }
                }
            }
            if (!captured.containsKey("executionConfiguration") && binding != null
                && binding.get("configuration") instanceof Map<?, ?> configuration
                && configuration.get("overlayBindings") instanceof List<?>) {
                captured.put("executionConfiguration", configuration);
            }
        };

        Map<String, Object> host = new LinkedHashMap<>();
        host.put("resolveDeclaredApplication", declaredApplicationResolver(reads));
        host.put(DELIVERY_INVOCATION, deliveryInvocation(invocation));
        if (invocation.providerAuthorityPath != null) host.put("providerAuthorityPath", invocation.providerAuthorityPath);
        if (invocation.executeDeclaredChange != null) host.put("executeDeclaredChange", invocation.executeDeclaredChange);
        Consumer<Map<String, Object>> testimonySink = invocation.onTestimony;
        if (observing) {
            testimonySink = KernelObservation.createTestimonySink(altitudes, planAltitudes, () -> coverage[0], observe, invocation.clock);
        }
        DeclaredOperationCarrier.CarrierContext context = new DeclaredOperationCarrier.CarrierContext(invocation.sdaRoot, reads);
        context.deliveryTarget = String.valueOf(delivery.get("defaultTarget"));
        context.onState = capture;
        context.onTestimony = testimonySink;
        context.onObservation = invocation.onObservation;
        context.rootExecutionId = invocation.rootExecutionId;
        context.host = host;
        context.mechanics = bundle.mechanics();
        // The declared stop (`stopWhen.stateMember` on the operation row): the
        // carrier returns the running state once it carries the declared member,
        // so a compile-only verb stops at the compiled plan and no later
        // operation runs.
        String stopMember = invocation.stopWhenStateMember;
        if (stopMember != null) context.stopWhen = state -> state instanceof Map<?, ?> map && map.get(stopMember) instanceof Map<?, ?>;
        context.invocationChain = invocation.invocationChain != null
            ? invocation.invocationChain : List.of(String.valueOf(request.get("subject")));
        context.trustedContext = trustedContext;
        context.trustedDecision = trustedDecision;
        context.providerAuthorityPath = invocation.providerAuthorityPath;
        Object outcome = phases.measure("executeDeclaredGraph",
            () -> DeclaredOperationCarrier.executeDeclaredCapability(DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER,
                graphSource, context));

        if (stopMember != null) {
            // The output is the compiled circuit itself. A plan that did not
            // compile is a failure, never an empty or substitute circuit.
            Map<?, ?> compiled = outcome instanceof Map<?, ?> map ? map : null;
            Object planGraph = compiled == null ? null : compiled.get(stopMember);
            Object planDigest = compiled == null ? null : compiled.get("canonicalGraphDigest");
            if (!(planGraph instanceof Map<?, ?>) || !(planDigest instanceof String digest) || digest.isEmpty()) {
                throw new IllegalStateException("CAPABILITY_PLAN_NOT_COMPILED");
            }
            Map<String, Object> stopped = new LinkedHashMap<>();
            stopped.put("capabilityId", selection.get("capabilityId"));
            stopped.put("scenarioId", selected.get("scenario_id"));
            stopped.put("result", ExecutionGraphCaptured.record(planGraph, planDigest));
            stopped.put("evidence", new LinkedHashMap<>());
            return terminated(stopped);
        }
        if (recordFailure[0] != null) throw recordFailure[0];

        Map<String, Object> outcomeMap = outcome instanceof Map<?, ?> map ? AuthorityRead.cast(map) : Map.of();
        // The declared observation projection: the planned-versus-observed overlay
        // and the observed story are declared authority. It consumes the compiled
        // plan, the declared execution authority rows and the kernel testimony.
        Map<String, Object> observationProjection = null;
        if (observing && materializes(outputExperience)) {
            observationProjection = CommandTimeline.timed("observation-projection",
                () -> observationProjection(invocation, reads, selection, selected, graphSource, captured, outcomeMap));
        } else if (observing) {
            CommandTimeline.timed("observation-projection:deferred", () -> null);
        }
        Map<String, Object> displayProjection = null;
        Object plan = captured.get("plan");
        if (display != null && display.get("transformationId") instanceof String transformationId
            && Boolean.TRUE.equals(request.get("display"))) {
            displayProjection = CommandTimeline.timed("display-projection", () -> {
                for (Object transformation : list(graphSource.get("semanticTransformations"))) {
                    if (transformation instanceof Map<?, ?> declared && transformationId.equals(declared.get("id"))) {
                        Map<String, Object> scope = new LinkedHashMap<>();
                        scope.put("selection", selection);
                        scope.put("selected", selected);
                        scope.put("scenarioInput", caseInput);
                        scope.put("authority", graphSource);
                        scope.put("plan", plan);
                        scope.put("execution", outcome);
                        scope.put("reading", deriveReading(cli.get("readings"), request.get("observationAltitudes")));
                        Map<String, Object> projected = new LinkedHashMap<>();
                        projected.put("document", evaluate(declared.get("expression"), scope));
                        projected.put("as", display.containsKey("as") ? display.get("as") : "json");
                        return projected;
                    }
                }
                return null;
            });
        }
        // The invocation's result is assembled under its own lifecycle phase, as in
        // every kernel's boot: started before the evidence, completed before the
        // return fact.
        observe.accept(phases.phase("delivery-finalization", "started"));
        Map<String, Object> evidence = new LinkedHashMap<>();
        evidence.put("outputExperience", outputExperience);
        evidence.put("timings", timings);
        identityEvidence(evidence, bundle);
        evidence.put("authorities", AuthorityRead.authoritiesSince(reads, authoritiesFrom));
        Map<String, Object> graphIdentity = graphIdentity(plan, captured.get("executionConfiguration"),
            MechanicRegistry.read(invocation.sdaRoot, invocation.providerAuthorityPath));
        if (graphIdentity != null) evidence.put("graph", graphIdentity);
        String observedPathDigest = observing && outcomeMap.get("observedPathDigest") instanceof String digest ? digest : null;
        if (observedPathDigest != null) evidence.put("observedPathDigest", observedPathDigest);

        Map<String, Object> resolved = new LinkedHashMap<>();
        resolved.put("capabilityId", selection.get("capabilityId"));
        resolved.put("scenarioId", selected.get("scenario_id"));
        resolved.put("result", outcome);
        resolved.put("executions", new ArrayList<>());
        resolved.put("observations", new ArrayList<>());
        if (displayProjection != null) {
            resolved.put("display", displayProjection);
        } else if (display != null) {
            resolved.put("display", display);
        }
        if (observationProjection != null) {
            resolved.put("overlay", observationProjection.get("overlay"));
            resolved.put("story", observationProjection.get("story"));
        }
        if (observedPathDigest != null) resolved.put("observedPathDigest", observedPathDigest);
        resolved.put("evidence", evidence);
        Map<String, Object> result = terminated(resolved);
        observe.accept(phases.phase("delivery-finalization", "completed"));
        // The invocation's declared outcome is resolved and assembled. The return
        // fact rides the observation channel once, at this resolution and nowhere
        // else: every failure path above threw, so an invocation that never
        // resolved its outcome emits none.
        Map<String, Object> returnFact = ExecutionFactEnvelope.outcomeReturnedRecord(outcome, instanceRoot[0]);
        if (returnFact != null) observe.accept(ExecutionFactEnvelope.stamp(returnFact, invocation.clock));
        return result;
    }

    // ------------------------------------------------------------------ input binding

    /**
     * The invocation input: parsed JSON, or the declared input mapping's
     * canonical document admitted by its declared contract. With
     * {@code bindDeclaredInput} false (a compile-only stop) the parsed value is
     * kept verbatim.
     */
    static Object canonicalInput(Map<String, Object> request, Map<String, Object> cli, Object graphSource,
        boolean bindDeclaredInput) {
        if (!request.containsKey("input")) return null;
        return canonicalInputValue(graphSource, cli.get("input"), request.get("inputType"), request.get("input"),
            Map.of("bindDeclaredInput", bindDeclaredInput));
    }

    /**
     * One canonical input for the invocation, the entry every kernel carries
     * (node {@code canonicalInputValue}, python {@code canonical_input_value}, C#
     * {@code CanonicalInputValue}). With {@code bindDeclaredInput} false in the
     * options (a compile-only stop) the parsed value is kept verbatim.
     */
    public static Object canonicalInputValue(Object graphSource, Object declared, Object requestedType, Object raw,
        Object options) {
        boolean bindDeclaredInput = !(options instanceof Map<?, ?> declaredOptions
            && Boolean.FALSE.equals(declaredOptions.get("bindDeclaredInput")));
        Object declaredInput = declared;
        Object inputType = truthy(requestedType) ? requestedType
            : declaredInput instanceof Map<?, ?> declaredMap && truthy(declaredMap.get("type")) ? declaredMap.get("type") : "json";
        boolean mapping = declaredInputMapping(declaredInput);
        if ("json".equals(inputType)) {
            Object value;
            if (raw instanceof String text) {
                try {
                    value = JsonDocuments.parse(text);
                } catch (RuntimeException error) {
                    if (!bindDeclaredInput || !mapping) throw new CapabilityInputError("CAPABILITY_INPUT_JSON_REJECTED");
                    // An already-parsed JSON string is the scalar value itself, not raw text.
                    value = text;
                }
            } else {
                value = DeclarationCache.copyJson(raw);
            }
            if (!bindDeclaredInput || !mapping) return value;
            return bindJsonInput(AuthorityRead.cast(declaredInput), value, graphSource);
        }
        if (!(raw instanceof String text)) return DeclarationCache.copyJson(raw);
        if (!(inputType instanceof String type)) throw new CapabilityInputError("CAPABILITY_INPUT_TYPE_NOT_OFFERED");
        return buildCanonicalInput(declaredInput, type, text);
    }

    private static boolean declaredInputMapping(Object declared) {
        return declared instanceof Map<?, ?> map
            && map.get("contract") instanceof String contract && !contract.isEmpty()
            && map.get("path") instanceof String path && !path.isEmpty();
    }

    private static Map<String, Object> buildCanonicalInput(Object declared, String inputType, String raw) {
        if (!(declared instanceof Map<?, ?> mapping) || !(mapping.get("contract") instanceof String contract)
            || !(mapping.get("path") instanceof String path)) {
            throw new CapabilityInputError("CAPABILITY_INPUT_NOT_DECLARED");
        }
        // The declared input types are the contract's, admitted with the request; a
        // typed scalar is coerced by its native primitive, and a type no primitive
        // coerces is refused.
        Object value = switch (inputType) {
            case "number" -> Double.parseDouble(raw);
            case "boolean" -> "true".equals(raw);
            case "text" -> raw;
            default -> throw new CapabilityInputError("CAPABILITY_INPUT_TYPE_NOT_OFFERED");
        };
        Map<String, Object> canonical = new LinkedHashMap<>();
        canonical.put("contractId", contract);
        setInputPath(canonical, path, value);
        if (mapping.get("fields") instanceof Map<?, ?> fields) {
            for (Map.Entry<?, ?> field : fields.entrySet()) {
                if (field.getKey() instanceof String fieldPath) setInputPath(canonical, fieldPath, field.getValue());
            }
        }
        return canonical;
    }

    /**
     * Composes the canonical document from a parsed JSON value through the
     * declared input mapping (contract, path, declared fields) and admits it.
     */
    private static Map<String, Object> bindJsonInput(Map<String, Object> declared, Object value, Object graphSource) {
        String contract = String.valueOf(declared.get("contract"));
        String path = String.valueOf(declared.get("path"));
        if (value instanceof Map<?, ?> map && contract.equals(map.get("contractId"))) {
            Map<String, Object> canonical = AuthorityRead.cast(DeclarationCache.copyJson(map));
            admitCanonicalInput(graphSource, contract, canonical);
            return canonical;
        }
        Map<String, Object> canonical = new LinkedHashMap<>();
        canonical.put("contractId", contract);
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> container = canonical;
            String[] segments = path.split("\\.", -1);
            for (int index = 0; index < segments.length - 1; index++) {
                if (!(container.get(segments[index]) instanceof Map<?, ?>)) container.put(segments[index], new LinkedHashMap<>());
                container = AuthorityRead.cast(container.get(segments[index]));
            }
            for (Map.Entry<?, ?> member : map.entrySet()) {
                container.put(String.valueOf(member.getKey()), DeclarationCache.copyJson(member.getValue()));
            }
            canonical.put("contractId", contract);
        } else {
            setInputPath(canonical, path, DeclarationCache.copyJson(value));
        }
        if (declared.get("fields") instanceof Map<?, ?> fields) {
            for (Map.Entry<?, ?> field : fields.entrySet()) {
                if (field.getKey() instanceof String fieldPath) {
                    setInputPath(canonical, fieldPath, DeclarationCache.copyJson(field.getValue()));
                }
            }
        }
        admitCanonicalInput(graphSource, contract, canonical);
        return canonical;
    }

    /**
     * Admits the bound document through the same schema-contract admission the
     * graph execution path enforces; a value the declared contract refuses never
     * reaches a cell.
     */
    private static void admitCanonicalInput(Object graphSource, String contractId, Object value) {
        Map<String, Object> catalog = contractCatalog(graphSource);
        SemanticContractCatalogAdmission admission =
            new SemanticContractCatalogAdmission(catalog == null ? new LinkedHashMap<>() : catalog);
        if (!admission.admits(contractId, value)) {
            throw new CapabilityInputError("CAPABILITY_INPUT_JSON_REJECTED: '" + contractId + "'");
        }
    }

    /**
     * The declared contract catalog: the estate graph source carries its contract
     * authorities; a compiled plan carrier carries the same shape as a catalog.
     */
    private static Map<String, Object> contractCatalog(Object graphSource) {
        if (!(graphSource instanceof Map<?, ?> source)) return null;
        for (String key : List.of("contractCatalog", "contractAuthorities")) {
            if (source.get(key) instanceof Map<?, ?> catalog && catalog.get("contracts") instanceof Map<?, ?>) {
                return AuthorityRead.cast(catalog);
            }
        }
        return null;
    }

    private static void setInputPath(Map<String, Object> target, String path, Object value) {
        String[] segments = path.split("\\.", -1);
        Map<String, Object> current = target;
        for (int index = 0; index < segments.length - 1; index++) {
            if (!(current.get(segments[index]) instanceof Map<?, ?>)) current.put(segments[index], new LinkedHashMap<>());
            current = AuthorityRead.cast(current.get(segments[index]));
        }
        current.put(segments[segments.length - 1], value);
    }

    // ------------------------------------------------------------------ projections and evidence

    /** The capability's declared display: the last CLI interface that declares one, else the CLI configuration's. */
    static Map<String, Object> declaredDisplay(Map<String, Object> graphSource, Map<String, Object> cli) {
        Map<String, Object> display = null;
        if (graphSource.get("interfaceAuthority") instanceof Map<?, ?> interfaceAuthority) {
            for (Object declared : list(interfaceAuthority.get("interfaces"))) {
                if (declared instanceof Map<?, ?> entry && "cli".equals(entry.get("kind"))
                    && entry.get("configuration") instanceof Map<?, ?> configuration
                    && configuration.get("display") instanceof Map<?, ?> declaredDisplay) {
                    display = AuthorityRead.cast(declaredDisplay);
                }
            }
        }
        if (display == null && cli.get("display") instanceof Map<?, ?> declaredDisplay) display = AuthorityRead.cast(declaredDisplay);
        return display;
    }

    private static boolean displayAvailable(Map<String, Object> display, Map<String, Object> graphSource) {
        if (display == null || !truthy(display.get("transformationId"))) return false;
        for (Object transformation : list(graphSource.get("semanticTransformations"))) {
            if (transformation instanceof Map<?, ?> declared && display.get("transformationId").equals(declared.get("id"))) {
                return true;
            }
        }
        return false;
    }

    private static boolean materializes(Object outputExperience) {
        return outputExperience instanceof Map<?, ?> experience
            && experience.get("materialize") instanceof Map<?, ?> materialize
            && truthy(materialize.get("observationProjection"));
    }

    private static Map<String, Object> observationProjection(
        Invocation invocation,
        DeclaredReadPort.DeclaredReads reads,
        Map<String, Object> selection,
        Map<String, Object> selected,
        Map<String, Object> graphSource,
        Map<String, Object> captured,
        Map<String, Object> outcome
    ) throws Exception {
        AuthorityRead.Bundle projectionBundle = AuthorityRead.readAuthority(
            reads, Map.of("capabilityId", OBSERVATION_PROJECTION_CAPABILITY), false, "closure", false, null, null);
        Map<String, Object> projectionSource = AuthorityRead.cast(DeclarationCache.copyJson(projectionBundle.graphSource()));
        Map<?, ?> projectionPlan = captured.get("plan") instanceof Map<?, ?> plan ? plan : Map.of();
        Object projectionCanonical = projectionPlan.get("canonicalGraph");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("capabilityId", selection.get("capabilityId"));
        payload.put("scenarioId", selected.get("scenario_id"));
        payload.put("graphId", projectionCanonical instanceof Map<?, ?> canonical ? canonical.get("graphId") : null);
        Object planDigest = projectionPlan.get("canonicalGraphDigest");
        payload.put("canonicalGraphDigest", truthy(planDigest) ? planDigest : outcome.get("canonicalGraphDigest"));
        payload.put("observedPathDigest", outcome.get("observedPathDigest"));
        Map<String, Object> planMember = new LinkedHashMap<>();
        planMember.put("canonicalGraph", projectionCanonical);
        payload.put("plan", planMember);
        payload.put("scenarios", orEmpty(graphSource.get("scenarios")));
        payload.put("executionAuthorities", orEmpty(graphSource.get("executionAuthorities")));
        payload.put("cellTestimony", orEmpty(outcome.get("cellTestimony")));
        payload.put("edgeTestimony", orEmpty(outcome.get("edgeTestimony")));
        Map<String, Object> projectionInput = new LinkedHashMap<>();
        projectionInput.put("contractId", OBSERVATION_PROJECTION_REQUEST);
        projectionInput.put("payload", payload);
        projectionSource.put("input", projectionInput);
        DeclaredOperationCarrier.CarrierContext context = new DeclaredOperationCarrier.CarrierContext(invocation.sdaRoot, reads);
        context.host.put("resolveDeclaredApplication", declaredApplicationResolver(reads));
        context.mechanics = projectionBundle.mechanics();
        context.providerAuthorityPath = invocation.providerAuthorityPath;
        Object projection = DeclaredOperationCarrier.executeDeclaredCapability(
            DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER, projectionSource, context);
        if (projection instanceof Map<?, ?> projected
            && ("failed".equals(projected.get("disposition")) || "CELL_EXECUTION_FAILED".equals(projected.get("code")))) {
            String message = outcomeFailureMessage(AuthorityRead.cast(projected));
            throw new IllegalStateException(message != null ? message : "OBSERVATION_PROJECTION_FAILED");
        }
        if (!(projection instanceof Map<?, ?> projected)) return null;
        return projected.get("outcome") instanceof Map<?, ?> nested ? AuthorityRead.cast(nested) : AuthorityRead.cast(projected);
    }

    /**
     * The evidence names the plan the graph runner realized: the same rules, the
     * runner's and the registry's, through the same realization.
     */
    static Map<String, Object> graphIdentity(Object plan, Object executionConfiguration, Map<String, Object> registry) {
        if (!(plan instanceof Map<?, ?> planMap) || !(planMap.get("canonicalGraph") instanceof Map<?, ?> rawGraph)) return null;
        if (!(planMap.get("canonicalGraphDigest") instanceof String canonical)) return null;
        Map<String, Object> graph = AuthorityRead.cast(rawGraph);
        Map<String, Object> identity = new LinkedHashMap<>();
        identity.put("graphId", graph.get("graphId"));
        identity.put("canonicalGraphDigest", canonical);
        Map<String, Object> overlay = planMap.get("realizationOverlay") instanceof Map<?, ?> declared ? AuthorityRead.cast(declared) : null;
        if (overlay == null && executionConfiguration instanceof Map<?, ?> configuration) {
            Map<String, Object> rules = new LinkedHashMap<>();
            if (registry.get("overlayBindings") instanceof List<?> declaredRules) rules.put("declaredOverlayBindings", declaredRules);
            overlay = SemanticExecutionGraphExecutionProvider.realizeOverlay(graph, canonical, AuthorityRead.cast(configuration), rules);
        }
        if (overlay != null) identity.put("realizedGraphDigest", GraphNormalizer.realizedGraphDigest(graph, overlay));
        return identity;
    }

    /** The assembled authority's identity fields (D6): the identity the capability ran under. */
    static void identityEvidence(Map<String, Object> evidence, AuthorityRead.Bundle bundle) {
        evidence.put("authoritySource", "DATABASE");
        evidence.put("bodyStorage", "NOT_REQUESTED");
        evidence.put("managedAdmission", "NOT_REQUESTED");
        evidence.put("snapshotId", bundle.authority().get("snapshotId"));
        evidence.put("projectionDigest", bundle.authority().get("projectionDigest"));
        evidence.put("viewDefinitionDigest", bundle.authority().get("viewDefinitionDigest"));
    }

    /** The failure message a declared outcome carries, or null. */
    static String outcomeFailureMessage(Map<String, Object> outcome) {
        Map<?, ?> candidate = outcome.get("error") instanceof Map<?, ?> nested ? nested : outcome;
        for (String key : List.of("message", "errorCode", "code")) {
            if (candidate.get(key) instanceof String value && !value.isEmpty()) return value;
        }
        return null;
    }

    static Object evaluate(Object expression, Map<String, Object> scope) {
        if (!(expression instanceof Map<?, ?> declared)) return DeclarationCache.copyJson(expression);
        return ENGINE.transformInScope(AuthorityRead.cast(DeclarationCache.copyJson(declared)),
            AuthorityRead.cast(DeclarationCache.copyJson(scope)), null);
    }

    static Map<String, Object> terminated(Map<String, Object> outcome) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", "terminated");
        result.put("outcome", outcome);
        return result;
    }

    static Map<String, Object> rootRow(AuthorityRead.Bundle bundle) {
        List<?> recordsets = list(bundle.authority().get("recordsets"));
        if (recordsets.isEmpty() || !(recordsets.get(0) instanceof List<?> rows) || rows.isEmpty()
            || !(rows.get(0) instanceof Map<?, ?> row)) {
            throw new IllegalStateException("CAPABILITY_NOT_FOUND");
        }
        return AuthorityRead.cast(row);
    }

    private static Object orEmpty(Object value) {
        return truthy(value) ? value : new ArrayList<>();
    }

    static boolean truthy(Object value) {
        if (value == null || Boolean.FALSE.equals(value)) return false;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> items) return !items.isEmpty();
        if (value instanceof Number number) return number.doubleValue() != 0;
        return true;
    }

    static List<?> list(Object value) {
        return value instanceof List<?> items ? items : List.of();
    }

    /** The delivery phases: each one a timeline span, a started/completed/failed fact and a timing. */
    private static final class Phases {
        private final Consumer<Map<String, Object>> observe;
        private final Map<String, Object> timings;
        private final java.time.Clock clock;

        private Phases(Consumer<Map<String, Object>> observe, Map<String, Object> timings, java.time.Clock clock) {
            this.observe = observe;
            this.timings = timings;
            this.clock = clock;
        }

        <T> T measure(String name, CommandTimeline.Work<T> work) throws Exception {
            return CommandTimeline.timed(name, () -> {
                long started = System.nanoTime();
                observe.accept(phase(name, "started"));
                T value;
                try {
                    value = work.call();
                } catch (Exception | Error error) {
                    observe.accept(phase(name, "failed"));
                    // The failure is attributable on the lane, not only on stderr: the
                    // phase, the code and the bounded message travel as their own
                    // declared failure testimony.
                    observe.accept(ExecutionFactEnvelope.stamp(ExecutionFactEnvelope.failureTestimonyRecord(name, error.getMessage(), clock), clock));
                    throw error;
                }
                observe.accept(phase(name, "completed"));
                timings.put(name, (System.nanoTime() - started) / 1_000_000.0);
                return value;
            });
        }

        private Map<String, Object> phase(String name, String status) {
            Map<String, Object> fact = new LinkedHashMap<>();
            fact.put("observationType", "delivery-phase");
            fact.put("phase", name);
            fact.put("status", status);
            fact.put("observedAt", KernelObservation.timestamp(clock));
            return ExecutionFactEnvelope.stamp(fact, clock);
        }
    }
}
