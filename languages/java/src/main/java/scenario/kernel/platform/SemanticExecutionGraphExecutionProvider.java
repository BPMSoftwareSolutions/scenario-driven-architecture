package scenario.kernel.platform;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.BiFunction;
import java.util.function.BiPredicate;
import scenario.kernel.adapters.DeclaredProviderOperation;

public final class SemanticExecutionGraphExecutionProvider {
    private static final String NATIVE_CONTRACT_ADMISSION_ID = "sda-schema-contract-admission.v1";

    @FunctionalInterface
    public interface ProviderResolver {
        SemanticExecutionGraphScheduler.Provider resolve(Map<String, Object> binding, Map<String, Object> configuration) throws Exception;
    }

    /** The host's generic provider operation: a bound provider profile identity, the cell's input and what it is told of the cell in, a provider result envelope or a bare value out. */
    @FunctionalInterface
    public interface ProviderOperation {
        Object invoke(String providerProfileId, Object input, Map<String, Object> context) throws Exception;
    }

    private SemanticExecutionGraphExecutionProvider() {}

    /**
     * The plan entry: executes a materialized plan whose every bound provider profile is invoked through one
     * host-supplied generic provider operation, invokeProvider(providerProfileId, input, context), answering a provider
     * result envelope ({outcomeValue, outcomeVariant?, disposition?}) or a bare value. A refusal of the operation
     * is the cell's failure, as any provider's is. The host may also bind edge projection,
     * projectBinding(bindingAuthorityId, input), and contract admission, admitContract(contractId, value); a
     * collaborator it does not bind is absent, as it is to the scheduler.
     */
    public static Map<String, Object> executeSemanticExecutionGraphPlan(
        Map<String, Object> plan,
        Object input,
        String rootExecutionId,
        ProviderOperation invokeProvider,
        BiFunction<String, Object, Object> projectBinding,
        BiPredicate<String, Object> admitContract
    ) throws Exception {
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        if (plan.get("realizationOverlay") instanceof Map<?, ?> overlay && overlay.get("providerBindings") instanceof List<?> bindings) {
            for (Object binding : bindings) {
                if (binding instanceof Map<?, ?> declared && declared.get("providerProfileId") instanceof String profileId) {
                    providers.put(profileId, (value, context) -> providerResult(invokeProvider.invoke(profileId, value, providerContext(context))));
                }
            }
        }
        SemanticExecutionGraphScheduler.Options options = SemanticExecutionGraphScheduler.Options.builder(providers)
            .projectBinding(projectBinding == null ? null : (bindingAuthorityId, value, context) -> projectBinding.apply(bindingAuthorityId, value))
            .admitContract(admitContract == null ? null : (contractId, value, direction, cellId) -> admitContract.test(contractId, value))
            .build();
        return new SemanticExecutionGraphScheduler(plan, options).execute(input, rootExecutionId);
    }

    /**
     * The carrier entry with its providers supplied by one host-supplied generic provider operation: every profile
     * the realized plan binds, except the kernel-native contract admission, is invoked as
     * invokeProvider(providerProfileId, input, context), exactly as the plan entry's are.
     */
    public static Map<String, Object> executeSemanticExecutionGraphThrough(
        Map<String, Object> configuration,
        Object input,
        Map<String, Object> context,
        ProviderOperation invokeProvider
    ) throws Exception {
        Map<String, Object> resolvedConfiguration = configuration == null ? Map.of() : configuration;
        Map<String, Object> declaredContext = context == null ? Map.of() : context;
        Map<String, Object> plan = resolvePlan(input, resolvedConfiguration, declaredContext);
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
        if (plan.get("realizationOverlay") instanceof Map<?, ?> overlay && overlay.get("providerBindings") instanceof List<?> bindings) {
            for (Object binding : bindings) {
                if (binding instanceof Map<?, ?> declared && declared.get("providerProfileId") instanceof String profileId
                    && !NATIVE_CONTRACT_ADMISSION_ID.equals(profileId)) {
                    providers.put(profileId, (value, executionContext) -> providerResult(invokeProvider.invoke(profileId, value, providerContext(executionContext))));
                }
            }
        }
        Map<String, Object> withProviders = new LinkedHashMap<>(declaredContext);
        withProviders.put("providers", providers);
        return executeSemanticExecutionGraph(resolvedConfiguration, input, withProviders);
    }

