package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.SemanticTransformationEngine;

public final class SemanticExecutionGraphMechanicProvider {
    private static final Set<String> COLLECTION_OPERATORS = Set.of("map", "flat-map", "filter", "find", "some", "every");
    private static final SemanticTransformationEngine ENGINE = new SemanticTransformationEngine();

    private SemanticExecutionGraphMechanicProvider() {}

    public static SemanticExecutionGraphScheduler.Provider createMechanicProvider() {
        Map<String, Integer> occurrenceByCell = new LinkedHashMap<>();
        return (input, context) -> {
            Map<String, Object> configuration = context.configuration();
            Object expression = configuration;
            if (configuration != null
                && configuration.get("binding") instanceof Map<?, ?> binding
                && binding.get("configuration") instanceof Map<?, ?> bindingConfiguration) {
                Object declared = bindingConfiguration.get("expression");
                expression = declared != null ? declared : configuration;
            }
            if (expression instanceof Map<?, ?> rawExpression && rawExpression.get("op") instanceof String operation) {
                Map<String, Object> expressionMap = cast(rawExpression);
                Object transformationInput = context.decompositionInput() != null ? context.decompositionInput() : input;
                Object root = context.rootInput() != null ? context.rootInput() : input;
                Object outcomeValue;
                try {
                    outcomeValue = ENGINE.transform(expressionMap, transformationInput, root);
                } catch (Exception failure) {
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(input, "VALUE", null);
                }
                if (outcomeValue == null) {
                    String pathScope = "path".equals(operation) ? stringOr(expressionMap.get("from"), "input") : null;
                    if ("input".equals(pathScope) || "root".equals(pathScope)) {
                        return new SemanticExecutionGraphScheduler.ProviderOutcome(false, "FALSE", null);
                    }
                    throw new IllegalStateException("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
                }
                if (COLLECTION_OPERATORS.contains(operation)) {
                    int occurrence = occurrenceByCell.getOrDefault(context.cellId(), 0);
                    occurrenceByCell.put(context.cellId(), occurrence + 1);
                    Object source = expressionMap.get("from") != null
                        ? ENGINE.evaluateExpression(expressionMap.get("from"), transformationInput, root) : List.of();
                    int iterations = source instanceof List<?> list ? list.size() : 0;
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(
                        outcomeValue, occurrence < iterations ? "CONTINUE" : "STOP", null);
                }
                return new SemanticExecutionGraphScheduler.ProviderOutcome(outcomeValue, null, null);
            }
            return new SemanticExecutionGraphScheduler.ProviderOutcome(input, "VALUE", null);
        };
    }

    private static String stringOr(Object value, String fallback) {
        return value instanceof String text ? text : fallback;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
