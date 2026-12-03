package scenario.kernel.kernel.bootstrap;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.function.Supplier;
import scenario.kernel.platform.SemanticExecutionGraphDeclaredChangeProvider;

/**
 * The kernel carrier's declared operation vocabulary and command execution
 * (python {@code kernel/bootstrap/command_carrier.py}, csharp
 * {@code bootstrap/CommandCarrier.cs}).
 *
 * <p>The verbs, the entity each addresses, the input contract, the reader
 * capability and the presentation options are one admitted authority document
 * (the operation vocabulary), and the delivery, request and option rules are the
 * declared CLI invocation contract's; this class holds no operation table and no
 * admission rule of its own. A new operation is a row there, not a dispatch rule
 * here.
 *
 * <p>An admitted envelope executes through declared reads and the declared graph
 * runner: the operation's declared execution class selects the mechanism (an
 * invocation runs the selected capability through {@link InvocationBoot}, a
 * declared read serves the operation's declared reader). Every read goes through
 * the delivery's {@link DeclaredReadPort.DeclaredReads}, the provider the host
 * binds to the declared-read port (ADR-0020, rule D17).
 */
public final class CommandCarrier {
    /** The kernel's own command vocabulary authority, the ground its declared read names. */
    public static final String COMMAND_OPERATIONS_AUTHORITY_ID = "sda-kernel-command-operations.v1";
    public static final String COMMAND_OPERATIONS_READ_ID = "provider-authority";

    private CommandCarrier() {}

    /**
     * The host's process configuration a carrier executes under: the host's
     * provider authority (merged into the registry, D15), the host trusted
     * channel's verification material for a carried trusted context (null fails
     * the context closed; the kernel reads no environment, KV-005), and the host's
     * declared-change runner (the transaction is the host's, KV-001). Each member
     * may be null.
     */
    public record Host(
        Object providerAuthorityPath,
        Supplier<Map<String, Object>> trustedChannel,
        SemanticExecutionGraphDeclaredChangeProvider.DeclaredChangeExecutor executeDeclaredChange) {

        /** A host that declares none of them. */
        public static final Host NONE = new Host(null, null, null);

        Map<String, Object> verification() {
            return trustedChannel == null ? null : trustedChannel.get();
        }
    }

    /** The carrier the kernel entry delivers envelopes through, for a host that declares none of {@link Host}. */
    public static final CommandDelivery DELIVERY = delivery(Host.NONE);

    /** The carrier the kernel entry delivers envelopes through under one host's process configuration. */
    public static CommandDelivery delivery(Host host) {
        Host resolved = host == null ? Host.NONE : host;
        return new CommandDelivery() {
            @Override
            public Map<String, Object> readCommandOperations(DeclaredReadPort.DeclaredReads reads) throws Exception {
                return CommandCarrier.readCommandOperations(reads);
            }

            @Override
            public Map<String, Object> readCliInvocationContract(DeclaredReadPort.DeclaredReads reads) throws Exception {
                return CliInvocationContract.readCliInvocationContract(reads);
            }

            @Override
            public Map<String, Object> execute(Map<String, Object> envelope, CommandDelivery.Request request) throws Exception {
                return executeDatabaseCommand(envelope, request, resolved);
            }
        };
    }

    /**
     * One closed command envelope delivered on a declared-read provider alone:
     * the entry every kernel offers (node {@code deliverOnDeclaredReads}, python
     * {@code deliver_on_declared_reads}, csharp {@code DeliverOnDeclaredReadsAsync}).
     * The provider is what a host binds to the declared-read port (ADR-0020),
     * called with each read's identity and input; the delivery has no session of
     * its own, so no read reaches anything but the provider. The vocabulary and
     * the contract are supplied, as a host that resolved them supplies them.
     */
    public static Map<String, Object> deliverOnDeclaredReads(
        Map<String, Object> envelope, Map<String, Object> commandOperations, Map<String, Object> cliInvocationContract,
        java.util.function.BiFunction<String, Object, Object> read
    ) throws Exception {
        return deliverOnDeclaredReads(envelope, commandOperations, cliInvocationContract, read, null, null, null);
    }

