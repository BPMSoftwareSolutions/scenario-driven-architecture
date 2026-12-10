package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.adapters.SemanticTransformationRefusalException;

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
                } catch (SemanticTransformationRefusalException refusal) {
                    // A declared refuse fails the port's cell with its code; a mechanic cell (configured with one
                    // node, evaluated without its enclosing bindings) and any operand ruling answer the input
                    // (conformance/suites/value-graph-cell-outcome.v1.json).
                    if (refusal.isDeclared() && expression != configuration) throw refusal;
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(input, "VALUE", null);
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
            // Only the declared identity authority passes the carrier through; any other mechanic is undeclared.
            if ("mechanic:identity.v1".equals(context.authorityId())) {
                return new SemanticExecutionGraphScheduler.ProviderOutcome(input, "VALUE", null);
            }
            throw new IllegalStateException("UNDECLARED_EXECUTION_MECHANIC: '" + context.cellId() + "'");
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
