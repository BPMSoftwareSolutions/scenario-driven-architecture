package scenario.kernel.platform;

import java.util.Map;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.kernel.bootstrap.DeclarationCache;

/**
 * The declared value and projection mechanics: what a port or a transition
 * projection returns is the binding's own configuration, or the binding's
 * declared transformation of the outcome. Each is a generic export the mechanic
 * registry binds by platform capability (java-mechanic-registry eventPorts and
 * stateProjections); none names a capability. Siblings: python
 * {@code platform/consumer.py} ({@code _port_handlers}, {@code _project_transition}),
 * node's composed {@code declarative-value} / {@code declarative-output} entries
 * and {@code semantic-transformation-evaluator.mjs}.
 */
public final class DeclarativeMechanics {
    private DeclarativeMechanics() {}

    /** The binding's declared outcome, whatever the input (a declarative value port). */
    public static Object declaredOutcome(Map<String, Object> configuration) {
        return DeclarationCache.copyJson(configuration == null ? null : configuration.get("outcome"));
    }

    /** The binding's declared output, whatever the outcome (a declarative state projection). */
    public static Object declaredOutput(Map<String, Object> configuration) {
        return DeclarationCache.copyJson(configuration == null ? null : configuration.get("output"));
    }

    /**
     * The binding's declared transformation of the value it receives, with the
     * invocation's root input as {@code root} (an authority transformation port
     * or an authority state projection).
     */
    public static Object authorityTransformation(Map<String, Object> configuration, Object input, Map<String, Object> context) {
        Object expression = configuration == null ? null : configuration.get("expression");
        if (!(expression instanceof Map<?, ?>)) throw new IllegalStateException("Transformation expression is invalid");
        Object root = context == null ? null : context.get("rootInput");
        return new SemanticTransformationEngine().evaluateExpression(expression, input, root);
    }
}