    // What a host provider operation is told of the cell it serves: its identity, the executing scenario's root
    // input and the entering decomposition input, null when absent.
    private static Map<String, Object> providerContext(SemanticExecutionGraphScheduler.ExecutionContext context) {
        Map<String, Object> told = new LinkedHashMap<>();
        told.put("cellId", context == null ? null : context.cellId());
        told.put("rootInput", context == null ? null : context.rootInput());
        told.put("decompositionInput", context == null ? null : context.decompositionInput());
        return told;
    }

    // A provider result envelope carries its outcomeValue member; any other value is the bare outcome.
    private static SemanticExecutionGraphScheduler.ProviderOutcome providerResult(Object result) {
        if (!(result instanceof Map<?, ?> envelope) || !envelope.containsKey("outcomeValue")) {
            return new SemanticExecutionGraphScheduler.ProviderOutcome(result);
        }
        return new SemanticExecutionGraphScheduler.ProviderOutcome(
            envelope.get("outcomeValue"),
            envelope.get("outcomeVariant") instanceof String variant ? variant : null,
            envelope.get("disposition") instanceof String disposition ? disposition : "completed");
    }

    public static Map<String, Object> executeSemanticExecutionGraph(
        Map<String, Object> configuration,
        Object input,
        Map<String, Object> context
    ) throws Exception {
        Map<String, Object> resolvedConfiguration = configuration == null ? Map.of() : configuration;
        Map<String, Object> resolvedContext = context == null ? Map.of() : context;
        // The registry's declared providers join the runner's own; a profile both
        // declare is refused as a duplicate by the declared-provider resolver (D15).
        if (resolvedContext.get("declaredProviders") instanceof List<?> declaredProviders && !declaredProviders.isEmpty()) {
            List<Object> joined = new ArrayList<>();
            if (resolvedConfiguration.get("providers") instanceof List<?> own) joined.addAll(own);
            joined.addAll(declaredProviders);
            Map<String, Object> merged = new LinkedHashMap<>(resolvedConfiguration);
            merged.put("providers", joined);
            resolvedConfiguration = merged;
        }
        Map<String, Object> plan = resolvePlan(input, resolvedConfiguration, resolvedContext);
        Map<String, SemanticExecutionGraphScheduler.Provider> providers = resolveProviders(plan, resolvedConfiguration, resolvedContext);
        Object caseInput;
        if (input instanceof Map<?, ?> inputMap && inputMap.containsKey("input")) {
            caseInput = inputMap.get("input");
        } else if (resolvedContext.get("rootInput") != null) {
            caseInput = resolvedContext.get("rootInput");
        } else {
            caseInput = input;
        }
        String rootExecutionId = resolvedContext.get("rootExecutionId") instanceof String contextRoot ? contextRoot
            : resolvedConfiguration.get("rootExecutionId") instanceof String declaredRoot ? declaredRoot : null;
        // The carrier's testimony sink, when the invocation declares one (python
        // execution provider's on_testimony): the scheduler emits each record to it.
        SemanticExecutionGraphScheduler.TestimonySink testimony =
            resolvedContext.get("onTestimony") instanceof SemanticExecutionGraphScheduler.TestimonySink sink ? sink : null;
        SemanticExecutionGraphScheduler.Options options = SemanticExecutionGraphScheduler.Options.builder(providers)
            .admitContract(resolveContractAdmission(plan, resolvedContext))
            .testimonySink(testimony)
            .build();
        return new SemanticExecutionGraphScheduler(plan, options).execute(caseInput, rootExecutionId);
    }

    private static SemanticExecutionGraphScheduler.ContractAdmission resolveContractAdmission(
        Map<String, Object> plan,
        Map<String, Object> context
    ) {
        if (context.get("admitContract") instanceof SemanticExecutionGraphScheduler.ContractAdmission supplied) {
            return supplied;
        }
        if (plan.get("contractCatalog") instanceof Map<?, ?> rawCatalog
            && rawCatalog.get("contracts") instanceof Map<?, ?> contracts
            && !contracts.isEmpty()) {
            SemanticContractCatalogAdmission admission = new SemanticContractCatalogAdmission(cast(rawCatalog));
            return (contractId, value, direction, cellId) -> admission.admits(contractId, value);
        }
        return null;
    }

