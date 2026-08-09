package scenario.kernel.adapters;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import scenario.kernel.execution.ContractAdmissionException;
import scenario.kernel.execution.ContractValidator;
import scenario.kernel.generated.ContractReference;

/** A deliberately bounded JSON-Schema adapter that rejects unsupported mechanics. */
public final class JsonSchemaContractValidator implements ContractValidator {
    private static final List<String> SUPPORTED = List.of(
        "type", "required", "properties", "additionalProperties", "minLength", "items"
    );
    private final Map<String, Map<String, Object>> schemas;

    public JsonSchemaContractValidator(Map<String, Map<String, Object>> schemas) {
        this.schemas = Map.copyOf(schemas);
    }

    @Override
    public CompletionStage<Object> admit(ContractReference contract, Object value) {
        Map<String, Object> schema = schemas.get(contract.contractId());
        if (schema == null) return CompletableFuture.failedFuture(
            new ContractAdmissionException("No schema authority for contract '" + contract.contractId() + "'."));
        try {
            admitSchema(schema, value);
            return CompletableFuture.completedFuture(value);
        } catch (RuntimeException error) {
            return CompletableFuture.failedFuture(error);
        }
    }

    public Object admitSchema(Map<String, Object> schema, Object value) {
        validateSupported(schema);
        if (!matches(schema, value)) throw new ContractAdmissionException("Canonical value rejected by schema authority.");
        return value;
    }

    @SuppressWarnings("unchecked")
    private boolean matches(Map<String, Object> schema, Object value) {
        String type = (String) schema.get("type");
        if (type != null && !matchesType(type, value)) return false;
        Object minLength = schema.get("minLength");
        if (minLength instanceof Number minimum && value instanceof String text && text.length() < minimum.intValue()) {
            return false;
        }
        if (value instanceof Map<?, ?> object) {
            List<String> required = (List<String>) schema.getOrDefault("required", List.of());
            if (required.stream().anyMatch(key -> !object.containsKey(key))) return false;
            Map<String, Object> properties = (Map<String, Object>) schema.getOrDefault("properties", Map.of());
            if (Boolean.FALSE.equals(schema.get("additionalProperties"))
                && object.keySet().stream().anyMatch(key -> !properties.containsKey(key))) return false;
            for (Map.Entry<String, Object> property : properties.entrySet()) {
                if (object.containsKey(property.getKey())
                    && !matches((Map<String, Object>) property.getValue(), object.get(property.getKey()))) return false;
            }
        }
        if (value instanceof List<?> array && schema.get("items") instanceof Map<?, ?> itemSchema) {
            for (Object item : array) {
                if (!matches((Map<String, Object>) itemSchema, item)) return false;
            }
        }
        return true;
    }

    private void validateSupported(Map<String, Object> schema) {
        List<String> unsupported = schema.keySet().stream().filter(key -> !SUPPORTED.contains(key)).sorted().toList();
        if (!unsupported.isEmpty()) {
            throw new IllegalStateException(
                "MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics '" + String.join(",", unsupported) + "'");
        }
        Object properties = schema.get("properties");
        if (properties instanceof Map<?, ?> map) {
            for (Object child : map.values()) validateSupported(castSchema(child));
        }
        if (schema.get("items") != null) validateSupported(castSchema(schema.get("items")));
    }

    @SuppressWarnings("unchecked")
    private Map<String, Object> castSchema(Object value) {
        return (Map<String, Object>) value;
    }

    private boolean matchesType(String type, Object value) {
        return switch (type) {
            case "object" -> value instanceof Map<?, ?>;
            case "array" -> value instanceof List<?>;
            case "string" -> value instanceof String;
            case "integer" -> value instanceof Byte || value instanceof Short || value instanceof Integer || value instanceof Long;
            case "number" -> value instanceof Number;
            case "boolean" -> value instanceof Boolean;
            case "null" -> value == null;
            default -> throw new IllegalStateException("MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema type '" + type + "'");
        };
    }
}
