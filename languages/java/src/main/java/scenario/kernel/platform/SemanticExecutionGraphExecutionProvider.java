package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class SemanticExecutionGraphExecutionProvider {
    @FunctionalInterface
    public interface ProviderResolver {
        SemanticExecutionGraphScheduler.Provider resolve(Map<String, Object> binding, Map<String, Object> configuration) throws Exception;
    }

    @FunctionalInterface
    public interface DeclaredProviderResolver {
        SemanticExecutionGraphScheduler.Provider resolve(Map<String, Object> entry, Map<String, Object> configuration) throws Exception;
    }

    private SemanticExecutionGraphExecutionProvider() {}

    public static Map<String, Object> executeSemanticExecutionGraph(
        Map<String, Object> configuration,
        Object input,
        Map<String, Object> context
    ) throws Exception {
        Map<String, Object> resolvedConfiguration = configuration == null ? Map.of() : configuration;
        Map<String, Object> resolvedContext = context == null ? Map.of() : context;
        Map<String, Object> plan = resolvePlan(input, resolvedConfiguration);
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
        return new SemanticExecutionGraphScheduler(plan, providers).execute(caseInput, rootExecutionId);
    }

    private static Map<String, Object> resolvePlan(Object input, Map<String, Object> configuration) {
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
            Object bindingsValue = configuration.get("overlayBindings");
            if (!(bindingsValue instanceof List<?>)) {
                throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
            }
            Map<String, Object> rule = new LinkedHashMap<>();
            rule.put("targetId", configuration.get("targetId"));
            rule.put("overlayId", configuration.get("overlayId"));
            rule.put("bindings", bindingsValue);
            Map<String, Object> overlayInput = new LinkedHashMap<>();
            overlayInput.put("canonicalGraph", graph);
            overlayInput.put("canonicalGraphDigest", digest);
            overlay = SemanticExecutionGraphOverlayProvider.buildSemanticExecutionGraphOverlay(rule, overlayInput);
        }
        Map<String, Object> mergedOverlay = new LinkedHashMap<>(overlay);
        if (mergedOverlay.get("canonicalGraphDigest") == null) mergedOverlay.put("canonicalGraphDigest", digest);
        Map<String, Object> plan = new LinkedHashMap<>();
        plan.put("executionEmbodimentPlanType", "consumer-execution-embodiment-plan.v3");
        plan.put("target", carrier.get("target") != null ? carrier.get("target") : "node");
        plan.put("canonicalGraph", graph);
        plan.put("canonicalGraphDigest", digest);
        plan.put("realizationOverlay", mergedOverlay);
        return plan;
    }

    private static Map<String, SemanticExecutionGraphScheduler.Provider> resolveProviders(
        Map<String, Object> plan,
        Map<String, Object> configuration,
        Map<String, Object> context
    ) throws Exception {
        Object contextProviders = context.get("providers");
        if (contextProviders != null) return castProviders(contextProviders);
        Object declared = configuration.get("providers");
        if (declared instanceof List<?> entries) {
            Object resolverValue = context.get("resolveDeclaredProvider");
            if (!(resolverValue instanceof DeclaredProviderResolver resolver)) {
                throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESOLUTION_MISSING");
            }
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
            for (Object rawEntry : entries) {
                Map<String, Object> entry = cast(rawEntry);
                providers.put(String.valueOf(entry.get("providerProfileId")), resolver.resolve(entry, configuration));
            }
            return providers;
        }
        Object resolverValue = context.get("resolveProvider");
        if (resolverValue instanceof ProviderResolver resolver) {
            Map<String, SemanticExecutionGraphScheduler.Provider> providers = new LinkedHashMap<>();
            Object bindingsValue = plan.get("realizationOverlay") instanceof Map<?, ?> overlay
                ? overlay.get("providerBindings") : null;
            if (bindingsValue instanceof List<?> bindings) {
                for (Object rawBinding : bindings) {
                    Map<String, Object> binding = cast(rawBinding);
                    providers.put(String.valueOf(binding.get("providerProfileId")), resolver.resolve(binding, configuration));
                }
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
