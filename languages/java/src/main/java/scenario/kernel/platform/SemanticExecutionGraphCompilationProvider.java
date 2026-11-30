package scenario.kernel.platform;

import scenario.kernel.adapters.CompiledPlanCache;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class SemanticExecutionGraphCompilationProvider {
    private static final SemanticExecutionGraphCompiler COMPILER = new SemanticExecutionGraphCompiler();

    // The declared sources members are exactly the members the compiler reads.
    // The invocation carrier threads the request input through the graph
    // source as a sibling `input` member; it is execution input, never
    // authority, so the duck-typed fast path normalizes to the declared member
    // set instead of returning the object whole (U12).
    private static final List<String> DECLARED_SOURCES_MEMBERS = List.of(
        "scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
        "semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
        "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
        "readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry", "authorityDigest");

    private SemanticExecutionGraphCompilationProvider() {}

    private static Map<String, Object> declaredSources(Map<String, Object> input, Map<?, ?> capability) {
        Map<String, Object> declaredCapability = new LinkedHashMap<>();
        declaredCapability.put("capabilityId", capability.get("capabilityId"));
        declaredCapability.put("rootScenarioId", capability.get("rootScenarioId"));
        Map<String, Object> sources = new LinkedHashMap<>();
        sources.put("capability", declaredCapability);
        for (String member : DECLARED_SOURCES_MEMBERS) {
            if (input.get(member) != null) sources.put(member, input.get(member));
        }
        return sources;
    }

    public static Map<String, Object> compilationSources(Object input) {
        if (!(input instanceof Map<?, ?> rawInput)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
        }
        Map<String, Object> inputMap = cast(rawInput);
        Object capabilityValue = inputMap.get("capability");
        if (capabilityValue instanceof Map<?, ?> capability
            && capability.get("capabilityId") instanceof String
            && inputMap.get("scenarios") instanceof List<?>) {
            return declaredSources(inputMap, capability);
        }
        Map<String, Object> graph = inputMap.get("authorityGraph") instanceof Map<?, ?> rawGraph ? cast(rawGraph) : inputMap;
        Object capabilityId = capabilityValue instanceof Map<?, ?> capabilityMap
            ? capabilityMap.get("capabilityId") : inputMap.get("capabilityId");
        Object rootScenarioId = graph.get("rootScenarioId");
        if (!(capabilityId instanceof String capabilityText)
            || !(rootScenarioId instanceof String rootText)
            || !(graph.get("scenarios") instanceof List<?>)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
        }
        Map<String, Object> capability = new LinkedHashMap<>();
        capability.put("capabilityId", capabilityText);
        capability.put("rootScenarioId", rootText);
        Map<String, Object> sources = new LinkedHashMap<>();
        sources.put("capability", capability);
        sources.put("scenarios", graph.get("scenarios"));
        sources.put("transitions", graph.get("transitions") != null ? graph.get("transitions") : List.of());
        sources.put("executionAuthorities", graph.get("executionAuthorities") != null ? graph.get("executionAuthorities") : List.of());
        sources.put("interfaceAuthority", graph.get("interfaceAuthority"));
        for (String key : List.of("scenarioOutcomes", "edgeGroups", "recurrenceAuthorities")) {
            if (graph.get(key) != null) sources.put(key, graph.get(key));
        }
        // Graph-v2 dispatch declarations pass through the declared-authority
        // shape untouched, so the compiler's v2 output path can preserve them.
        for (String key : List.of("graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration")) {
            if (graph.get(key) != null) sources.put(key, graph.get(key));
        }
        Object transformations = graph.get("semanticTransformations") != null
            ? graph.get("semanticTransformations") : inputMap.get("semanticTransformations");
        if (transformations != null) sources.put("semanticTransformations", transformations);
        Object sourceRefs = graph.get("sourceRefs") != null ? graph.get("sourceRefs") : inputMap.get("sourceRefs");
        if (sourceRefs != null) sources.put("sourceRefs", sourceRefs);
        if (inputMap.get("authorityDigest") != null) sources.put("authorityDigest", inputMap.get("authorityDigest"));
        return sources;
    }

    public static Map<String, Object> compileSemanticExecutionGraph(Map<String, Object> configuration, Object input) {
        return compileThrough(CompiledPlanCache.PROCESS, input);
    }

    /**
     * One compile of the declared sources through {@code plans}: a held plan,
     * or the compiler's (compiled-plan cache rules P1-P4).
     */
    public static Map<String, Object> compileThrough(CompiledPlanCache plans, Object input) {
        Map<String, Object> sources = compilationSources(input);
        CompiledPlanCache.Plan plan = plans.resolve(sources, () -> {
            Map<String, Object> built = COMPILER.compile(sources);
            return new CompiledPlanCache.Plan(built, GraphNormalizer.canonicalGraphDigest(cast(built.get("graph"))));
        });
        // The realization overlay must carry the canonical graph digest, so the
        // compile boundary returns the digest the data side binds into the
        // overlay. It also names the graph `canonicalGraph` and passes the
        // invocation input through, so a read -> compile -> execute chain
        // threads one carrier value.
        Map<String, Object> result = new LinkedHashMap<>(plan.compiled());
        result.put("canonicalGraph", plan.compiled().get("graph"));
        result.put("canonicalGraphDigest", plan.digest());
        if (input instanceof Map<?, ?> inputMap && inputMap.containsKey("input")) {
            result.put("input", inputMap.get("input"));
        }
        return result;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
