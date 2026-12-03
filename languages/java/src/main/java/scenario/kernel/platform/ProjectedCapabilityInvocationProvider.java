package scenario.kernel.platform;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Supplier;
import java.util.regex.Pattern;
import scenario.kernel.adapters.CanonicalRecord;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;

/**
 * The Java body for the projected capability invocation port
 * {@code sda-projected-capability-invocation-port.v2} (python
 * {@code platform/projected_capability_invocation_provider.py}).
 *
 * <p>The port configuration either carries an inline {@code declaredApplication}
 * (the row is the authority; no repository path is read) or a digest-pinned
 * {@code applicationRef} resolved through the host's
 * {@code resolveDeclaredApplication} seam. A {@code nestedApplications} entry may
 * itself be a reference. Resolution and composition are keyed by digest for the
 * invocation, so a chain referenced many times is composed once. The reference
 * form fails closed when no resolver is bound, when the resolver returns no
 * document, when the resolved document's canonical digest diverges, or when a
 * reference chain revisits a digest. The composed application's binding and
 * authority digests are verified before its plan executes.
 *
 * <p>A linear plan's mechanic bindings resolve through the mechanic registry,
 * the built-in registry merged with the host's provider authority, by the
 * binding's declared capability, as the consumer graph host resolves them; a
 * graph plan executes on {@link SemanticExecutionGraphConsumerHost}. This class
 * names no mechanic: a nested projected invocation is the registry's entry for
 * the binding's capability, and it carries its parent application on the
 * mechanic context so a {@code bindingRef} resolves against it.
 */
public final class ProjectedCapabilityInvocationProvider {
    private static final Pattern REFERENCE_PATTERN = Pattern.compile("^sha256:[a-f0-9]{64}$");
    private static final String REFERENCE_MISSING = "PROJECTED_CAPABILITY_APPLICATION_REFERENCE_MISSING";
    private static final String UNRESOLVED = "PROJECTED_CAPABILITY_APPLICATION_UNRESOLVED";
    private static final String DIGEST_MISMATCH = "PROJECTED_CAPABILITY_APPLICATION_DIGEST_MISMATCH";
    private static final String APPLICATION_CYCLE = "PROJECTED_CAPABILITY_APPLICATION_CYCLE";
    private static final String DECLARED_INVALID = "PROJECTED_CAPABILITY_DECLARED_APPLICATION_INVALID";
    private static final String BINDING_REFERENCE_MISSING = "PROJECTED_CAPABILITY_BINDING_REFERENCE_MISSING";
    private static final String RETAIN_NESTED_EXECUTION = "retain-nested-execution";
    private static final String REPLACE_CARRIER = "replace-carrier";
    private static final String DEFAULT_ROOT_EXECUTION_ID = "projected-capability-invocation";
    private static final String GRAPH_PLAN_TYPE = "consumer-execution-embodiment-plan.v3";
    private static final Set<String> LINEAR_PLAN_TYPES =
        Set.of("consumer-execution-embodiment-plan.v1", "consumer-execution-embodiment-plan.v2");
    private static final String BINDING_TYPE_V2 = "projected-consumer-application-binding.v2";
    private static final String BINDING_TYPE_V3 = "projected-consumer-application-binding.v3";
    private static final String PLAN_TARGET = "node";
    // The mechanic context member a nested projected invocation reads its parent application from.
    private static final String PARENT_APPLICATION = "projectedApplication";
    private static final Set<String> PROTOTYPE_SEGMENTS = Set.of("__proto__", "prototype", "constructor");
    private static final SemanticTransformationEngine ENGINE = new SemanticTransformationEngine();

    private ProjectedCapabilityInvocationProvider() {}

    /** One invocation's resolution session: the resolver seam, the digest memo and the reference chain. */
    public static final class ApplicationSession {
        private final InvocationBoot.DeclaredApplicationResolver resolver;
        private final Map<String, Map<String, Object>> composed;
        private final List<String> stack;

        private ApplicationSession(
            InvocationBoot.DeclaredApplicationResolver resolver, Map<String, Map<String, Object>> composed, List<String> stack
        ) {
            this.resolver = resolver;
            this.composed = composed;
            this.stack = stack;
        }
    }

