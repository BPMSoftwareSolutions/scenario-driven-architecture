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
                    // As csharp's SemanticExecutionGraphMechanicProvider.cs: the node reference normalizes an absent
                    // binding or path to null, never undefined, so a null outcome is a declared value. Only a literal
                    // or let whose operand is absent entirely is the reference's lexical-binding refusal.
                    boolean operandAbsent = ("literal".equals(operation) || "let".equals(operation))
                        && !expressionMap.containsKey("value");
                    if (operandAbsent) throw new IllegalStateException("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(null, "VALUE", null);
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

    /**
     * The value one value-graph cell answers for its declared expression, over
     * the cell's input and the root input: the provider the scheduler invokes,
     * called once on a fresh cell whose binding carries the expression as a
     * realized graph binds an authority transformation. The JSON boundary of a
     * value-graph cell's outcome (conformance/suites/value-graph-cell-outcome.v1.json).
     */
    public static Object valueCellOutcome(Object expression, Object input, Object root) throws Exception {
        Map<String, Object> bindingConfiguration = new LinkedHashMap<>();
        bindingConfiguration.put("expression", expression);
        Map<String, Object> binding = new LinkedHashMap<>();
        binding.put("configuration", bindingConfiguration);
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("binding", binding);
        return createMechanicProvider().execute(input, new SemanticExecutionGraphScheduler.ExecutionContext(
            "value-cell", "value-cell", "value-cell", "value-cell", null, configuration, null, root, null)).outcomeValue();
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