    /** The same delivery with the host's observation sink and root, reading the process's own clock. */
    public static Map<String, Object> deliverOnDeclaredReads(
        Map<String, Object> envelope, Map<String, Object> commandOperations, Map<String, Object> cliInvocationContract,
        java.util.function.BiFunction<String, Object, Object> read, java.util.function.Consumer<Map<String, Object>> onObservation,
        String rootExecutionId
    ) throws Exception {
        return deliverOnDeclaredReads(envelope, commandOperations, cliInvocationContract, read, onObservation, rootExecutionId, null);
    }

    /**
     * The same delivery with the host's observation sink and the root execution
     * identity a nested child's delivery runs under; either may be null, and the
     * delivery then observes nothing or mints its own root. The host's clock, where
     * supplied, is every instant the delivery stamps (null: the process's own wall
     * clock, KV-006 debt).
     */
    public static Map<String, Object> deliverOnDeclaredReads(
        Map<String, Object> envelope, Map<String, Object> commandOperations, Map<String, Object> cliInvocationContract,
        java.util.function.BiFunction<String, Object, Object> read, java.util.function.Consumer<Map<String, Object>> onObservation,
        String rootExecutionId, java.time.Clock clock
    ) throws Exception {
        DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(
            (request, context) -> read.apply((String) request.get("readId"), request.get("input")), null);
        return DELIVERY.execute(envelope, new CommandDelivery.Request(
            RuntimeConfiguration.sdaKernelRoot(), reads, commandOperations, cliInvocationContract, onObservation, null,
            rootExecutionId, clock));
    }

    /**
     * The declared operation vocabulary. It is a declaration like any other: a
     * resident kernel reads it once per generation and pin, through the
     * envelope's declaration cache.
     */
    public static Map<String, Object> readCommandOperations(DeclaredReadPort.DeclaredReads reads) throws Exception {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("read", "command-operations");
        entry.put("authorityId", COMMAND_OPERATIONS_AUTHORITY_ID);
        return AuthorityRead.declared(reads, entry, () -> readDeclaredOperations(reads),
            value -> AuthorityRead.cast(DeclarationCache.copyJson(value)));
    }