    /** The registry the plan's mechanic bindings resolve through, read when a plan first needs it. */
    private record Mechanics(Supplier<Map<String, Object>> registry, Path sdaRoot, Object providerAuthorityPath) {
        static Mechanics of(Map<String, Object> members) {
            Object root = members.get("sdaRoot");
            Path sdaRoot = root instanceof Path path ? path : root instanceof String text && !text.isEmpty() ? Path.of(text) : null;
            Object authority = members.get("providerAuthorityPath");
            AtomicReference<Map<String, Object>> read = new AtomicReference<>();
            return new Mechanics(() -> read.updateAndGet(registry -> registry != null ? registry
                : sdaRoot != null ? MechanicRegistry.read(sdaRoot, authority)
                : SemanticExecutionGraphConsumerHost.loadDefaultRegistry()), sdaRoot, authority);
        }

        Map<String, Object> context(Map<String, Object> application, Object rootInput, String rootExecutionId) {
            Map<String, Object> context = new LinkedHashMap<>();
            context.put("rootInput", rootInput);
            context.put("rootExecutionId", rootExecutionId);
            context.put(PARENT_APPLICATION, application);
            if (sdaRoot != null) context.put("sdaRoot", sdaRoot.toString());
            if (providerAuthorityPath != null) context.put("providerAuthorityPath", providerAuthorityPath);
            return context;
        }
    }

    // ------------------------------------------------------------------ composition

    /** The declared canonical encoding digest (RFC 8785/JCS) of one document. */
    public static String canonicalApplicationDigest(Object value) {
        return "sha256:" + sha256Hex(CanonicalRecord.normalize(JsonDocuments.compact(value).getBytes(StandardCharsets.UTF_8)));
    }