    private static Map<String, Object> resolvePlan(Object input, Map<String, Object> configuration, Map<String, Object> context) {
        Object carrierValue = input instanceof Map<?, ?> inputMap && inputMap.get("plan") instanceof Map<?, ?> plan
            ? plan : input;
        if (!(carrierValue instanceof Map<?, ?> rawCarrier)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
        }
        Map<String, Object> carrier = cast(rawCarrier);
        Object graphValue = carrier.get("canonicalGraph") != null ? carrier.get("canonicalGraph") : carrier.get("graph");
        if (!(graphValue instanceof Map<?, ?> rawGraph)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
        }
        Map<String, Object> graph = cast(rawGraph);
        Object digestValue = carrier.get("canonicalGraphDigest");
        String digest = digestValue instanceof String text ? text : GraphNormalizer.canonicalGraphDigest(graph);
        Map<String, Object> overlay;
        if (carrier.get("realizationOverlay") instanceof Map<?, ?> rawOverlay) {
            overlay = cast(rawOverlay);
        } else {
            overlay = realizeOverlay(graph, digest, configuration, context);
            if (overlay == null) throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
        }
        Map<String, Object> mergedOverlay = new LinkedHashMap<>(overlay);
        if (mergedOverlay.get("canonicalGraphDigest") == null) mergedOverlay.put("canonicalGraphDigest", digest);
        // The accepted graph/plan pairs are exact: graph-v2 carriers carry plan
        // v4, graph-v1 carriers carry plan v3. A carrier that declares its own
        // plan type keeps it, so the scheduler's exact-pair gate still rules.
        Object declaredPlanType = carrier.get("executionEmbodimentPlanType");
        String planType = declaredPlanType instanceof String declared ? declared
            : "sda-semantic-execution-graph.v2".equals(String.valueOf(graph.get("graphType")))
                ? "consumer-execution-embodiment-plan.v4"
                : "consumer-execution-embodiment-plan.v3";
        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("executionEmbodimentPlanType", planType);
        plan.put("target", carrier.get("target") != null ? carrier.get("target") : "node");
        plan.put("canonicalGraph", graph);
        plan.put("canonicalGraphDigest", digest);
        plan.put("realizationOverlay", mergedOverlay);
        if (carrier.get("contractCatalog") instanceof Map<?, ?> contractCatalog) {
            plan.put("contractCatalog", contractCatalog);
        }
        return plan;
    }

    /**
     * The overlay a graph runner realizes for a plan that carries none (python
     * {@code realize_overlay}): from its own {@code overlayBindings} and the
     * registry's ({@code declaredOverlayBindings}, declared-read port rule D15),
     * or null when neither declares a rule. Every realization of a delivery's
     * plan uses this, so the plan that runs and the plan its evidence names are
     * one.
     */
    public static Map<String, Object> realizeOverlay(
        Map<String, Object> graph, String digest, Map<String, Object> configuration, Map<String, Object> context
    ) {
        Map<String, Object> resolvedConfiguration = configuration == null ? Map.of() : configuration;
        Object bindingsValue = resolvedConfiguration.get("overlayBindings");
        List<?> registryRules = context != null && context.get("declaredOverlayBindings") instanceof List<?> rules
            ? rules : List.of();
        if (!(bindingsValue instanceof List<?>) && registryRules.isEmpty()) return null;
        List<Object> bindings = new ArrayList<>(bindingsValue instanceof List<?> declaredBindings ? declaredBindings : List.of());
        // The registry's rules join the runner's; a mechanic both bind is a
        // conflict, never a silent override (declared-read port rule D15).
        Set<Object> ruled = new LinkedHashSet<>();
        for (Object item : bindings) {
            if (item instanceof Map<?, ?> entry) ruled.add(entry.get("mechanicId"));
        }
        for (Object item : registryRules) {
            if (!(item instanceof Map<?, ?> entry) || !(entry.get("mechanicId") instanceof String mechanicId)) {
                throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_INVALID");
            }
            if (!ruled.add(mechanicId)) {
                throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:" + mechanicId);
            }
            bindings.add(item);
        }
        boolean nativeDeclared = false;
        for (Object item : bindings) {
            if (item instanceof Map<?, ?> entry
                && NATIVE_CONTRACT_ADMISSION_ID.equals(String.valueOf(entry.get("mechanicId")))) {
                nativeDeclared = true;
            }
        }
        if (!nativeDeclared) {
            Map<String, Object> nativeBinding = new LinkedHashMap<>();
            nativeBinding.put("mechanicId", NATIVE_CONTRACT_ADMISSION_ID);
            nativeBinding.put("providerProfileId", NATIVE_CONTRACT_ADMISSION_ID);
            nativeBinding.put("providerProfileDigest", "sha256:" + "0".repeat(64));
            nativeBinding.put("implementationRef", "kernel:native-contract-admission");
            bindings.add(nativeBinding);
        }
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("targetId", resolvedConfiguration.get("targetId"));
        rule.put("overlayId", resolvedConfiguration.get("overlayId"));
        rule.put("bindings", bindings);
        Map<String, Object> overlayInput = new LinkedHashMap<>();
        overlayInput.put("canonicalGraph", graph);
        overlayInput.put("canonicalGraphDigest", digest);
        return SemanticExecutionGraphOverlayProvider.buildSemanticExecutionGraphOverlay(rule, overlayInput);
    }

