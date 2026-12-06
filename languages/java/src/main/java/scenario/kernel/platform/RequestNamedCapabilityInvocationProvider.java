package scenario.kernel.platform;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredOperationCarrier;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.DeliveryLifetime;
import scenario.kernel.kernel.bootstrap.DeliveryRead;
import scenario.kernel.kernel.bootstrap.DeliveryScope;
import scenario.kernel.kernel.bootstrap.ExecutionFactEnvelope;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.KernelObservation;
import scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority;

/**
 * The Java body for the request-named capability invocation mechanic (python
 * {@code platform/request_named_capability_invocation_provider.py}, csharp
 * {@code bootstrap/RequestNamedCapabilityInvocationProvider.cs}): the generic
 * capability-invocation provider of ADR-0019 section 7, the resolver's own
 * recursion.
 *
 * <p>The target is named by the carrier at the declared {@code capabilityIdPath};
 * the target's request at the declared {@code requestPath} executes through the
 * same entry path a direct invocation uses. A carrier built by the invocation
 * boot holds the boot's {@link InvocationBoot.DeliveryInvocation}: the child
 * re-enters that boot, so its declared input mapping, its authority read, its
 * compiled graph and its scheduled cells resolve exactly as a direct invocation
 * resolves them, and every read is one operation on the parent delivery's own
 * {@link DeclaredReadPort.DeclaredReads} (ADR-0020, rule D17). This is the
 * conforming form of the branch KV-001 records in the other kernels, which adopt
 * the parent's pinned read session; java holds no session. A carrier that holds
 * no boot (a reader, a projection or a fixture carrier) keeps the
 * declared-operations route on the same reads.
 *
 * <p>The returned value is the declared invocation envelope: the named identity
 * at the declared path, the canonical kernel disposition, and the nested outcome
 * at the declared {@code resultPath}. No capability, scenario, contract or target
 * is named here; every choice is declared configuration.
 */
public final class RequestNamedCapabilityInvocationProvider {
    private static final String DATABASE_AUTHORITY_SOURCE = "DATABASE";
    private static final String RETAIN_NESTED_EXECUTION = "retain-nested-execution";
    private static final String TERMINATED_DISPOSITION = "terminated";
    private static final String NESTED_ADMISSION_TYPE = "nested-capability-invocation.v1";
    private static final Set<String> PROTOTYPE_SEGMENTS = Set.of("__proto__", "prototype", "constructor");
    // The delivery's lifetime travels with the child too: a child on the
    // parent's reads is part of the parent's delivery (D18).
    private static final List<String> CARRIED_HOST_MEMBERS =
        List.of("effectContext", "resolveDeclaredApplication", DeliveryLifetime.CONTEXT_MEMBER);

    private RequestNamedCapabilityInvocationProvider() {}

    /** The invoking graph cell's identity; a caller with no graph cell admits no child identity. */
    private record InvokingCell(Object cellId, String cellExecutionId, Object rootExecutionId) {}

    /** The scheduler-shaped factory the graph overlay binds. */
    public static SemanticExecutionGraphScheduler.Provider createRequestNamedCapabilityInvocationProvider(Map<String, Object> host) {
        Map<String, Object> resolvedHost = host == null ? Map.of() : host;
        return (input, context) -> new SemanticExecutionGraphScheduler.ProviderOutcome(
            invoke(declaredConfiguration(context == null ? null : context.configuration()), input, resolvedHost,
                invokingCell(context)));
    }

    /** The direct event-port entry a declared {@code invoke-port} operation resolves. */
    public static Object invokeRequestNamedCapability(
        Map<String, Object> configuration, Object input, Map<String, Object> context
    ) throws Exception {
        return invoke(declaredConfiguration(configuration), input, context == null ? Map.of() : context, null);
    }