    /** Composes a declared application from its declared documents. */
    public static Map<String, Object> composeDeclaredApplication(Map<String, Object> declared) {
        Map<String, Object> binding = parseDocument(declaredDocument(declared, "bindingDocument"), "BINDING");
        admitBindingType(binding);
        String encodedPlan = declaredDocument(declared, "executionPlanDocument");
        String observedDigest = "sha256:" + sha256Hex(encodedPlan.getBytes(StandardCharsets.UTF_8));
        if (!observedDigest.equals(binding.get("executionPlanDigest"))) {
            throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_DIGEST_MISMATCH: expected '"
                + binding.get("executionPlanDigest") + "' observed '" + observedDigest + "'");
        }
        Map<String, Object> plan = parseDocument(encodedPlan, "PLAN");
        admitPlan(binding, plan);
        Map<String, Object> fixtures = parseDocument(declaredDocument(declared, "fixturesDocument"), "FIXTURES");
        Map<String, Object> sterility = parseDocument(declaredDocument(declared, "mechanicalSterilityDocument"), "STERILITY");
        Map<String, Object> application = new LinkedHashMap<>();
        application.put("bindingUrl", "declared-application:composition");
        application.put("binding", binding);
        application.put("plan", plan);
        application.put("fixtures", fixtures);
        application.put("mechanicalSterility", sterility);
        Map<String, Object> nested = declaredNestedApplications(declared);
        if (nested != null) application.put("nestedApplications", nested);
        return application;
    }

    /** One invocation's resolution session over the host's resolver seam. */
    public static ApplicationSession createDeclaredApplicationSession(Map<String, Object> host) {
        Object resolver = host == null ? null : host.get("resolveDeclaredApplication");
        return new ApplicationSession(
            resolver instanceof InvocationBoot.DeclaredApplicationResolver declared ? declared : null,
            new LinkedHashMap<>(), List.of());
    }

    /** Composes a declared application whose nested entries may be references. */
    public static Map<String, Object> composeApplicationWithReferences(Map<String, Object> declared, ApplicationSession session)
        throws Exception {
        Map<String, Object> application = composeDeclaredApplication(declared);
        if (!(declared.get("nestedApplications") instanceof Map<?, ?> nested)) {
            application.put("applicationSession", session);
            return application;
        }
        Map<String, Object> referenced = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : nested.entrySet()) {
            if (entry.getValue() instanceof Map<?, ?> declaredEntry && declaredEntry.get("applicationRef") != null) {
                referenced.put(String.valueOf(entry.getKey()),
                    resolveReferencedApplication(declaredEntry.get("applicationRef"), session));
            }
        }
        application.put("referencedApplications", referenced);
        application.put("applicationSession", session);
        return application;
    }

    /** The port configuration's declared application form, or null when it declares none. */
    public static Map<String, Object> composeConfiguredApplication(Map<String, Object> declared, ApplicationSession session)
        throws Exception {
        Object declaredApplication = declared.get("declaredApplication");
        Object reference = declared.get("applicationRef");
        if (reference != null && (declaredApplication != null || nonEmpty(declared.get("bindingRef")))) {
            throw new IllegalStateException(DECLARED_INVALID);
        }
        if (reference != null) return resolveReferencedApplication(reference, session);
        if (declaredApplication == null) return null;
        if (!(declaredApplication instanceof Map<?, ?> application)) throw new IllegalStateException(DECLARED_INVALID);
        return composeApplicationWithReferences(cast(application), session);
    }

    /** The composed plan's declared capability authority digest. */
    public static Object authorityDigest(Map<String, Object> plan) {
        if (GRAPH_PLAN_TYPE.equals(plan.get("executionEmbodimentPlanType"))) {
            return plan.get("canonicalGraph") instanceof Map<?, ?> graph && graph.get("authority") instanceof Map<?, ?> authority
                ? authority.get("authorityDigest") : null;
        }
        return plan.get("source") instanceof Map<?, ?> source ? source.get("capabilityAuthorityDigest") : null;
    }

    private static Map<String, Object> parseDocument(String text, String label) {
        if (!(JsonDocuments.parse(text) instanceof Map<?, ?> document)) {
            throw new IllegalStateException("CONSUMER_APPLICATION_" + label + "_INVALID");
        }
        return cast(document);
    }

    private static String declaredDocument(Map<String, Object> declared, String name) {
        if (declared.get(name) instanceof String text && !text.isEmpty()) return text;
        throw new IllegalStateException("DECLARED_APPLICATION_DOCUMENT_MISSING: '" + name + "'");
    }

    private static void admitBindingType(Map<String, Object> binding) {
        Object bindingType = binding.get("bindingType");
        if (!BINDING_TYPE_V2.equals(bindingType) && !BINDING_TYPE_V3.equals(bindingType)) {
            throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_REQUIRED: '"
                + (binding.containsKey("bindingType") ? bindingType : "unversioned") + "'.");
        }
    }

    private static void admitPlan(Map<String, Object> binding, Map<String, Object> plan) {
        Object planType = plan.get("executionEmbodimentPlanType");
        boolean admitted = BINDING_TYPE_V3.equals(binding.get("bindingType"))
            ? GRAPH_PLAN_TYPE.equals(planType) : LINEAR_PLAN_TYPES.contains(planType);
        if (!admitted || !PLAN_TARGET.equals(plan.get("target"))) {
            throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_NOT_ADMITTED");
        }
    }

    private static Map<String, Object> declaredNestedApplications(Map<String, Object> declared) {
        Object value = declared.get("nestedApplications");
        if (value == null) return null;
        if (!(value instanceof Map<?, ?> entries)) throw new IllegalStateException("DECLARED_APPLICATION_NESTED_INVALID");
        Map<String, Object> applications = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : entries.entrySet()) {
            if (!(entry.getKey() instanceof String bindingRef) || bindingRef.isEmpty() || !(entry.getValue() instanceof Map<?, ?>)) {
                throw new IllegalStateException("DECLARED_APPLICATION_NESTED_INVALID");
            }
            applications.put(bindingRef, entry.getValue());
        }
        return applications;
    }

    private static Map<String, Object> resolveReferencedApplication(Object reference, ApplicationSession session)
        throws Exception {
        if (!(reference instanceof Map<?, ?> declared)
            || !(declared.get("ref") instanceof String ref) || ref.isEmpty()
            || !(declared.get("digest") instanceof String digest) || !REFERENCE_PATTERN.matcher(digest).matches()) {
            throw new IllegalStateException(DECLARED_INVALID);
        }
        if (session.stack.contains(digest)) throw new IllegalStateException(APPLICATION_CYCLE + ": '" + digest + "'");
        Map<String, Object> memo = session.composed.get(digest);
        if (memo != null) return memo;
        if (session.resolver == null) throw new IllegalStateException(REFERENCE_MISSING + ": '" + ref + "'");
        Map<String, Object> resolved = session.resolver.resolve(ref, digest);
        if (resolved == null) throw new IllegalStateException(UNRESOLVED + ": '" + ref + "'");
        String observed = canonicalApplicationDigest(resolved);
        if (session.stack.contains(observed)) throw new IllegalStateException(APPLICATION_CYCLE + ": '" + observed + "'");
        if (!observed.equals(digest)) {
            throw new IllegalStateException(DIGEST_MISMATCH + ": expected '" + digest + "' observed '" + observed + "'");
        }
        List<String> stack = new ArrayList<>(session.stack);
        stack.add(observed);
        Map<String, Object> application = composeApplicationWithReferences(
            resolved, new ApplicationSession(session.resolver, session.composed, List.copyOf(stack)));
        session.composed.put(digest, application);
        return application;
    }

    private static Map<String, Object> nestedPlanApplication(Map<String, Object> application, String bindingRef)
        throws Exception {
        Object entry = application.get("nestedApplications") instanceof Map<?, ?> nested ? nested.get(bindingRef) : null;
        Map<?, ?> referenced = application.get("referencedApplications") instanceof Map<?, ?> map ? map : Map.of();
        if (entry instanceof Map<?, ?> declared && declared.get("applicationRef") != null) {
            if (referenced.containsKey(bindingRef)) return cast(referenced.get(bindingRef));
            return resolveReferencedApplication(declared.get("applicationRef"), session(application));
        }
        if (entry instanceof Map<?, ?> declared) return composeApplicationWithReferences(cast(declared), session(application));
        if (referenced.containsKey(bindingRef)) return cast(referenced.get(bindingRef));
        throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_NESTED_APPLICATION_MISSING: '" + bindingRef + "'");
    }

    private static Map<String, Object> nestedProjectedApplication(Map<String, Object> application, Map<String, Object> declared)
        throws Exception {
        Object declaredApplication = declared.get("declaredApplication");
        Object reference = declared.get("applicationRef");
        Object bindingRef = declared.get("bindingRef");
        ApplicationSession session = session(application);
        if (reference != null && (declaredApplication != null || nonEmpty(bindingRef))) {
            throw new IllegalStateException(DECLARED_INVALID);
        }
        if (reference != null) return resolveReferencedApplication(reference, session);
        if (declaredApplication instanceof Map<?, ?> inline) return composeApplicationWithReferences(cast(inline), session);
        if (nonEmpty(bindingRef)) return nestedPlanApplication(application, (String) bindingRef);
        throw new IllegalStateException(BINDING_REFERENCE_MISSING);
    }

    private static ApplicationSession session(Map<String, Object> application) {
        return application.get("applicationSession") instanceof ApplicationSession session
            ? session : createDeclaredApplicationSession(null);
    }

    // ------------------------------------------------------------------ the port

    /** The scheduler-shaped provider: the host supplies the resolver seam and the registry's root. */
    public static SemanticExecutionGraphScheduler.Provider createProjectedCapabilityInvocationProvider(Map<String, Object> host) {
        Map<String, Object> resolvedHost = host == null ? Map.of() : host;
        Mechanics mechanics = Mechanics.of(resolvedHost);
        return (input, context) -> {
            Map<String, Object> declared = declaredConfiguration(context == null ? null : context.configuration());
            String root = context != null && nonEmpty(context.rootExecutionId())
                ? context.rootExecutionId() : DEFAULT_ROOT_EXECUTION_ID;
            return new SemanticExecutionGraphScheduler.ProviderOutcome(
                invokeConfigured(declared, input, resolvedHost.get("resolveDeclaredApplication"), root, mechanics));
        };
    }

    /**
     * The carrier-shaped export the mechanic registry binds. Within a composed
     * plan, the mechanic context carries the parent application, and a
     * {@code bindingRef} resolves against it.
     */
    public static Object invokeProjectedCapability(Map<String, Object> configuration, Object state, Map<String, Object> context)
        throws Exception {
        return invokeProjectedCapability(configuration, state, context, null);
    }

    /**
     * The same entry with the host's application resolver as an explicit seam, for a
     * caller whose context is JSON and so cannot carry it; a resolver given here
     * wins over the context's.
     */
    public static Object invokeProjectedCapability(Map<String, Object> configuration, Object state, Map<String, Object> context,
        InvocationBoot.DeclaredApplicationResolver resolveDeclaredApplication)
        throws Exception {
        Map<String, Object> resolved = context == null ? Map.of() : context;
        Map<String, Object> declared = declaredConfiguration(configuration);
        String root = resolved.get("rootExecutionId") instanceof String id && !id.isEmpty() ? id : DEFAULT_ROOT_EXECUTION_ID;
        Mechanics mechanics = Mechanics.of(resolved);
        if (resolved.get(PARENT_APPLICATION) instanceof Map<?, ?> parent) {
            return invokeBindingV2(declared, nestedProjectedApplication(cast(parent), declared), state, root, mechanics);
        }
        return invokeConfigured(declared, state,
            resolveDeclaredApplication != null ? resolveDeclaredApplication : resolved.get("resolveDeclaredApplication"), root, mechanics);
    }

    private static Object invokeConfigured(
        Map<String, Object> declared, Object input, Object resolver, String rootExecutionId, Mechanics mechanics
    ) throws Exception {
        Object declaredApplication = declared.get("declaredApplication");
        Object reference = declared.get("applicationRef");
        List<String> required = requiredMembers(declared);
        if (declaredApplication == null && reference == null) required.add("bindingRef");
        refuseMissing(declared, required);
        if (declaredApplication != null && !(declaredApplication instanceof Map<?, ?>)) {
            throw new IllegalStateException(DECLARED_INVALID);
        }
        if (reference != null && (declaredApplication != null || nonEmpty(declared.get("bindingRef")))) {
            throw new IllegalStateException(DECLARED_INVALID);
        }
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("resolveDeclaredApplication", resolver);
        Map<String, Object> application = composeConfiguredApplication(declared, createDeclaredApplicationSession(host));
        if (application == null) throw new IllegalStateException(BINDING_REFERENCE_MISSING);
        return invokeBindingV2(declared, application, input, rootExecutionId, mechanics);
    }

    private static Object invokeBindingV2(
        Map<String, Object> declared, Map<String, Object> application, Object input, String rootExecutionId, Mechanics mechanics
    ) throws Exception {
        refuseMissing(declared, requiredMembers(declared));
        if (!RETAIN_NESTED_EXECUTION.equals(declared.get("lineageMode"))) {
            throw new IllegalStateException("PROJECTED_CAPABILITY_LINEAGE_MODE_UNSUPPORTED: '" + declared.get("lineageMode") + "'");
        }
        if (!(input instanceof Map<?, ?> carrier)) throw new IllegalStateException("PROJECTED_CAPABILITY_PARENT_CARRIER_REQUIRED");
        Object condition = declared.get("invocationCondition");
        if (condition != null) {
            if (!(condition instanceof Map<?, ?> declaredCondition)
                || !(declaredCondition.get("path") instanceof String path) || path.isEmpty()
                || !declaredCondition.containsKey("equals")
                || !"preserve-carrier".equals(declaredCondition.get("whenFalse"))) {
                throw new IllegalStateException("PROJECTED_CAPABILITY_INVOCATION_CONDITION_INVALID");
            }
            if (!jsonEquals(atPath(carrier, path), declaredCondition.get("equals"))) return DeclarationCache.copyJson(carrier);
        }
        String requestPath = String.valueOf(declared.get("requestPath"));
        Object request = atPath(carrier, requestPath);
        if (request == null) throw new IllegalStateException("PROJECTED_CAPABILITY_REQUEST_PATH_MISSING: '" + requestPath + "'");
        String observedBinding = canonicalApplicationDigest(application.get("binding"));
        if (!observedBinding.equals(declared.get("bindingDigest"))) {
            throw new IllegalStateException("PROJECTED_CAPABILITY_BINDING_DIGEST_MISMATCH: expected '"
                + declared.get("bindingDigest") + "' observed '" + observedBinding + "'");
        }
        Object observedAuthority = authorityDigest(cast(application.get("plan")));
        if (observedAuthority == null || !observedAuthority.equals(declared.get("capabilityAuthorityDigest"))) {
            throw new IllegalStateException("PROJECTED_CAPABILITY_AUTHORITY_DIGEST_MISMATCH: expected '"
                + declared.get("capabilityAuthorityDigest") + "' observed '" + observedAuthority + "'");
        }
        Map<String, Object> result = executePlan(application, request, rootExecutionId, mechanics);
        Object disposition = result.get("disposition");
        if (!"terminated".equals(disposition) && !"completed".equals(disposition)) {
            Object failure = nonEmpty(result.get("errorCode")) ? result.get("errorCode") : disposition;
            throw new IllegalStateException("PROJECTED_CAPABILITY_INVOCATION_FAILED: " + failure);
        }
        if (REPLACE_CARRIER.equals(declared.get("resultMode"))) return result.get("outcome");
        return bindValueAt(carrier, String.valueOf(declared.get("resultPath")), result.get("outcome"));
    }

    private static List<String> requiredMembers(Map<String, Object> declared) {
        List<String> required = new ArrayList<>(List.of("bindingDigest", "capabilityAuthorityDigest", "requestPath", "lineageMode"));
        if (!REPLACE_CARRIER.equals(declared.get("resultMode"))) required.add("resultPath");
        return required;
    }

    private static void refuseMissing(Map<String, Object> declared, List<String> required) {
        List<String> missing = new ArrayList<>();
        for (String name : required) if (!nonEmpty(declared.get(name))) missing.add(name);
        if (!missing.isEmpty()) {
            throw new IllegalStateException("PROJECTED_CAPABILITY_V2_CONFIGURATION_MISSING: '" + String.join(",", missing) + "'");
        }
    }

    // ------------------------------------------------------------------ plan execution

    private static Map<String, Object> executePlan(
        Map<String, Object> application, Object input, String rootExecutionId, Mechanics mechanics
    ) throws Exception {
        Map<String, Object> plan = cast(application.get("plan"));
        if (GRAPH_PLAN_TYPE.equals(plan.get("executionEmbodimentPlanType"))) {
            return new SemanticExecutionGraphConsumerHost(Map.of(), Map.of(), null, mechanics.registry().get())
                .executeGraphPlan(application, input, Map.of());
        }
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("rootExecutionId", rootExecutionId);
        return executeLinear(application, input, options, mechanics);
    }

    private static Map<String, Object> executeLinear(
        Map<String, Object> application, Object input, Map<String, Object> options, Mechanics mechanics
    ) throws Exception {
        Map<String, Object> plan = cast(application.get("plan"));
        Map<String, Map<String, Object>> bindings = new LinkedHashMap<>();
        for (Object item : list(plan.get("mechanicBindings"))) {
            if (item instanceof Map<?, ?> binding) bindings.put(String.valueOf(binding.get("bindingId")), cast(binding));
        }
        Map<String, Map<String, Object>> nodes = new LinkedHashMap<>();
        for (Object item : list(plan.get("nodes"))) {
            if (item instanceof Map<?, ?> node) nodes.put(String.valueOf(node.get("nodeId")), cast(node));
        }
        Map<String, Object> contractBinding = bindings.get("contract-admission");
        if (contractBinding == null) throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_CONTRACT_BINDING_MISSING");
        Map<String, Map<String, Object>> schemas = contractSchemas(contractBinding);
        String rootExecutionId = nonEmpty(options.get("rootExecutionId"))
            ? String.valueOf(options.get("rootExecutionId")) : plan.get("capabilityId") + ".execution";
        Object rootInput = DeclarationCache.copyJson(input);
        List<Map<String, Object>> executions = new ArrayList<>();
        Set<String> visited = new HashSet<>();
        String nodeId = String.valueOf(nonEmpty(options.get("startNodeId")) ? options.get("startNodeId") : plan.get("rootNodeId"));
        Object admittedInput = DeclarationCache.copyJson(input);
        String parentExecutionId = options.get("parentExecutionId") instanceof String parent ? parent : null;

        while (nodeId != null) {
            if (!visited.add(nodeId)) throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_CYCLE: '" + nodeId + "'.");
            Map<String, Object> node = nodes.get(nodeId);
            if (node == null) throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_NODE_MISSING: '" + nodeId + "'.");
            Map<String, Object> scenario = node.get("scenario") instanceof Map<?, ?> declared ? cast(declared) : Map.of();
            String executionId = parentExecutionId == null ? rootExecutionId : rootExecutionId + "." + nodeId;
            Object produced = admittedInput;
            String failure = null;
            try {
                for (Object raw : list(node.get("operations"))) {
                    if (!(raw instanceof Map<?, ?> operation)) continue;
                    if ("invoke-scenario".equals(operation.get("kind"))) {
                        Map<String, Object> nestedOptions = new LinkedHashMap<>(options);
                        nestedOptions.put("startNodeId", operation.get("scenarioNodeId"));
                        nestedOptions.put("parentExecutionId", executionId);
                        nestedOptions.put("rootExecutionId", rootExecutionId);
                        Map<String, Object> nested = executeLinear(application, produced, nestedOptions, mechanics);
                        Object nestedDisposition = nested.get("disposition");
                        if ("failed".equals(nestedDisposition) || "rejected".equals(nestedDisposition)) {
                            throw new IllegalStateException(nonEmpty(nested.get("errorCode")) ? String.valueOf(nested.get("errorCode"))
                                : "CONSUMER_EXECUTION_PLAN_NESTED_" + String.valueOf(nestedDisposition).toUpperCase(java.util.Locale.ROOT));
                        }
                        produced = nested.get("outcome");
                        for (Object execution : list(nested.get("executions"))) executions.add(cast(execution));
                        continue;
                    }
                    String bindingId = String.valueOf(operation.get("mechanicBindingId"));
                    Map<String, Object> binding = bindings.get(bindingId);
                    if (binding == null) throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '" + bindingId + "'.");
                    produced = invokeMechanicBinding(application, binding, produced, rootInput, rootExecutionId, mechanics);
                }
            } catch (Exception error) {
                // A refusal is a result at the plan altitude.
                failure = nonEmpty(error.getMessage()) ? error.getMessage() : error.getClass().getSimpleName();
            }
            String scenarioId = String.valueOf(scenario.getOrDefault("scenarioId", ""));
            if (failure != null) {
                executions.add(executionRecord(executionId, rootExecutionId, parentExecutionId, scenarioId, "failed"));
                Map<String, Object> failed = planResult("failed", null, executions);
                failed.put("errorCode", failure);
                return failed;
            }
            if (!admits(schemas, contractId(scenario, "input"), admittedInput)) {
                executions.add(executionRecord(executionId, rootExecutionId, parentExecutionId, scenarioId, "rejected"));
                return planResult("rejected", null, executions);
            }
            if (!admits(schemas, contractId(scenario, "outcome"), produced)) {
                executions.add(executionRecord(executionId, rootExecutionId, parentExecutionId, scenarioId, "rejected"));
                return planResult("rejected", DeclarationCache.copyJson(produced), executions);
            }
            boolean terminal = scenario.get("outcome") instanceof Map<?, ?> outcome && Boolean.TRUE.equals(outcome.get("terminal"));
            String disposition = terminal ? "terminated" : "completed";
            executions.add(executionRecord(executionId, rootExecutionId, parentExecutionId, scenarioId, disposition));
            if (!(node.get("transition") instanceof Map<?, ?> transition)) {
                return planResult(disposition, DeclarationCache.copyJson(produced), executions);
            }
            if (!nonEmpty(transition.get("mechanicBindingId"))) {
                admittedInput = produced;
            } else {
                String transitionBindingId = String.valueOf(transition.get("mechanicBindingId"));
                Map<String, Object> transitionBinding = bindings.get(transitionBindingId);
                if (transitionBinding == null) {
                    throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_BINDING_MISSING: '" + transitionBindingId + "'.");
                }
                admittedInput = invokeMechanicBinding(application, transitionBinding, produced, rootInput, rootExecutionId, mechanics);
            }
            parentExecutionId = executionId;
            nodeId = transition.get("nextNodeId") != null ? String.valueOf(transition.get("nextNodeId")) : null;
        }
        throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_TERMINATED_WITHOUT_RESULT");
    }

    /**
     * One declared mechanic binding through the registry: an event port by its
     * provider capability, a state projection by its configuration's platform
     * capability or, where the registry binds none, its declared expression.
     */
    private static Object invokeMechanicBinding(
        Map<String, Object> application, Map<String, Object> binding, Object input, Object rootInput,
        String rootExecutionId, Mechanics mechanics
    ) throws Exception {
        Map<String, Object> configuration = binding.get("configuration") instanceof Map<?, ?> declared ? cast(declared) : Map.of();
        boolean projection = "state-projection".equals(binding.get("mechanicType"));
        Object capability = projection ? configuration.get("platformCapabilityId") : binding.get("providerCapabilityId");
        MechanicRegistry.Binding mechanic = capability instanceof String id && !id.isEmpty()
            ? MechanicRegistry.resolvePlatformBinding(Map.of("platformCapabilityId", id), mechanics.registry().get(),
                "configuration", mechanics.sdaRoot())
            : null;
        if (mechanic != null) return mechanic.invoke(configuration, input, mechanics.context(application, rootInput, rootExecutionId));
        if (projection && configuration.get("expression") instanceof Map<?, ?> expression) {
            return ENGINE.transform(cast(expression), input, rootInput);
        }
        throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: '" + capability + "'");
    }

    private static Map<String, Map<String, Object>> contractSchemas(Map<String, Object> contractBinding) {
        Map<String, Map<String, Object>> schemas = new LinkedHashMap<>();
        if (contractBinding.get("configuration") instanceof Map<?, ?> configuration
            && configuration.get("contractAuthorities") instanceof Map<?, ?> authorities
            && authorities.get("contracts") instanceof Map<?, ?> contracts) {
            for (Map.Entry<?, ?> entry : contracts.entrySet()) {
                if (entry.getValue() instanceof Map<?, ?> contract && contract.get("schema") instanceof Map<?, ?> schema) {
                    schemas.put(String.valueOf(entry.getKey()), cast(schema));
                }
            }
        }
        return schemas;
    }

    /** A contract the plan declares no schema for is admitted; a schema the admission cannot judge is not. */
    private static boolean admits(Map<String, Map<String, Object>> schemas, String contractId, Object value) {
        Map<String, Object> schema = schemas.get(contractId);
        return schema == null || SemanticContractCatalogAdmission.admitsSchema(schema, value);
    }

    private static String contractId(Map<String, Object> scenario, String member) {
        if (scenario.get(member) instanceof Map<?, ?> declared && declared.get("contract") instanceof Map<?, ?> contract) {
            return String.valueOf(contract.get("contractId"));
        }
        // A scenario that declares no contract for the member is not an admitted plan.
        throw new IllegalStateException("CONSUMER_EXECUTION_PLAN_NOT_ADMITTED");
    }

    private static Map<String, Object> executionRecord(
        String executionId, String rootExecutionId, String parentExecutionId, String scenarioId, String disposition
    ) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("executionId", executionId);
        record.put("rootExecutionId", rootExecutionId);
        record.put("parentExecutionId", parentExecutionId);
        record.put("scenarioId", scenarioId);
        record.put("disposition", disposition);
        record.put("outcome", null);
        return record;
    }

    private static Map<String, Object> planResult(String disposition, Object outcome, List<Map<String, Object>> executions) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", disposition);
        result.put("outcome", outcome);
        result.put("executions", executions);
        result.put("observations", new ArrayList<>());
        return result;
    }

    // ------------------------------------------------------------------ values

    private static Map<String, Object> declaredConfiguration(Object configuration) {
        if (!(configuration instanceof Map<?, ?> map)) return Map.of();
        if (map.get("binding") instanceof Map<?, ?> binding && binding.get("configuration") instanceof Map<?, ?> declared) {
            return cast(declared);
        }
        return cast(map);
    }

    private static Object atPath(Object source, String path) {
        Object value = source;
        for (String segment : path.split("\\.")) {
            if (segment.isEmpty()) continue;
            if (value instanceof Map<?, ?> map) {
                value = map.get(segment);
            } else if (value instanceof List<?> items && !segment.isEmpty() && segment.chars().allMatch(Character::isDigit)) {
                int index;
                try {
                    index = Integer.parseInt(segment);
                } catch (NumberFormatException overflow) {
                    return null;
                }
                value = index < items.size() ? items.get(index) : null;
            } else {
                return null;
            }
        }
        return value;
    }

    private static Object bindValueAt(Object source, String path, Object value) {
        List<String> segments = new ArrayList<>();
        for (String segment : path.split("\\.")) if (!segment.isEmpty()) segments.add(segment);
        if (segments.isEmpty()) throw new IllegalStateException("PROJECTED_CAPABILITY_RESULT_PATH_MISSING");
        if (segments.stream().anyMatch(PROTOTYPE_SEGMENTS::contains)) {
            throw new IllegalStateException("PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '" + path + "'");
        }
        Map<String, Object> result = source instanceof Map<?, ?> map ? cast(DeclarationCache.copyJson(map)) : new LinkedHashMap<>();
        Map<String, Object> target = result;
        for (String segment : segments.subList(0, segments.size() - 1)) {
            Object current = target.get(segment);
            if (current == null) {
                current = new LinkedHashMap<String, Object>();
                target.put(segment, current);
            }
            if (!(current instanceof Map<?, ?>)) {
                throw new IllegalStateException("PROJECTED_CAPABILITY_RESULT_PATH_INVALID: '" + path + "'");
            }
            target = cast(current);
        }
        target.put(segments.get(segments.size() - 1), DeclarationCache.copyJson(value));
        return result;
    }

    /** JSON value equality: numbers compare by value, as the declared condition's {@code equals} is a JSON value. */
    private static boolean jsonEquals(Object left, Object right) {
        if (left instanceof Number a && right instanceof Number b) {
            return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString())) == 0;
        }
        if (left instanceof Map<?, ?> a && right instanceof Map<?, ?> b) {
            if (!a.keySet().equals(b.keySet())) return false;
            for (Map.Entry<?, ?> entry : a.entrySet()) if (!jsonEquals(entry.getValue(), b.get(entry.getKey()))) return false;
            return true;
        }
        if (left instanceof List<?> a && right instanceof List<?> b) {
            if (a.size() != b.size()) return false;
            for (int index = 0; index < a.size(); index++) if (!jsonEquals(a.get(index), b.get(index))) return false;
            return true;
        }
        return left == null ? right == null : left.equals(right);
    }

    private static boolean nonEmpty(Object value) {
        return value instanceof String text && !text.isEmpty();
    }

    private static List<?> list(Object value) {
        return value instanceof List<?> items ? items : List.of();
    }

    private static String sha256Hex(byte[] bytes) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException("SHA-256 is unavailable", error);
        }
    }

    @SuppressWarnings("unchecked")
    private static <T> T cast(Object value) {
        return (T) value;
    }
}
