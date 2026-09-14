package scenario.kernel.platform;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class SemanticExecutionGraphOverlayProvider {
    private SemanticExecutionGraphOverlayProvider() {}

    public static Map<String, Object> buildSemanticExecutionGraphOverlay(Map<String, Object> configuration, Object input) {
        Map<String, Object> inputMap = input instanceof Map<?, ?> map ? cast(map) : null;
        Object graphValue = null;
        if (inputMap != null) {
            graphValue = inputMap.get("canonicalGraph");
            if (graphValue == null) graphValue = inputMap.get("graph");
            if (graphValue == null && inputMap.get("plan") instanceof Map<?, ?> plan) graphValue = plan.get("canonicalGraph");
        }
        if (!(graphValue instanceof Map<?, ?> rawGraph)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_GRAPH_MISSING");
        }
        Map<String, Object> graph = cast(rawGraph);

        Object declaredDigest = inputMap == null ? null : inputMap.get("canonicalGraphDigest");
        String digest = declaredDigest instanceof String text ? text : GraphNormalizer.canonicalGraphDigest(graph);

        Object declaredTarget = configuration == null ? null : configuration.get("targetId");
        Object carrierTarget = inputMap == null ? null : inputMap.get("targetId");
        String targetId = declaredTarget != null ? String.valueOf(declaredTarget)
            : carrierTarget != null ? String.valueOf(carrierTarget) : "node";

        Object bindingsValue = configuration == null ? null : configuration.get("bindings");
        if (!(bindingsValue instanceof List<?> bindings)) {
            throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDINGS_MISSING");
        }
        Map<String, Map<String, Object>> byMechanic = new LinkedHashMap<>();
        for (Object item : bindings) {
            Map<String, Object> entry = cast(item);
            byMechanic.put(String.valueOf(entry.get("mechanicId")), entry);
        }
        List<Map<String, Object>> providerBindings = new ArrayList<>();
        if (graph.get("requiredProviderSlots") instanceof List<?> slots) {
            for (Object item : slots) {
                Map<String, Object> slot = cast(item);
                String mechanicId = String.valueOf(slot.get("mechanicId"));
                Map<String, Object> rule = byMechanic.get(mechanicId);
                if (rule == null) {
                    throw new IllegalStateException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_MISSING: '" + mechanicId + "'");
                }
                Map<String, Object> binding = new LinkedHashMap<>();
                binding.put("slotId", slot.get("slotId"));
                binding.put("cellId", slot.get("cellId"));
                binding.put("mechanicId", slot.get("mechanicId"));
                binding.put("providerProfileId", rule.get("providerProfileId"));
                binding.put("providerProfileDigest", rule.get("providerProfileDigest"));
                binding.put("implementationRef", rule.get("implementationRef"));
                providerBindings.add(binding);
            }
        }
        Object declaredOverlayId = configuration == null ? null : configuration.get("overlayId");
        String overlayId = declaredOverlayId != null
            ? String.valueOf(declaredOverlayId) : "overlay:" + graph.get("graphId") + ":" + targetId;
        Map<String, Object> overlay = new LinkedHashMap<>();
        overlay.put("overlayType", "execution-graph-realization-overlay.v1");
        overlay.put("overlayId", overlayId);
        overlay.put("graphId", graph.get("graphId"));
        overlay.put("canonicalGraphDigest", digest);
        overlay.put("targetId", targetId);
        overlay.put("providerBindings", providerBindings);
        overlay.put("physicalCells", new ArrayList<>());
        overlay.put("physicalEdges", new ArrayList<>());
        return overlay;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