    /**
     * The configured-target form (declared-read port rule D13): the binding's
     * configuration carries the target capability's graph source as data, and
     * the target runs with the input as its own through the declared graph runner
     * every delivery runs through, on the context's declared reads. The value is
     * the target's scenario output. A configuration that also carries the
     * runner's graph source ({@code runnerGraphSource}) runs through that runner,
     * which is never read, and reads no execution delivery: the configured form
     * then makes no read of its own. Under D17 the context of a provider bound at
     * the declared-read port carries no reads of its own, so a binding there that
     * carries no runner has its first read refused as unbound; the graph source
     * is still checked first.
     */
    public static Object invokeConfiguredCapability(
        Map<String, Object> configuration, Object input, Map<String, Object> context
    ) throws Exception {
        Map<String, Object> configured = declaredConfiguration(configuration);
        if (!(configured.get("graphSource") instanceof Map<?, ?> declared)) {
            throw new IllegalStateException("CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED");
        }
        Object runner = configured.get("runnerGraphSource");
        if (runner != null && !(runner instanceof Map<?, ?>)) {
            throw new IllegalStateException("CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID");
        }
        Map<String, Object> resolved = context == null ? Map.of() : context;
        DeclaredReadPort.DeclaredReads reads = declaredReads(resolved);
        DeclaredOperationCarrier.CarrierContext carrier = new DeclaredOperationCarrier.CarrierContext(sdaRoot(resolved), reads);
        carrier.providerAuthorityPath = resolved.get("providerAuthorityPath");
        // The delivery's lifetime reaches every provider the graphs realize (D18).
        Object lifetime = resolved.get(DeliveryLifetime.CONTEXT_MEMBER);
        if (lifetime != null) carrier.host.put(DeliveryLifetime.CONTEXT_MEMBER, lifetime);
        if (runner == null) {
            Map<String, Object> delivery = DeliveryRead.readExecutionDelivery(reads);
            carrier.deliveryTarget = delivery.get("defaultTarget") instanceof String target ? target : null;
        } else {
            DeclaredOperationCarrier.carryAuthority(carrier, DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER,
                cast(DeclarationCache.copyJson(runner)));
        }
        Map<String, Object> graphSource = cast(DeclarationCache.copyJson(declared));
        graphSource.put("input", DeclarationCache.copyJson(input));
        Object outcome = DeclaredOperationCarrier.executeDeclaredCapability(
            DeclaredOperationCarrier.DECLARED_GRAPH_RUNNER, graphSource, carrier);
        Map<String, Object> wrapped = new LinkedHashMap<>();
        wrapped.put("result", outcome);
        return scenarioOutput(wrapped);
    }

    /**
     * The declared scenario output law (csharp {@code KernelEntry.ScenarioOutput}):
     * the delivery envelope carries the declared scenario output as
     * {@code outcome.result}; when that result is the graph scheduler's record the
     * declared output is its terminal {@code outcome} member, and otherwise the
     * carrier result itself is the declared output.
     */
    public static Object scenarioOutput(Object outcome) {
        if (!(outcome instanceof Map<?, ?> map)) return outcome;
        Object result = map.get("result");
        if (!(result instanceof Map<?, ?> record)) return result;
        if (record.containsKey("cellTestimony") || record.containsKey("edgeTestimony")) return record.get("outcome");
        return result;
    }

