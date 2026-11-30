import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.adapters.SemanticTransformationRefusalException;

/**
 * Reads one conformance vector on stdin and answers with a value or a refusal
 * code on stdout. The shared Node runner judges every target by the same rule.
 */
public final class MechanicVectorHost {
    private MechanicVectorHost() {}

    @SuppressWarnings("unchecked")
    public static void main(String[] args) throws Exception {
        String input = new String(System.in.readAllBytes(), StandardCharsets.UTF_8);
        Map<String, Object> payload = (Map<String, Object>) JsonDocuments.parse(input);
        Object expression = payload.get("expression");
        Map<String, Object> scope = payload.get("scope") instanceof Map<?, ?> value
            ? (Map<String, Object>) value : Map.of();
        Map<String, Object> result = new LinkedHashMap<>();
        try {
            // The vector's whole scope is the evaluation scope: named carrier
            // bindings beside input and root are read by `from`.
            Object value = expression instanceof Map<?, ?> authority
                ? new SemanticTransformationEngine().transformInScope((Map<String, Object>) authority, scope, null)
                : new SemanticTransformationEngine().evaluateExpression(expression, scope.get("input"), scope.get("root"));
            result.put("value", value);
        } catch (SemanticTransformationRefusalException refusal) {
            result.put("refused", refusal.getCode());
        }
        System.out.write(JsonDocuments.canonicalize(result).getBytes(StandardCharsets.UTF_8));
        System.out.flush();
    }
}
