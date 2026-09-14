package scenario.kernel.platform;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;

public final class SemanticExecutionGraphDeclaredReadProvider {
    @FunctionalInterface
    public interface ReadQuery {
        Object query(String statement, Map<String, Object> options) throws Exception;
    }

    private SemanticExecutionGraphDeclaredReadProvider() {}

    public static SemanticExecutionGraphScheduler.Provider createDeclaredReadProvider(Map<String, Object> host) {
        Map<String, Object> resolvedHost = host == null ? Map.of() : host;
        return (input, context) -> {
            Map<String, Object> configuration = Map.of();
            Map<String, Object> cellConfiguration = context.configuration();
            if (cellConfiguration != null) {
                if (cellConfiguration.get("binding") instanceof Map<?, ?> binding
                    && binding.get("configuration") instanceof Map<?, ?> bindingConfiguration) {
                    configuration = cast(bindingConfiguration);
                } else {
                    configuration = cellConfiguration;
                }
            }
            Object statement = configuration.get("statement");
            if (!(statement instanceof String text) || text.isEmpty()) {
                throw new IllegalStateException("DECLARED_READ_STATEMENT_MISSING");
            }
            Object queryValue = resolvedHost.get("readQuery");
            if (!(queryValue instanceof ReadQuery query)) {
                throw new IllegalStateException("DECLARED_READ_EXECUTOR_MISSING");
            }
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("input", input);
            options.put("rowLimit", 1);
            options.put("retainObjects", false);
            Object result = query.query(text, options);
            if (!(result instanceof Map<?, ?> resultMap)) {
                throw new IllegalStateException("DECLARED_READ_AUTHORITY_NOT_COHERENT");
            }
            List<?> recordsets = resultMap.get("recordsets") instanceof List<?> recordsetsList ? recordsetsList : null;
            if (Boolean.TRUE.equals(resultMap.get("truncated")) || recordsets == null || recordsets.size() != 1) {
                throw new IllegalStateException("DECLARED_READ_AUTHORITY_NOT_COHERENT");
            }
            List<?> first = recordsets.get(0) instanceof List<?> firstList ? firstList : null;
            if (first == null || first.size() != 1) {
                throw new IllegalStateException("DECLARED_READ_AUTHORITY_NOT_COHERENT");
            }
            Object record = first.get(0);
            Object resultColumn = configuration.get("resultColumn");
            Object value = resultColumn == null
                ? record
                : (record instanceof Map<?, ?> recordMap ? recordMap.get(String.valueOf(resultColumn)) : null);
            if (value instanceof String encoded) value = JsonDocuments.parse(encoded);
            return new SemanticExecutionGraphScheduler.ProviderOutcome(value, null, null);
        };
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