    private static Object invoke(
        Map<String, Object> configuration, Object input, Map<String, Object> host, InvokingCell invokingCell
    ) throws Exception {
        String capabilityIdPath = declaredPath(configuration, "capabilityIdPath");
        String requestPath = declaredPath(configuration, "requestPath");
        String resultPath = declaredPath(configuration, "resultPath");
        if (!(configuration.get("authoritySource") instanceof String authoritySource)) {
            throw new IllegalStateException("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_DECLARED");
        }
        if (!DATABASE_AUTHORITY_SOURCE.equals(authoritySource)) {
            throw new IllegalStateException("REQUEST_NAMED_INVOCATION_AUTHORITY_SOURCE_NOT_SUPPORTED:" + authoritySource);
        }
        if (!(configuration.get("lineageMode") instanceof String lineageMode)) {
            throw new IllegalStateException("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_NOT_DECLARED");
        }
        if (!RETAIN_NESTED_EXECUTION.equals(lineageMode)) {
            throw new IllegalStateException("REQUEST_NAMED_INVOCATION_LINEAGE_MODE_UNSUPPORTED:" + lineageMode);
        }
        String capabilityId = declaredString(input, capabilityIdPath);
        if (capabilityId == null) {
            throw new IllegalStateException("REQUEST_NAMED_INVOCATION_CAPABILITY_ID_MISSING:" + capabilityIdPath);
        }
        List<String> invocationChain = new ArrayList<>();
        if (host.get("invocationChain") instanceof List<?> declaredChain) {
            for (Object member : declaredChain) invocationChain.add(String.valueOf(member));
        }
        if (invocationChain.contains(capabilityId)) throw new IllegalStateException("ESTATE_COMPOSITION_CYCLE:" + capabilityId);
        String namespaceId = declaredString(input, optionalPath(configuration, "namespacePath"));
        String scenarioId = declaredString(input, optionalPath(configuration, "scenarioPath"));
        Object suppliedRequest = valueAt(input, requestPath);
        // A capability the current delivery declares a crossing for, in a language
        // other than this kernel's, is executed by the host on a kernel of that
        // language (resident delivery R6), never in-process. Its answered outcome
        // is composed exactly as an in-process nested delivery's, and a crossed
        // failure is this invocation's failure. It emits no admission fact of its
        // own: the executing kernel's delivery is its own execution, and the
        // invocation line is the crossing's record.
        String crossing = DeliveryScope.declaredCrossing(capabilityId);
        if (crossing != null && !DeliveryScope.KERNEL_LANGUAGE.equals(crossing)) {
            Object crossedOutcome = cross(crossing, capabilityId, suppliedRequest, input, namespaceId, scenarioId, host);
            Map<String, Object> crossedEnvelope = bindEnvelope(new LinkedHashMap<>(), capabilityIdPath, capabilityId);
            crossedEnvelope.put("disposition", TERMINATED_DISPOSITION);
            return bindEnvelope(crossedEnvelope, resultPath, crossedOutcome);
        }
        Consumer<Map<String, Object>> onObservation = observationSink(host.get("onObservation"));
        Consumer<Map<String, Object>> onTestimony = testimonySink(host.get("onTestimony"));
        // The admission observation: the child invocation identity is minted from
        // the invoking parent cell execution identity, and the parent linkage
        // rides the same event. The child then executes under this root, so the
        // child graph, its testimony and its provider shapes join back to the
        // parent cell on the same lane.
        String nestedRootExecutionId = null;
        if (invokingCell != null) {
            nestedRootExecutionId = "nested:" + invokingCell.cellExecutionId();
            Map<String, Object> admission = new LinkedHashMap<>();
            admission.put("observationType", NESTED_ADMISSION_TYPE);
            admission.put("capabilityId", capabilityId);
            admission.put("rootExecutionId", nestedRootExecutionId);
            admission.put("parentRootExecutionId", invokingCell.rootExecutionId());
            admission.put("invokingCellId", invokingCell.cellId());
            admission.put("invokingCellExecutionId", invokingCell.cellExecutionId());
            admission.put("observedAt", KernelObservation.timestamp());
            if (namespaceId != null) admission.put("namespaceId", namespaceId);
            if (scenarioId != null) admission.put("scenarioId", scenarioId);
            if (onObservation != null) {
                try {
                    onObservation.accept(ExecutionFactEnvelope.stamp(admission));
                } catch (RuntimeException ignored) {
                    // Observation is not execution authority.
                }
            }
        }
        List<String> extended = new ArrayList<>(invocationChain);
        extended.add(capabilityId);
        List<String> nestedChain = List.copyOf(extended);
        Object outcome;
        if (host.get(InvocationBoot.DELIVERY_INVOCATION) instanceof InvocationBoot.DeliveryInvocation delivery) {
            // The declared request is the target's own CLI input: the boot binds it
            // through the target's declared input mapping and reads, compiles and
            // executes the target's graph on the parent delivery's reads, so every
            // mechanic resolves exactly as a direct invocation resolves it.
            Map<String, Object> request = new LinkedHashMap<>();
            request.put("subject", capabilityId);
            if (suppliedRequest != null) request.put("input", DeclarationCache.copyJson(suppliedRequest));
            if (input instanceof Map<?, ?> carrier && carrier.get("inputType") != null) {
                request.put("inputType", DeclarationCache.copyJson(carrier.get("inputType")));
            }
            if (namespaceId != null) request.put("namespace", namespaceId);
            if (scenarioId != null) {
                request.put("scenario", scenarioId);
                request.put("scenarioId", scenarioId);
            }
            // A nested invocation under a verified trusted context inherits a
            // narrowed reference: the parent's scope reduced to this child's exact
            // framing and the parent's remaining budgets, never a broadened or
            // re-minted authority. The child boot re-verifies the inherited
            // context; a child outside the parent scope is refused here, before
            // any child read, with the declared scope code.
            Object trustedContext = host.get("trustedContext");
            Object trustedDecision = host.get("trustedDecision");
            if (trustedContext != null && trustedDecision != null) {
                request.put("verb", "invoke");
                Map<String, Object> scope = new LinkedHashMap<>();
                scope.put("namespace", namespaceId);
                scope.put("capabilityId", capabilityId);
                scope.put("scenarioId", scenarioId);
                scope.put("operation", "invoke");
                Map<String, Object> narrowing = new LinkedHashMap<>();
                narrowing.put("scope", scope);
                narrowing.put("requestDigest", TrustedInvocationAuthority.trustedInvocationRequestDigest(request));
                Map<String, Object> verified = new LinkedHashMap<>();
                verified.put("decision", trustedDecision);
                verified.put("context", trustedContext);
                request.put("trustedContext", TrustedInvocationAuthority.narrowTrustedInvocationContext(verified, narrowing));
            }
            Map<String, Object> result = delivery.invoke(request, nestedChain, nestedRootExecutionId, onObservation, onTestimony);
            outcome = scenarioOutput(result == null ? null : result.get("outcome"));
        } else {
            // The declared-operations route: a carrier that holds no boot re-enters
            // the declared-operations carrier on the same reads with the extended
            // chain, exactly as the direct entry path would.
            Object requestValue = suppliedRequest != null ? suppliedRequest : input;
            DeclaredOperationCarrier.CarrierContext nested =
                new DeclaredOperationCarrier.CarrierContext(sdaRoot(host), declaredReads(host));
            for (String member : CARRIED_HOST_MEMBERS) {
                if (host.get(member) != null) nested.host.put(member, host.get(member));
            }
            nested.deliveryTarget = host.get("deliveryTarget") instanceof String target ? target : null;
            nested.invocationChain = nestedChain;
            nested.onObservation = onObservation;
            nested.onTestimony = onTestimony;
            nested.rootExecutionId = nestedRootExecutionId;
            nested.providerAuthorityPath = host.get("providerAuthorityPath");
            outcome = DeclaredOperationCarrier.executeDeclaredCapability(
                capabilityId, DeclarationCache.copyJson(requestValue), nested, namespaceId, scenarioId, List.of());
        }
        Map<String, Object> envelope = bindEnvelope(new LinkedHashMap<>(), capabilityIdPath, capabilityId);
        envelope.put("disposition", TERMINATED_DISPOSITION);
        return bindEnvelope(envelope, resultPath, outcome);
    }

