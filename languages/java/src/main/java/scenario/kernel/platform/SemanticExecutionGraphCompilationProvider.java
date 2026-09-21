package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class SemanticExecutionGraphCompilationProvider {
    private static final SemanticExecutionGraphCompiler COMPILER = new SemanticExecutionGraphCompiler();

    private SemanticExecutionGraphCompilationProvider() {}

    public static Map<String, Object> compilationSources(Object input) {
        if (!(input instanceof Map<?, ?> rawInput)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_COMPILATION_INPUT_INVALID");
        }
        Map<String, Object> inputMap = cast(rawInput);
        Object capabilityValue = inputMap.get("capability");
        if (capabilityValue instanceof Map<?, ?> capability
            && capability.get("capabilityId") instanceof String
            && inputMap.get("scenarios") instanceof List<?>) {
            return inputMap;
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
        Map<String, Object> compiled = COMPILER.compile(compilationSources(input));
        Map<String, Object> graph = cast(compiled.get("graph"));
        Map<String, Object> result = new LinkedHashMap<>(compiled);
        result.put("canonicalGraph", graph);
        result.put("canonicalGraphDigest", GraphNormalizer.canonicalGraphDigest(graph));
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
