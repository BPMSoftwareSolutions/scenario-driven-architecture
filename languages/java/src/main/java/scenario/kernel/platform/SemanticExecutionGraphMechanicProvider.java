package scenario.kernel.platform;

import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.adapters.SemanticTransformationRefusalException;

public final class SemanticExecutionGraphMechanicProvider {
    private static final Set<String> COLLECTION_OPERATORS = Set.of("map", "flat-map", "filter", "find", "some", "every");
    private static final SemanticTransformationEngine ENGINE = new SemanticTransformationEngine();

    private SemanticExecutionGraphMechanicProvider() {}

    public static SemanticExecutionGraphScheduler.Provider createMechanicProvider() {
        return (input, context) -> {
            Map<String, Object> configuration = context.configuration();
            Object expression = configuration;
            if (configuration != null
                && configuration.get("binding") instanceof Map<?, ?> binding
                && binding.get("configuration") instanceof Map<?, ?> bindingConfiguration) {
                Object declared = bindingConfiguration.get("expression");
                expression = declared != null ? declared : configuration;
            }
            // The port's cell binds the port's whole expression; a mechanic cell of its decomposition is configured with one node.
            boolean port = expression != configuration;
            if (expression instanceof Map<?, ?> rawExpression && rawExpression.get("op") instanceof String operation) {
                Map<String, Object> expressionMap = cast(rawExpression);
                Object transformationInput = context.decompositionInput() != null ? context.decompositionInput() : input;
                Object root = context.rootInput() != null ? context.rootInput() : input;
                Object outcomeValue;
                try {
                    outcomeValue = ENGINE.transform(expressionMap, transformationInput, root);
                } catch (SemanticTransformationRefusalException refusal) {
                    // A declared refuse refuses the port's cell, which evaluates the whole expression, and the scheduler
                    // fails it. A mechanic cell evaluates its node apart from its enclosing bindings and branch selections,
                    // so a refuse it reaches is not its refusal (conformance/execution-graph/value-graph-cell-outcomes.v1.json).
                    if (refusal.isDeclared() && port) throw refusal;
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
                    // Evaluated whole in its first occurrence, so that occurrence answers STOP: the outcome is the
                    // complete collection result and the recurrence is never re-entered to carry it once per item.
                    return new SemanticExecutionGraphScheduler.ProviderOutcome(outcomeValue, "STOP", null);
                }
                return new SemanticExecutionGraphScheduler.ProviderOutcome(outcomeValue, null, null);
            }
            return new SemanticExecutionGraphScheduler.ProviderOutcome(input, "VALUE", null);
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