    /**
     * One declared crossing (R6): the host executes {@code capability invoke} on
     * a kernel of the crossed language (R5). The crossed request is the nested
     * request as it would bind in-process, with the delivery's crossings
     * unchanged, so a capability nested deeper crosses by the same declaration.
     * Under a verified trusted context it carries the context narrowed to the
     * crossed framing exactly as an in-process nested request inherits it, its
     * digest taken over every other member, crossings included; the executing
     * kernel verifies it again.
     */
    private static Object cross(
        String language, String capabilityId, Object suppliedRequest, Object input, String namespaceId, String scenarioId,
        Map<String, Object> host
    ) throws Exception {
        DeliveryScope.Scope scope = DeliveryScope.current();
        if (scope == null) throw new IllegalStateException("HOST_INVOCATION_NOT_BOUND");
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", "capability");
        request.put("verb", "invoke");
        request.put("subject", capabilityId);
        if (suppliedRequest != null) request.put("input", DeclarationCache.copyJson(suppliedRequest));
        if (input instanceof Map<?, ?> carrier && carrier.get("inputType") != null) {
            request.put("inputType", DeclarationCache.copyJson(carrier.get("inputType")));
        }
        if (namespaceId != null) request.put("namespace", namespaceId);
        if (scenarioId != null) request.put("scenario", scenarioId);
        request.put("crossings", DeclarationCache.copyJson(scope.crossings()));
        String revision = declaredReads(host).authorityRevision();
        if (revision != null) request.put("authorityRevision", revision);
        Object trustedContext = host.get("trustedContext");
        Object trustedDecision = host.get("trustedDecision");
        if (trustedContext != null && trustedDecision != null) {
            Map<String, Object> framing = new LinkedHashMap<>();
            framing.put("namespace", namespaceId);
            framing.put("capabilityId", capabilityId);
            framing.put("scenarioId", scenarioId);
            framing.put("operation", "invoke");
            Map<String, Object> narrowing = new LinkedHashMap<>();
            narrowing.put("scope", framing);
            narrowing.put("requestDigest", TrustedInvocationAuthority.trustedInvocationRequestDigest(request));
            Map<String, Object> verified = new LinkedHashMap<>();
            verified.put("decision", trustedDecision);
            verified.put("context", trustedContext);
            request.put("trustedContext", TrustedInvocationAuthority.narrowTrustedInvocationContext(verified, narrowing));
        }
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("operation", "capability invoke");
        envelope.put("request", request);
        Map<String, Object> declared = new LinkedHashMap<>();
        declared.put("language", language);
        declared.put("envelope", envelope);
        return scope.invoke(declared);
    }

    // ------------------------------------------------------------------ declared configuration

