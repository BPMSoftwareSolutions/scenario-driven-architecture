package scenario.kernel.adapters;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;

/** Executes the canonical transformation vocabulary from authority data. */
public final class SemanticTransformationEngine {
    public Object transform(Map<String, Object> expression, Object input) {
        return evaluate(expression, Map.of("input", input, "root", input));
    }

    public Object transform(Map<String, Object> expression, Object input, Object root) {
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("input", input);
        scope.put("root", root);
        return evaluate(expression, scope);
    }

    public Object evaluateExpression(Object expression, Object input, Object root) {
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("input", input);
        scope.put("root", root);
        return evaluate(expression, scope);
    }

    private Object evaluate(Object expression, Map<String, Object> scope) {
        if (!(expression instanceof Map<?, ?> raw) || !raw.containsKey("op")) return expression;
        Map<String, Object> authority = object(raw);
        String operation = string(authority.get("op"));
        return switch (operation) {
            case "literal" -> authority.get("value");
            case "path" -> atPath(scope.getOrDefault(stringOr(authority.get("from"), "input"), null),
                stringOr(authority.get("path"), ""));
            case "object" -> evaluateObject(object(require(authority, "fields")), scope);
            case "array" -> array(require(authority, "items")).stream().map(item -> evaluate(item, scope)).toList();
            case "merge" -> evaluateMerge(array(require(authority, "values")), scope);
            case "map", "flat-map", "filter", "find", "some", "every" -> evaluateSequence(authority, scope, operation);
            case "includes" -> includes(
                evaluate(authority.get("in"), scope), evaluate(authority.get("value"), scope));
            case "intersects" -> array(evaluate(authority.get("left"), scope)).stream()
                .anyMatch(left -> array(evaluate(authority.get("right"), scope)).contains(left));
            case "equals" -> Objects.equals(evaluate(authority.get("left"), scope), evaluate(authority.get("right"), scope));
            case "length" -> length(evaluate(authority.get("value"), scope));
            case "greater-than" -> number(evaluate(authority.get("left"), scope)).doubleValue()
                > number(evaluate(authority.get("right"), scope)).doubleValue();
            case "if" -> bool(evaluate(authority.get("when"), scope))
                ? evaluate(authority.get("then"), scope) : evaluate(authority.get("else"), scope);
            case "unique" -> new ArrayList<>(new LinkedHashSet<>(array(evaluate(authority.get("value"), scope))));
            case "join" -> String.join(stringOr(authority.get("separator"), ""),
                array(evaluate(authority.get("value"), scope)).stream().map(this::text).toList());
            case "format" -> evaluateFormat(authority, scope);
            case "escape-html" -> escapeHtml(text(evaluate(authority.get("value"), scope)));
            case "sha256" -> sha256(text(evaluate(authority.get("value"), scope)));
            case "let" -> evaluateLet(authority, scope);
            default -> throw new IllegalStateException(
                "MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '" + operation + "'");
        };
    }

    private Map<String, Object> evaluateObject(Map<String, Object> fields, Map<String, Object> scope) {
        Map<String, Object> result = new LinkedHashMap<>();
        fields.forEach((name, value) -> result.put(name, evaluate(value, scope)));
        return result;
    }

    private Map<String, Object> evaluateMerge(List<Object> values, Map<String, Object> scope) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Object value : values) result.putAll(object(evaluate(value, scope)));
        return result;
    }

    private Object evaluateSequence(Map<String, Object> authority, Map<String, Object> scope, String operation) {
        List<Object> source = array(evaluate(require(authority, "from"), scope));
        String variable = string(require(authority, "as"));
        List<Object> result = new ArrayList<>();
        for (int index = 0; index < source.size(); index++) {
            Map<String, Object> next = new LinkedHashMap<>(scope);
            next.put(variable, source.get(index));
            next.put(variable + "Index", index);
            if (operation.equals("map")) result.add(evaluate(require(authority, "value"), next));
            else if (operation.equals("flat-map")) {
                Object mapped = evaluate(require(authority, "value"), next);
                if (mapped instanceof List<?> items) result.addAll(items);
                else result.add(mapped);
            } else {
                boolean matches = bool(evaluate(require(authority, "where"), next));
                if (operation.equals("filter") && matches) result.add(source.get(index));
                if (operation.equals("find") && matches) return source.get(index);
                if (operation.equals("some") && matches) return true;
                if (operation.equals("every") && !matches) return false;
            }
        }
        return switch (operation) {
            case "some" -> false;
            case "every" -> true;
            case "find" -> null;
            default -> result;
        };
    }

    private Object evaluateLet(Map<String, Object> authority, Map<String, Object> scope) {
        Map<String, Object> next = new LinkedHashMap<>(scope);
        object(require(authority, "bindings")).forEach((name, value) -> next.put(name, evaluate(value, next)));
        return evaluate(require(authority, "value"), next);
    }

    private String evaluateFormat(Map<String, Object> authority, Map<String, Object> scope) {
        String result = stringOr(authority.get("template"), "");
        for (var entry : object(require(authority, "values")).entrySet()) {
            result = result.replace("{" + entry.getKey() + "}", text(evaluate(entry.getValue(), scope)));
        }
        return result;
    }

    private static Object atPath(Object source, String path) {
        Object current = source;
        if (path.isBlank()) return current;
        for (String segment : path.split("\\.")) {
            if (current instanceof Map<?, ?> map) current = map.get(segment);
            else if (current instanceof List<?> list) current = list.get(Integer.parseInt(segment));
            else return null;
        }
        return current;
    }

    private static String escapeHtml(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\"", "&quot;").replace("'", "&#39;");
    }

    private static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return java.util.HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private String text(Object value) {
        return value instanceof String string ? string : JsonDocuments.canonicalize(value);
    }

    private static int length(Object value) {
        if (value instanceof List<?> list) return list.size();
        if (value instanceof String string) return string.length();
        throw new IllegalStateException("transformation value has no length");
    }

    private boolean includes(Object container, Object value) {
        if (container instanceof String string) return string.contains(text(value));
        return array(container).stream().anyMatch(item -> Objects.equals(item, value));
    }

    private static Object require(Map<String, Object> authority, String property) {
        if (!authority.containsKey(property)) throw new IllegalStateException("transformation requires " + property);
        return authority.get(property);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        if (!(value instanceof Map<?, ?>)) throw new IllegalStateException("transformation value is not an object");
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> array(Object value) {
        if (!(value instanceof List<?>)) throw new IllegalStateException("transformation value is not an array");
        return (List<Object>) value;
    }

    private static Number number(Object value) {
        if (!(value instanceof Number number)) throw new IllegalStateException("transformation value is not numeric");
        return number;
    }

    private static boolean bool(Object value) { return Boolean.TRUE.equals(value); }
    private static String string(Object value) { return (String) value; }
    private static String stringOr(Object value, String fallback) { return value instanceof String text ? text : fallback; }
}