    private static Map<String, SemanticExecutionGraphScheduler.Provider> resolveProviders(
        Map<String, Object> plan,
        Map<String, Object> configuration,
        Map<String, Object> context
    ) throws Exception {
        List<Map<String, Object>> bindings = new ArrayList<>();
        Object bindingsValue = plan.get("realizationOverlay") instanceof Map<?, ?> overlay
            ? overlay.get("providerBindings") : null;
        if (bindingsValue instanceof List<?> declared) {
            for (Object item : declared) bindings.add(cast(item));
        }
        boolean nativeRequired = bindings.stream().anyMatch(binding ->
            NATIVE_CONTRACT_ADMISSION_ID.equals(String.valueOf(binding.get("providerProfileId"))));
        Map<String, SemanticExecutionGraphScheduler.Provider> providers;
        try {
            providers = resolveBaseProviders(plan, configuration, context);
        } catch (IllegalStateException error) {
            boolean nativeOnly = !bindings.isEmpty() && bindings.stream().allMatch(binding ->
                NATIVE_CONTRACT_ADMISSION_ID.equals(String.valueOf(binding.get("providerProfileId"))));
            if (nativeOnly && String.valueOf(error.getMessage()).contains("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING")) {
                providers = new LinkedHashMap<>();
            } else {
                throw error;
            }
        }
        Map<String, SemanticExecutionGraphScheduler.Provider> resolved = new LinkedHashMap<>(providers);
        if (nativeRequired && resolved.get(NATIVE_CONTRACT_ADMISSION_ID) == null) {
            resolved.put(NATIVE_CONTRACT_ADMISSION_ID, SemanticExecutionGraphMechanicProvider.createMechanicProvider());
        }
        return resolved;
    }

    private static Map<String, SemanticExecutionGraphScheduler.Provider> resolveBaseProviders(
        Map<String, Object> plan,
        Map<String, Object> configuration,
        Map<String, Object> context
    ) throws Exception {
        boolean hasBase = context.get("providers") != null;
        Map<String, SemanticExecutionGraphScheduler.Provider> base = hasBase ? castProviders(context.get("providers")) : Map.of();
        Set<String> requiredProfiles = new LinkedHashSet<>();
        Object bindingsValue = plan.get("realizationOverlay") instanceof Map<?, ?> overlay
            ? overlay.get("providerBindings") : null;
        List<Map<String, Object>> bindings = new ArrayList<>();
        if (bindingsValue instanceof List<?> declaredBindings) {
            for (Object rawBinding : declaredBindings) {
                Map<String, Object> binding = cast(rawBinding);
                bindings.add(binding);
                if (binding.get("providerProfileId") instanceof String profileId) requiredProfiles.add(profileId);
            }
        }
        if (hasBase || configuration.get("providers") instanceof List<?>) {
            return DeclaredProviderOperation.resolveDeclaredProviders(configuration, context, base, requiredProfiles);
        }
        Object resolverValue = context.get("resolveProvider");
        if (resolverValue instanceof ProviderResolver resolver) {
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
            for (Map<String, Object> binding : bindings) {
                providers.put(String.valueOf(binding.get("providerProfileId")), resolver.resolve(binding, configuration));
            }
            return providers;
        }
        throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, SemanticExecutionGraphScheduler.Provider> castProviders(Object value) {
        return (Map<String, SemanticExecutionGraphScheduler.Provider>) value;
    }
}