    /** The binding's declared configuration, or the configuration itself (a for-each body carries no binding). */
    private static Map<String, Object> declaredConfiguration(Object configuration) {
        if (!(configuration instanceof Map<?, ?> map)) return Map.of();
        if (map.get("binding") instanceof Map<?, ?> binding && binding.get("configuration") instanceof Map<?, ?> declared) {
            return cast(declared);
        }
        return cast(map);
    }

    private static String declaredPath(Map<String, Object> configuration, String member) {
        if (configuration.get(member) instanceof String path && !path.isEmpty()) return path;
        throw new IllegalStateException("REQUEST_NAMED_INVOCATION_PATH_NOT_DECLARED:" + member);
    }

    private static String optionalPath(Map<String, Object> configuration, String member) {
        return configuration.get(member) instanceof String path && !path.isEmpty() ? path : null;
    }

    private static String declaredString(Object source, String dottedPath) {
        if (dottedPath == null) return null;
        return valueAt(source, dottedPath) instanceof String value && !value.isEmpty() ? value : null;
    }

    /** Dotted traversal; absence is one value, so a missing segment yields null. */
    private static Object valueAt(Object source, String dottedPath) {
        if (dottedPath.isEmpty()) return source;
        Object current = source;
        for (String segment : dottedPath.split("\\.")) {
            if (segment.isEmpty()) continue;
            boolean digits = segment.chars().allMatch(Character::isDigit);
            if (current instanceof Map<?, ?> map) {
                current = map.get(segment);
            } else if (current instanceof List<?> list && digits) {
                int index = index(segment);
                current = index >= 0 && index < list.size() ? list.get(index) : null;
            } else if (current instanceof String text && digits) {
                int index = index(segment);
                current = index >= 0 && index < text.length() ? String.valueOf(text.charAt(index)) : null;
            } else {
                current = null;
            }
            if (current == null) return null;
        }
        return current;
    }

    private static int index(String digits) {
        try {
            return Integer.parseInt(digits);
        } catch (NumberFormatException overflow) {
            return -1;
        }
    }

    private static Map<String, Object> bindEnvelope(Map<String, Object> envelope, String dottedPath, Object value) {
        List<String> segments = new ArrayList<>();
        for (String segment : dottedPath.split("\\.")) if (!segment.isEmpty()) segments.add(segment);
        if (segments.isEmpty() || segments.stream().anyMatch(PROTOTYPE_SEGMENTS::contains)) {
            throw new IllegalStateException("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dottedPath);
        }
        Map<String, Object> current = envelope;
        for (String segment : segments.subList(0, segments.size() - 1)) {
            Object following = current.get(segment);
            if (following == null) {
                following = new LinkedHashMap<String, Object>();
                current.put(segment, following);
            } else if (!(following instanceof Map<?, ?>)) {
                throw new IllegalStateException("REQUEST_NAMED_INVOCATION_RESULT_PATH_INVALID:" + dottedPath);
            }
            current = cast(following);
        }
        current.put(segments.get(segments.size() - 1), DeclarationCache.copyJson(value));
        return envelope;
    }

    // ------------------------------------------------------------------ carrier members

    private static InvokingCell invokingCell(SemanticExecutionGraphScheduler.ExecutionContext context) {
        if (context == null || context.cellExecutionId() == null || context.cellExecutionId().isEmpty()) return null;
        return new InvokingCell(context.cellId(), context.cellExecutionId(), context.rootExecutionId());
    }

    /** The delivery's declared reads; a carrier with none reads through an unbound port (D17). */
    private static DeclaredReadPort.DeclaredReads declaredReads(Map<String, Object> host) {
        return host.get("declaredReads") instanceof DeclaredReadPort.DeclaredReads reads
            ? reads : new DeclaredReadPort.DeclaredReads(null, null);
    }

    private static Path sdaRoot(Map<String, Object> host) {
        Object root = host.get("sdaRoot");
        if (root instanceof Path path) return path;
        return root instanceof String text && !text.isEmpty() ? Path.of(text) : null;
    }

    @SuppressWarnings("unchecked")
    private static Consumer<Map<String, Object>> observationSink(Object declared) {
        return declared instanceof Consumer<?> sink ? (Consumer<Map<String, Object>>) sink : null;
    }

    /** The parent's testimony sink: the scheduler host's consumer, or the port context's scheduler sink. */
    @SuppressWarnings("unchecked")
    private static Consumer<Map<String, Object>> testimonySink(Object declared) {
        if (declared instanceof Consumer<?> sink) return (Consumer<Map<String, Object>>) sink;
        if (declared instanceof SemanticExecutionGraphScheduler.TestimonySink sink) return sink::accept;
        return null;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