    private static Map<String, Object> readDeclaredOperations(DeclaredReadPort.DeclaredReads reads) throws Exception {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("retainObjects", false);
        options.put("rowLimit", 10L);
        Map<String, Object> result = reads.read(COMMAND_OPERATIONS_READ_ID,
            Map.of("authorityId", COMMAND_OPERATIONS_AUTHORITY_ID), options);
        Object record = result.get("recordsets") instanceof List<?> recordsets && !recordsets.isEmpty()
            && recordsets.get(0) instanceof List<?> rows && !rows.isEmpty() ? rows.get(0) : null;
        if (!(record instanceof Map<?, ?> row)) {
            throw new IllegalStateException("COMMAND_OPERATIONS_AUTHORITY_NOT_DECLARED:" + COMMAND_OPERATIONS_AUTHORITY_ID);
        }
        Object document;
        try {
            document = AuthorityRead.contentDocument(row.get("content_bytes"));
        } catch (RuntimeException unreadable) {
            throw new IllegalStateException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + COMMAND_OPERATIONS_AUTHORITY_ID);
        }
        if (!(document instanceof Map<?, ?> declared) || !(declared.get("operations") instanceof Map<?, ?> operations)
            || operations.isEmpty()) {
            throw new IllegalStateException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED:" + COMMAND_OPERATIONS_AUTHORITY_ID);
        }
        Map<String, Object> vocabulary = new LinkedHashMap<>();
        vocabulary.put("operations", new LinkedHashMap<>(AuthorityRead.cast(operations)));
        vocabulary.put("defaultView", declared.get("defaultView") instanceof String view ? view : "meaning");
        vocabulary.put("defaultFormat", declared.get("defaultFormat") instanceof String format ? format : "text");
        return vocabulary;
    }

    /** A command envelope the declared vocabulary does not admit; the message is the refusal code. */
    public static final class DatabaseCommandRejected extends RuntimeException {
        private static final long serialVersionUID = 1L;

        public DatabaseCommandRejected(String code) {
            super(code);
        }

        public String code() {
            return getMessage();
        }
    }

    /**
     * Admits a closed envelope against the declared vocabulary and contract and
     * returns its request. Refusals carry the declared code.
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> validateDatabaseCommand(
        Object envelope, Map<String, Object> commandOperations, Map<String, Object> cliInvocationContract
    ) {
        if (!(commandOperations.get("operations") instanceof Map<?, ?>)) {
            throw new DatabaseCommandRejected("COMMAND_OPERATIONS_AUTHORITY_NOT_RESOLVED");
        }
        Map<String, Object> contract = CliInvocationContract.contractDocument(cliInvocationContract);
        CliInvocationContract.admitCommandOperations(commandOperations, contract);
        if (!CliInvocationContract.isDeclaredDelivery(envelope, contract)) {
            throw new DatabaseCommandRejected("DELIVERY_PROTOCOL_REJECTED");
        }
        Map<String, Object> delivery = (Map<String, Object>) envelope;
        if (delivery.containsKey(DeliveryObservation.DELIVERY_OBSERVATION_MEMBER)
            && !CliInvocationContract.admitsDeliveryObservation(
                delivery.get(DeliveryObservation.DELIVERY_OBSERVATION_MEMBER), contract)) {
            throw new DatabaseCommandRejected("DELIVERY_PROTOCOL_REJECTED");
        }
        Object request = delivery.get("request");
        Object operation = delivery.get("operation");
        Map<String, Object> spec = resolvedOperation(commandOperations, operation, request, contract);
        Object declaredVerb = spec != null && truthy(spec.get("verb")) ? spec.get("verb") : operation;
        if (spec == null
            || !(request instanceof Map<?, ?> requestMap)
            || !equal(requestMap.get("object"), spec.get("object"))
            || !equal(requestMap.get("verb"), declaredVerb)) {
            throw new DatabaseCommandRejected("DATABASE_OPERATION_NOT_OFFERED");
        }
        // The request shape is the contract's own admitted schema; the declared
        // member set, types and closed-object rule are data, never a carrier table.
        if (!CliInvocationContract.admitsRequest(request, contract)) {
            throw new DatabaseCommandRejected("DATABASE_COMMAND_REJECTED");
        }
        // The option rules are the contract's declared admission: which members the
        // operation offers, the views, formats and input types it admits, and the
        // refusal each breach carries.
        Map<String, Object> admitted = (Map<String, Object>) requestMap;
        String refusal = CliInvocationContract.requestRefusal(delivery, admitted, spec, commandOperations, contract);
        if (refusal != null) throw new DatabaseCommandRejected(refusal);
        return new LinkedHashMap<>(admitted);
    }

    /**
     * The declared operation a closed envelope names. The (object, verb) pair
     * resolves first through the contract's resolution expression; a retained
     * capability operation is keyed by its own operation name.
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> resolvedOperation(
        Map<String, Object> commandOperations, Object operation, Object request, Map<String, Object> contract
    ) {
        if (request instanceof Map<?, ?>) {
            Map<String, Object> found = CliInvocationContract.resolveOperation(commandOperations, request, contract);
            Object value = found == null ? null : found.get("value");
            if (value instanceof Map<?, ?> paired) return (Map<String, Object>) paired;
        }
        Object operations = commandOperations.get("operations");
        if (operations instanceof Map<?, ?> vocabulary && operation instanceof String name
            && vocabulary.get(name) instanceof Map<?, ?> direct) {
            return (Map<String, Object>) direct;
        }
        return null;
    }

    /** The declared spec for a request: the contract's resolution expression selects it by (object, verb). */
    private static Map<String, Object> declaredOperation(
        Map<String, Object> commandOperations, Object request, Map<String, Object> contract
    ) {
        if (!(request instanceof Map<?, ?>)) return null;
        Map<String, Object> found = CliInvocationContract.resolveOperation(commandOperations, request, contract);
        Object value = found == null ? null : found.get("value");
        return value instanceof Map<?, ?> paired ? AuthorityRead.cast(paired) : null;
    }

    /**
     * Executes one closed command envelope through declared reads and the
     * carrier. The vocabulary and the contract the request carries are used as
     * read for this delivery; absent, they are read under the delivery's reads.
     */
    public static Map<String, Object> executeDatabaseCommand(
        Map<String, Object> envelope, CommandDelivery.Request request, Host host
    ) throws Exception {
        Host resolved = host == null ? Host.NONE : host;
        DeclaredReadPort.DeclaredReads reads = request.reads();
        Map<String, Object> authority = request.commandOperations() != null
            ? request.commandOperations() : readCommandOperations(reads);
        Map<String, Object> contract = request.cliInvocationContract() != null
            ? request.cliInvocationContract() : CliInvocationContract.readCliInvocationContract(reads);
        Map<String, Object> admitted = validateDatabaseCommand(envelope, authority, contract);
        Map<String, Object> spec = resolvedOperation(authority, envelope.get("operation"), admitted, contract);
        if (spec == null) throw new DatabaseCommandRejected("DATABASE_OPERATION_NOT_OFFERED");
        Carrier carrier = new Carrier(request.sdaRoot(), reads, resolved, contract);
        // The operation's declared execution class selects the carrier mechanism:
        // an invocation executes the selected capability, a declared read serves
        // the operation's declared reader. No verb names a mechanism here.
        String execution = spec.get("execution") instanceof String declared ? declared : "declared-read";
        if (!"invocation".equals(execution)) return carrier.serveReaderOperation(admitted, authority, null, null);
        Map<String, Object> observedPlan = new LinkedHashMap<>();
        boolean capturesPlan = spec.get("formats") != null;
        // The operation row may declare a stop: the carrier returns the running
        // state once it carries the declared member, and the invocation stops
        // there (the declared compile-only verb stops at the compiled plan before
        // any dispatch). The stop is declared data, never a request member or a flag.
        String stopWhenStateMember = spec.get("stopWhen") instanceof Map<?, ?> declaredStop
            && declaredStop.get("stateMember") instanceof String member ? member : null;
        InvocationBoot.Invocation invocation = carrier.invocation(admitted)
            .onObservation(request.onObservation())
            .stopWhenStateMember(stopWhenStateMember)
            .outputContext(request.outputContext());
        if (request.rootExecutionId() != null) invocation.rootExecutionId(request.rootExecutionId());
        if (request.clock() != null) invocation.clock(request.clock());
        if (capturesPlan) {
            invocation.onPlan(state -> observedPlan.putIfAbsent("plan", DeclarationCache.copyJson(state)));
        }
        Map<String, Object> result = InvocationBoot.invokeDeclaredCapability(invocation);
        if (capturesPlan && admitted.get("format") != null) {
            return carrier.applyObservationPresentation(admitted, authority, result,
                observedPlan.get("plan") instanceof Map<?, ?> plan ? AuthorityRead.cast(plan) : null);
        }
        return result;
    }

    /**
     * The declared observation telemetry authority a telemetry delivery's result
     * carries (python {@code entry._read_observation_telemetry}): the reader's
     * outcome document, which the entry turns into the observation filter.
     */
    public static Object telemetryAuthority(Map<String, Object> telemetryResult) {
        Object outcome = telemetryResult == null ? null : telemetryResult.get("outcome");
        Object result = outcome instanceof Map<?, ?> resolved ? resolved.get("result") : null;
        return result instanceof Map<?, ?> document && document.get("outcome") != null ? document.get("outcome") : result;
    }

    /** One delivery's carrier: its root, reads, host configuration and admitted contract. */
    private static final class Carrier {
        private final Path sdaRoot;
        private final DeclaredReadPort.DeclaredReads reads;
        private final Host host;
        private final Map<String, Object> contract;

        private Carrier(Path sdaRoot, DeclaredReadPort.DeclaredReads reads, Host host, Map<String, Object> contract) {
            this.sdaRoot = sdaRoot;
            this.reads = reads;
            this.host = host;
            this.contract = contract;
        }

        private InvocationBoot.Invocation invocation(Map<String, Object> request) {
            return new InvocationBoot.Invocation(request, reads, sdaRoot)
                .providerAuthorityPath(host.providerAuthorityPath())
                .trustedVerification(host.verification())
                .executeDeclaredChange(host.executeDeclaredChange());
        }

        /**
         * Serves the declared presentation a named observation format selects. The
         * format names a declared operation; that operation's declared reader is
         * served over this observation's own captured plan and testimony without
         * executing the subject again, and the declared display transformation
         * emits the presentation document. The domain payload is never substituted
         * for the declared presentation.
         */
        private Map<String, Object> applyObservationPresentation(
            Map<String, Object> request, Map<String, Object> authority, Map<String, Object> result, Map<String, Object> plan
        ) throws Exception {
            String named = String.valueOf(request.get("format"));
            String operation = namedPresentationOperation(authority, named);
            if (operation == null) {
                if (CliInvocationContract.isFormatStyle(named, contract)) return result;
                throw new DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED");
            }
            if (!(((Map<?, ?>) authority.get("operations")).get(named) instanceof Map<?, ?> rawSpec)) {
                throw new DatabaseCommandRejected("CAPABILITY_FORMAT_NOT_OFFERED");
            }
            Map<String, Object> spec = AuthorityRead.cast(rawSpec);
            if (!(result.get("outcome") instanceof Map<?, ?> rawOutcome)) {
                throw new IllegalStateException("OBSERVATION_OUTCOME_NOT_RESOLVED");
            }
            Map<String, Object> outcome = AuthorityRead.cast(rawOutcome);
            Map<String, Object> observationResult = outcome.get("result") instanceof Map<?, ?> observed
                ? AuthorityRead.cast(observed) : null;
            Map<String, Object> presentationRequest = new LinkedHashMap<>();
            // The presentation is the declared operation's own object and verb.
            presentationRequest.put("object", spec.get("object"));
            presentationRequest.put("verb", spec.get("verb") instanceof String verb ? verb : named);
            presentationRequest.put("subject", DeclarationCache.copyJson(request.get("subject")));
            if (request.get("namespace") != null) {
                presentationRequest.put("namespace", DeclarationCache.copyJson(request.get("namespace")));
            }
            Map<String, Object> served = serveReaderOperation(presentationRequest, authority, observationResult, plan);
            if (!(served.get("outcome") instanceof Map<?, ?> servedOutcome)) {
                throw new IllegalStateException("DECLARED_PRESENTATION_NOT_SERVED:" + named);
            }
            if (servedOutcome.get("display") != null) outcome.put("display", DeclarationCache.copyJson(servedOutcome.get("display")));
            if (servedOutcome.get("result") instanceof Map<?, ?> servedResult) {
                Object nested = servedResult.get("outcome");
                outcome.put("circuitView", DeclarationCache.copyJson(nested instanceof Map<?, ?> ? nested : servedResult));
            }
            return result;
        }

        /**
         * Serves an operation's declared reader: the reader capability runs
         * through the declared graph runner with the reader input the operation
         * row declares, and the reader's declared display builds the presentation.
         */
        private Map<String, Object> serveReaderOperation(
            Map<String, Object> request, Map<String, Object> authority,
            Map<String, Object> testimony, Map<String, Object> plan
        ) throws Exception {
            int authoritiesFrom = reads.assembledAuthorities().size();
            Map<String, Object> spec = declaredOperation(authority, request, contract);
            if (spec == null) throw new IllegalStateException("DATABASE_OPERATION_NOT_OFFERED");
            String verb = String.valueOf(request.get("verb"));
            Object selectedScenarioId = request.get("scenario");
            if (selectedScenarioId == null && request.get("input") instanceof Map<?, ?> input
                && input.get("scenarioId") instanceof String candidate) {
                selectedScenarioId = candidate;
            }
            Map<String, Object> selection = new LinkedHashMap<>();
            selection.put("capabilityId", request.get("subject"));
            if (request.get("namespace") != null) selection.put("namespaceId", request.get("namespace"));
            if (selectedScenarioId != null) selection.put("scenarioId", selectedScenarioId);
            Object view = InvocationBoot.truthy(request.get("as")) ? request.get("as") : authority.get("defaultView");
            String readerCapability = declaredReader(spec, view);
            if (readerCapability == null) throw new IllegalStateException("CAPABILITY_READER_NOT_DECLARED:" + verb);
            AuthorityRead.Bundle bundle = AuthorityRead.readAuthority(
                reads, Map.of("capabilityId", readerCapability), false, "closure", false, null, null);
            Map<String, Object> selected = InvocationBoot.rootRow(bundle);
            // The declared request contract: a reader operation whose row declares a
            // request materializes that contract from its subject's execution (the
            // captured plan and testimony). An observation already executed its
            // subject, so the testimony it captured is served directly instead of
            // executing again. The carrier knows the declared builder, never the
            // operation's verb.
            Map<String, Object> readerRequest = null;
            if (spec.get("request") instanceof Map<?, ?> declaredRequest) {
                if (!"executed-testimony".equals(declaredRequest.get("build"))) {
                    throw new IllegalStateException("CAPABILITY_READER_REQUEST_NOT_RESOLVED:" + readerCapability);
                }
                if (!(declaredRequest.get("contractId") instanceof String contractId)) {
                    throw new IllegalStateException("CAPABILITY_READER_REQUEST_CONTRACT_NOT_DECLARED:" + readerCapability);
                }
                Map<String, Object> subjectPlan = plan;
                Map<String, Object> subjectOutcome = testimony;
                if (subjectOutcome == null) {
                    if (!(declaredRequest.get("execution") instanceof Map<?, ?> execution)) {
                        throw new IllegalStateException("CAPABILITY_READER_REQUEST_EXECUTION_NOT_DECLARED:" + readerCapability);
                    }
                    Map<String, Object> subjectRequest = new LinkedHashMap<>();
                    subjectRequest.put("object", execution.get("object"));
                    subjectRequest.put("verb", execution.get("verb"));
                    subjectRequest.put("subject", request.get("subject"));
                    for (String member : List.of("input", "inputType", "namespace")) {
                        if (request.get(member) != null) subjectRequest.put(member, request.get(member));
                    }
                    if (selectedScenarioId != null) subjectRequest.put("scenario", selectedScenarioId);
                    // The trusted context stays its own member: a reader operation that
                    // executes its subject under a context-bearing request carries the
                    // context into that invocation, where the boot's gate verifies it;
                    // it is never merged into the reader input.
                    if (request.get("trustedContext") != null) {
                        subjectRequest.put("trustedContext", DeclarationCache.copyJson(request.get("trustedContext")));
                    }
                    Map<String, Object> planHolder = new LinkedHashMap<>();
                    Map<String, Object> subjectResult = InvocationBoot.invokeDeclaredCapability(invocation(subjectRequest)
                        .onPlan(state -> {
                            if (state.get("canonicalGraph") instanceof Map<?, ?> canonical) planHolder.putIfAbsent("graph", canonical);
                        }));
                    Object resolved = subjectResult.get("outcome") instanceof Map<?, ?> subjectOutcomeMap
                        ? subjectOutcomeMap.get("result") : null;
                    subjectOutcome = resolved instanceof Map<?, ?> map ? AuthorityRead.cast(map) : null;
                    subjectPlan = planHolder.get("graph") instanceof Map<?, ?> graph ? AuthorityRead.cast(graph) : null;
                }
                readerRequest = executedTestimonyRequest(
                    contractId, request.get("subject"), selectedScenarioId, subjectOutcome, subjectPlan);
            }
            Map<String, Object> readerInput;
            if (readerRequest != null) {
                readerInput = readerRequest;
            } else {
                readerInput = new LinkedHashMap<>();
                if (request.get("subject") != null) {
                    // The reader's declared request names the subject by its own
                    // entity, declared on the operation row.
                    if (!(spec.get("subjectField") instanceof String subjectField) || subjectField.isEmpty()) {
                        throw new IllegalStateException("CAPABILITY_READER_SUBJECT_FIELD_NOT_DECLARED:" + verb);
                    }
                    readerInput.put(subjectField, request.get("subject"));
                }
                if (request.get("query") != null) readerInput.put("query", request.get("query"));
                if (selection.get("namespaceId") != null) readerInput.put("namespaceId", selection.get("namespaceId"));
                if (selectedScenarioId != null) readerInput.put("scenarioId", selectedScenarioId);
                // A declared reader operation may carry the canonical command input.
                if (request.get("input") != null) readerInput.put("input", request.get("input"));
                if (request.get("input") instanceof Map<?, ?> declaredInput && declaredInput.get("viewId") instanceof String viewId) {
                    readerInput.put("viewId", viewId);
                }
                // The operation's declared reader-input projection fixes the members
                // the declared read expects; a view entry may declare its own.
                applyInputProjection(readerInput, spec.get("readerInputProjection"));
                if (view instanceof String viewName && spec.get("viewInputProjection") instanceof Map<?, ?> projections) {
                    applyInputProjection(readerInput, projections.get(viewName));
                }
            }
            Map<String, Object> graphSource = AuthorityRead.cast(DeclarationCache.copyJson(bundle.graphSource()));
            graphSource.put("input", readerInput);
            DeclaredOperationCarrier.CarrierContext context = new DeclaredOperationCarrier.CarrierContext(sdaRoot, reads);
            context.providerAuthorityPath = host.providerAuthorityPath();
            Object outcome = DeclaredOperationCarrier.executeDeclaredCapability(
                DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER, graphSource, context);
            if (outcome instanceof Map<?, ?> failed
                && ("failed".equals(failed.get("disposition")) || "CELL_EXECUTION_FAILED".equals(failed.get("code")))) {
                String message = InvocationBoot.outcomeFailureMessage(AuthorityRead.cast(failed));
                throw new IllegalStateException(message != null ? message : "DECLARED_READ_FAILED");
            }
            // The declared display projection: the reader capability's own CLI
            // interface names a declared transformation, and the declared expression
            // builds the display document from the declared authority and the
            // read's outcome. The carrier composes no document of its own.
            Map<String, Object> cli = InvocationBoot.readCliConfiguration(bundle);
            Map<String, Object> display = InvocationBoot.declaredDisplay(graphSource, cli);
            display = display == null ? null : AuthorityRead.cast(DeclarationCache.copyJson(display));
            Map<String, Object> displayProjection = null;
            if (display != null && display.get("transformationId") instanceof String transformationId) {
                for (Object transformation : InvocationBoot.list(graphSource.get("semanticTransformations"))) {
                    if (transformation instanceof Map<?, ?> declared && transformationId.equals(declared.get("id"))) {
                        Map<String, Object> scope = new LinkedHashMap<>();
                        scope.put("selection", selection);
                        scope.put("selected", selected);
                        scope.put("scenarioInput", readerInput);
                        scope.put("authority", graphSource);
                        scope.put("plan", null);
                        scope.put("execution", outcome);
                        scope.put("reading", InvocationBoot.deriveReading(cli.get("readings"), request.get("observationAltitudes")));
                        scope.put("view", view);
                        displayProjection = new LinkedHashMap<>();
                        displayProjection.put("document", InvocationBoot.evaluate(declared.get("expression"), scope));
                        displayProjection.put("as", display.containsKey("as") ? display.get("as") : "json");
                        break;
                    }
                }
            }
            Map<String, Object> evidence = new LinkedHashMap<>();
            InvocationBoot.identityEvidence(evidence, bundle);
            evidence.put("authorities", AuthorityRead.authoritiesSince(reads, authoritiesFrom));
            boolean providerObject = "provider".equals(spec.get("object"));
            Map<String, Object> resolved = new LinkedHashMap<>();
            resolved.put("capabilityId", providerObject ? readerCapability
                : InvocationBoot.truthy(selection.get("capabilityId")) ? selection.get("capabilityId") : readerCapability);
            resolved.put("scenarioId", selected.get("scenario_id"));
            resolved.put("result", outcome);
            resolved.put("executions", new ArrayList<>());
            resolved.put("observations", new ArrayList<>());
            if (providerObject && request.get("subject") != null) resolved.put("providerId", request.get("subject"));
            if (spec.get("views") instanceof List<?>) resolved.put("view", view);
            if (displayProjection != null) {
                resolved.put("display", displayProjection);
            } else if (display != null) {
                resolved.put("display", display);
            }
            resolved.put("evidence", evidence);
            return InvocationBoot.terminated(resolved);
        }
    }

    private static String namedPresentationOperation(Map<String, Object> commandOperations, String name) {
        Object operations = commandOperations.get("operations");
        Object spec = operations instanceof Map<?, ?> vocabulary ? vocabulary.get(name) : null;
        Object reader = spec instanceof Map<?, ?> declared ? declared.get("reader") : null;
        return reader instanceof String text && !text.isEmpty() ? name : null;
    }

    /** The declared reader for the selected view: a view entry names it directly or with its input projection. */
    private static String declaredReader(Map<String, Object> spec, Object view) {
        if (view instanceof String viewName && spec.get("readers") instanceof Map<?, ?> readers) {
            Object entry = readers.get(viewName);
            if (entry instanceof String reader) return reader;
            if (entry instanceof Map<?, ?> declared && declared.get("reader") instanceof String reader) return reader;
        }
        return spec.get("reader") instanceof String reader ? reader : null;
    }

    private static void applyInputProjection(Map<String, Object> target, Object projection) {
        if (!(projection instanceof Map<?, ?> members)) return;
        for (Map.Entry<?, ?> member : members.entrySet()) {
            target.put(String.valueOf(member.getKey()), DeclarationCache.copyJson(member.getValue()));
        }
    }

    /** The declared {@code executed-testimony} reader request built from a subject's plan and testimony. */
    private static Map<String, Object> executedTestimonyRequest(
        String contractId, Object subject, Object scenarioId, Map<String, Object> testimony, Map<String, Object> plan
    ) {
        Object canonical = plan == null ? null : plan.get("canonicalGraph");
        Map<?, ?> planGraph = canonical instanceof Map<?, ?> graph ? graph : plan;
        List<Object> plannedCells = new ArrayList<>();
        for (Object cell : planGraph == null ? List.of() : InvocationBoot.list(planGraph.get("cells"))) {
            if (cell instanceof Map<?, ?> declared) {
                Map<String, Object> planned = new LinkedHashMap<>();
                planned.put("cellId", declared.get("cellId"));
                planned.put("parentCellId", declared.get("parentCellId"));
                planned.put("altitude", declared.get("altitude"));
                plannedCells.add(planned);
            }
        }
        Object cellTestimony = testimony == null ? null : testimony.get("cellTestimony");
        Object edgeTestimony = testimony == null ? null : testimony.get("edgeTestimony");
        Map<String, Object> payload = new LinkedHashMap<>();
        payload.put("capabilityId", DeclarationCache.copyJson(subject));
        payload.put("cellTestimony", cellTestimony instanceof List<?> ? DeclarationCache.copyJson(cellTestimony) : new ArrayList<>());
        payload.put("edgeTestimony", edgeTestimony instanceof List<?> ? DeclarationCache.copyJson(edgeTestimony) : new ArrayList<>());
        payload.put("plannedCells", plannedCells);
        if (scenarioId != null) payload.put("scenarioId", scenarioId);
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("contractId", contractId);
        request.put("payload", payload);
        return request;
    }

    private static boolean truthy(Object value) {
        if (value == null || Boolean.FALSE.equals(value)) return false;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Number number) return number.doubleValue() != 0;
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof java.util.List<?> list) return !list.isEmpty();
        return true;
    }

    private static boolean equal(Object left, Object right) {
        return left == null ? right == null : left.equals(right);
    }
}
