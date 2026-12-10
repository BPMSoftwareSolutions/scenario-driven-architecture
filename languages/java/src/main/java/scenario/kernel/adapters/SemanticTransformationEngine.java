package scenario.kernel.adapters;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collection;
import java.util.Collections;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.regex.PatternSyntaxException;

/**
 * Executes the canonical transformation vocabulary from authority data against
 * the declared mechanic conformance vectors. The vectors are the authority; no
 * target's runtime is the specification.
 */
public final class SemanticTransformationEngine {
    /**
     * The native execution boundary a bounded pure program supplies. The engine
     * resolves generic operations; counting, budget enforcement, declared
     * document selection, and transformation references belong to the loader
     * that admitted the program.
     */
    public interface ExecutionContext {
        void enter();

        void leave();

        void text(long length);

        void inspect(Object value);

        Object select(String name, Object selections, boolean stripBom);

        Object call(String target, Object value);
    }

    public Object transform(Map<String, Object> expression, Object input) {
        return transform(expression, input, input, null);
    }

    public Object transform(Map<String, Object> expression, Object input, Object root) {
        return transform(expression, input, root, null);
    }

    public Object transform(Map<String, Object> expression, Object input, Object root, ExecutionContext execution) {
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("input", input);
        scope.put("root", root);
        return evaluate(expression, scope, execution);
    }

    public Object evaluateExpression(Object expression, Object input, Object root) {
        return evaluateExpression(expression, input, root, null);
    }

    public Object evaluateExpression(Object expression, Object input, Object root, ExecutionContext execution) {
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("input", input);
        scope.put("root", root);
        return evaluate(expression, scope, execution);
    }

    public Object transformInScope(Map<String, Object> expression, Map<String, Object> scope, ExecutionContext execution) {
        return evaluate(expression, new LinkedHashMap<>(scope), execution);
    }

    private Object evaluate(Object expression, Map<String, Object> scope, ExecutionContext execution) {
        if (!(expression instanceof Map<?, ?> raw) || !raw.containsKey("op")) return deepClone(expression);
        Map<String, Object> authority = object(raw);
        if (execution != null) execution.enter();
        try {
            Object result = evaluateOperation(authority, scope, execution);
            if (execution != null) execution.inspect(result);
            return result;
        } finally {
            if (execution != null) execution.leave();
        }
    }

    private Object evaluateOperation(Map<String, Object> authority, Map<String, Object> scope, ExecutionContext execution) {
        String operation = string(authority.get("op"));
        return switch (operation) {
            case "document-select" -> requireExecution(execution).select(
                string(require(authority, "document")),
                evaluate(require(authority, "selections"), scope, execution),
                Boolean.TRUE.equals(authority.get("stripBom")));
            case "call" -> requireExecution(execution).call(
                string(require(authority, "target")),
                evaluate(require(authority, "value"), scope, execution));
            case "refuse" -> throw new SemanticTransformationRefusalException(string(require(authority, "code")), true);
            case "type" -> valueType(evaluate(require(authority, "value"), scope, execution));
            case "lookup" -> lookup(
                evaluate(require(authority, "value"), scope, execution),
                evaluate(require(authority, "path"), scope, execution));
            case "bind-path" -> bindPath(authority, scope, execution);
            case "object-entries" -> objectEntries(evaluate(require(authority, "value"), scope, execution));
            case "object-from-entries" -> objectFromEntries(evaluate(require(authority, "value"), scope, execution));
            case "structural-equals" -> canonicalJson(evaluate(require(authority, "left"), scope, execution))
                .equals(canonicalJson(evaluate(require(authority, "right"), scope, execution)));
            case "json-canonical" -> canonicalJson(evaluate(require(authority, "value"), scope, execution));
            case "matches" -> matches(
                evaluate(require(authority, "value"), scope, execution),
                string(require(authority, "pattern")));
            case "literal" -> deepClone(authority.get("value"));
            case "path" -> deepClone(atPath(
                scope.get(stringOr(authority.get("from"), "input")),
                stringOr(authority.get("path"), "")));
            case "object" -> evaluateObject(object(require(authority, "fields")), scope, execution);
            case "array" -> evaluateArray(array(require(authority, "items")), scope, execution);
            case "merge" -> evaluateMerge(array(require(authority, "values")), scope, execution);
            case "map", "flat-map", "filter", "find", "some", "every" -> evaluateSequence(authority, scope, operation, execution);
            case "includes" -> includes(
                evaluate(authority.get("in"), scope, execution), evaluate(authority.get("value"), scope, execution));
            case "intersects" -> intersects(
                evaluate(authority.get("left"), scope, execution), evaluate(authority.get("right"), scope, execution));
            case "equals" -> equalsOperands(
                evaluate(authority.get("left"), scope, execution), evaluate(authority.get("right"), scope, execution));
            case "length" -> length(evaluate(authority.get("value"), scope, execution));
            case "greater-than" -> greaterThan(
                evaluate(authority.get("left"), scope, execution), evaluate(authority.get("right"), scope, execution));
            case "add", "subtract", "multiply", "divide", "modulo" -> integerArithmetic(
                evaluate(authority.get("left"), scope, execution),
                evaluate(authority.get("right"), scope, execution), operation);
            case "if" -> truthy(evaluate(authority.get("when"), scope, execution))
                ? evaluate(authority.get("then"), scope, execution) : evaluate(authority.get("else"), scope, execution);
            case "unique" -> unique(evaluate(authority.get("value"), scope, execution));
            case "object-values" -> objectValues(evaluate(authority.get("value"), scope, execution));
            case "join" -> join(
                evaluate(authority.get("value"), scope, execution), stringOr(authority.get("separator"), ""), execution);
            case "format" -> evaluateFormat(authority, scope, execution);
            case "trim" -> coerceText(evaluate(authority.get("value"), scope, execution)).strip();
            case "lower-case" -> coerceText(evaluate(authority.get("value"), scope, execution)).toLowerCase(Locale.ROOT);
            case "escape-html" -> escapeHtml(coerceText(evaluate(authority.get("value"), scope, execution)));
            case "sha256" -> sha256(coerceText(evaluate(authority.get("value"), scope, execution)));
            case "base64-decode-utf8" -> new String(
                Base64.getDecoder().decode(coerceText(evaluate(authority.get("value"), scope, execution))),
                StandardCharsets.UTF_8);
            case "json-stringify" -> jsonStringify(evaluate(authority.get("value"), scope, execution));
            case "canonicalize" -> canonicalize(evaluate(authority.get("value"), scope, execution));
            case "directed-graph-closure" -> directedGraphClosure(evaluate(authority.get("value"), scope, execution));
            case "parse-json" -> parseJson(evaluate(authority.get("value"), scope, execution));
            case "try-parse-json" -> tryParseJson(
                Boolean.TRUE.equals(authority.get("stripBom"))
                    ? stripBom(evaluate(require(authority, "value"), scope, execution))
                    : evaluate(require(authority, "value"), scope, execution),
                execution);
            case "let" -> evaluateLet(authority, scope, execution);
            default -> throw refuse("MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '" + operation + "'");
        };
    }

    private Map<String, Object> evaluateObject(Map<String, Object> fields, Map<String, Object> scope, ExecutionContext execution) {
        Map<String, Object> result = new LinkedHashMap<>();
        fields.forEach((name, value) -> result.put(name, evaluate(value, scope, execution)));
        return result;
    }

    private List<Object> evaluateArray(List<Object> items, Map<String, Object> scope, ExecutionContext execution) {
        List<Object> result = new ArrayList<>(items.size());
        for (Object item : items) result.add(evaluate(item, scope, execution));
        return result;
    }

    private Map<String, Object> evaluateMerge(List<Object> values, Map<String, Object> scope, ExecutionContext execution) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Object value : values) {
            Object evaluated = evaluate(value, scope, execution);
            if (evaluated == null) continue;
            if (!(evaluated instanceof Map<?, ?> source)) throw refuse("OPERAND_NOT_OBJECT");
            for (Map.Entry<?, ?> entry : source.entrySet()) {
                result.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
        return result;
    }

    private Object evaluateSequence(Map<String, Object> authority, Map<String, Object> scope, String operation, ExecutionContext execution) {
        List<Object> source = array(evaluate(require(authority, "from"), scope, execution));
        String variable = string(require(authority, "as"));
        List<Object> result = new ArrayList<>();
        for (int index = 0; index < source.size(); index++) {
            Map<String, Object> next = new LinkedHashMap<>(scope);
            next.put(variable, source.get(index));
            next.put(variable + "Index", index);
            if (operation.equals("map")) {
                result.add(evaluate(require(authority, "value"), next, execution));
                continue;
            }
            if (operation.equals("flat-map")) {
                Object mapped = evaluate(require(authority, "value"), next, execution);
                if (mapped instanceof List<?> items) result.addAll(items);
                else result.add(mapped);
                continue;
            }
            boolean matches = truthy(evaluate(require(authority, "where"), next, execution));
            if (operation.equals("filter") && matches) result.add(source.get(index));
            if (operation.equals("find") && matches) return source.get(index);
            if (operation.equals("some") && matches) return true;
            if (operation.equals("every") && !matches) return false;
        }
        return switch (operation) {
            case "some" -> false;
            case "every" -> true;
            case "find" -> null;
            default -> result;
        };
    }

    private Object evaluateLet(Map<String, Object> authority, Map<String, Object> scope, ExecutionContext execution) {
        Map<String, Object> next = new LinkedHashMap<>(scope);
        object(require(authority, "bindings")).forEach((name, value) -> next.put(name, evaluate(value, next, execution)));
        return evaluate(require(authority, "value"), next, execution);
    }

    private String evaluateFormat(Map<String, Object> authority, Map<String, Object> scope, ExecutionContext execution) {
        String result = stringOr(authority.get("template"), "");
        for (Map.Entry<String, Object> entry : object(require(authority, "values")).entrySet()) {
            Object evaluated = evaluate(entry.getValue(), scope, execution);
            String rendered;
            if (evaluated == null) rendered = "null";
            else if (evaluated instanceof Boolean booleanValue) rendered = booleanValue ? "true" : "false";
            else if (evaluated instanceof Number) rendered = numberText(evaluated);
            else if (evaluated instanceof String text) rendered = text;
            else throw refuse("OPERAND_NOT_PRIMITIVE");
            String token = "{" + entry.getKey() + "}";
            if (execution != null) {
                execution.text(result.length() + (long) occurrences(result, token) * (rendered.length() - token.length()));
            }
            result = result.replace(token, rendered);
        }
        return result;
    }

    private static boolean equalsOperands(Object left, Object right) {
        if (!isPrimitive(left) || !isPrimitive(right)) throw refuse("OPERAND_NOT_PRIMITIVE");
        return strictEqual(left, right);
    }

    private static boolean includes(Object container, Object target) {
        if (container instanceof String text) return text.contains(target instanceof String value ? value : "");
        if (container instanceof List<?> members) {
            for (Object member : members) if (strictEqual(member, target)) return true;
            return false;
        }
        throw refuse("OPERAND_NOT_ADMITTED");
    }

    private static boolean intersects(Object left, Object right) {
        List<Object> leftMembers = array(left);
        List<Object> rightMembers = array(right);
        for (Object leftMember : leftMembers) {
            for (Object rightMember : rightMembers) {
                if (strictEqual(leftMember, rightMember)) return true;
            }
        }
        return false;
    }

    private static boolean greaterThan(Object left, Object right) {
        if (left instanceof Number leftNumber && right instanceof Number rightNumber) {
            return leftNumber.doubleValue() > rightNumber.doubleValue();
        }
        if (left instanceof String leftText && right instanceof String rightText) {
            return leftText.compareTo(rightText) > 0;
        }
        throw refuse("OPERAND_NOT_ORDERED");
    }

    private static final BigInteger SAFE_INTEGER_MIN = BigInteger.valueOf(-9007199254740991L);
    private static final BigInteger SAFE_INTEGER_MAX = BigInteger.valueOf(9007199254740991L);

    private static long integerArithmetic(Object left, Object right, String operation) {
        BigInteger a = integerOperand(left);
        BigInteger b = integerOperand(right);
        BigInteger result;
        switch (operation) {
            case "add" -> result = a.add(b);
            case "subtract" -> result = a.subtract(b);
            case "multiply" -> result = a.multiply(b);
            case "divide" -> {
                if (b.signum() == 0) throw refuse("DIVISION_BY_ZERO");
                result = a.divide(b);
            }
            case "modulo" -> {
                if (b.signum() == 0) throw refuse("MODULO_BY_ZERO");
                result = a.remainder(b);
            }
            default -> throw refuse("MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '" + operation + "'");
        }
        if (result.compareTo(SAFE_INTEGER_MIN) < 0 || result.compareTo(SAFE_INTEGER_MAX) > 0) {
            throw refuse("INTEGER_OVERFLOW");
        }
        return result.longValue();
    }

    private static BigInteger integerOperand(Object value) {
        if (!(value instanceof Number number)) throw refuse("OPERAND_NOT_INTEGER");
        double encoded = number.doubleValue();
        if (!Double.isFinite(encoded) || encoded != Math.rint(encoded)) throw refuse("OPERAND_NOT_INTEGER");
        if (Math.abs(encoded) > 9007199254740991.0) throw refuse("OPERAND_NOT_SAFE_INTEGER");
        return BigInteger.valueOf((long) encoded);
    }

    private static int length(Object value) {
        if (value instanceof String text) return text.length();
        if (value instanceof List<?> list) return list.size();
        throw refuse("OPERAND_NOT_MEASURABLE");
    }

    private List<Object> unique(Object value) {
        List<Object> members = array(value);
        List<Object> result = new ArrayList<>();
        for (Object member : members) {
            if (!isPrimitive(member)) throw refuse("OPERAND_NOT_PRIMITIVE");
            boolean seen = false;
            for (Object prior : result) {
                if (strictEqual(prior, member)) {
                    seen = true;
                    break;
                }
            }
            if (!seen) result.add(member);
        }
        return result;
    }

    private static List<Object> objectValues(Object value) {
        Map<String, Object> source = object(value);
        List<String> keys = new ArrayList<>(source.keySet());
        Collections.sort(keys);
        List<Object> result = new ArrayList<>(keys.size());
        for (String key : keys) result.add(source.get(key));
        return result;
    }

    private static String join(Object value, String separator, ExecutionContext execution) {
        List<Object> members = array(value);
        List<String> rendered = new ArrayList<>(members.size());
        for (Object member : members) {
            if (member == null) rendered.add("");
            else if (member instanceof Boolean booleanValue) rendered.add(booleanValue ? "true" : "false");
            else if (member instanceof Number) rendered.add(numberText(member));
            else if (member instanceof String text) rendered.add(text);
            else throw refuse("OPERAND_NOT_PRIMITIVE");
        }
        if (execution != null) {
            long total = 0;
            for (String text : rendered) total += text.length();
            total += (long) Math.max(0, rendered.size() - 1) * separator.length();
            execution.text(total);
        }
        return String.join(separator, rendered);
    }

    private static Object parseJson(Object value) {
        if (!(value instanceof String text)) throw refuse("OPERAND_NOT_PRIMITIVE");
        try {
            return JsonDocuments.parse(text);
        } catch (RuntimeException error) {
            throw refuse("VALUE_NOT_PARSABLE");
        }
    }

    private static Object stripBom(Object value) {
        if (value instanceof String text && text.startsWith("\uFEFF")) return text.substring(1);
        return value;
    }

    private static Object tryParseJson(Object value, ExecutionContext execution) {
        if (value == null) return notParsed();
        if (!(value instanceof String text)) return notParsed();
        Object parsed;
        try {
            parsed = JsonDocuments.parse(text);
        } catch (RuntimeException error) {
            return notParsed();
        }
        if (execution != null) {
            try {
                execution.inspect(parsed);
            } catch (SemanticTransformationRefusalException error) {
                if ("SEJ_VALUE_REJECTED".equals(error.getCode())) return notParsed();
                throw error;
            }
        }
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", "PARSED");
        result.put("value", parsed);
        return result;
    }

    private static Map<String, Object> notParsed() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", "NOT_PARSED");
        result.put("value", null);
        return result;
    }

    private static String valueType(Object value) {
        if (value == null) return "null";
        if (value instanceof String) return "string";
        if (value instanceof Boolean) return "boolean";
        if (value instanceof Number) return "number";
        if (value instanceof List<?>) return "array";
        return "object";
    }

    private static Object lookup(Object value, Object path) {
        if (!(path instanceof String text)) throw refuse("OPERAND_NOT_TEXT");
        Object current = value;
        if (!text.isEmpty()) {
            for (String part : text.split("\\.", -1)) {
                if (!(current instanceof Map<?, ?> map) || !map.containsKey(part)) return null;
                current = map.get(part);
            }
        }
        return deepClone(current);
    }

    private static List<Object> objectEntries(Object value) {
        if (!(value instanceof Map<?, ?> map)) throw refuse("OPERAND_NOT_OBJECT");
        List<String> keys = new ArrayList<>(map.size());
        for (Object key : map.keySet()) keys.add(String.valueOf(key));
        Collections.sort(keys);
        List<Object> result = new ArrayList<>(keys.size());
        for (String key : keys) {
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("key", key);
            entry.put("value", deepClone(map.get(key)));
            result.add(entry);
        }
        return result;
    }

    private static Map<String, Object> objectFromEntries(Object value) {
        if (!(value instanceof List<?> entries)) throw refuse("OPERAND_NOT_ARRAY");
        Map<String, Object> result = new LinkedHashMap<>();
        for (Object item : entries) {
            if (!(item instanceof Map<?, ?> entry) || !(entry.get("key") instanceof String key) || !entry.containsKey("value")) {
                throw refuse("OPERAND_NOT_ENTRY");
            }
            if (result.containsKey(key)) throw refuse("DUPLICATE_OBJECT_KEY");
            result.put(key, deepClone(entry.get("value")));
        }
        return result;
    }

    private static boolean matches(Object value, String pattern) {
        if (!(value instanceof String text)) throw refuse("OPERAND_NOT_TEXT");
        try {
            return Pattern.compile(pattern).matcher(text).matches();
        } catch (PatternSyntaxException error) {
            throw refuse("SEJ_EXPRESSION_REJECTED");
        }
    }

    // Portable structural equality and canonical text use the same JSON value
    // laws: object keys sort by UTF-16 code unit and numbers render by the
    // declared ECMAScript-compatible form.
    public static String canonicalJson(Object value) {
        StringBuilder output = new StringBuilder();
        writeCanonical(value, output);
        return output.toString();
    }

    private static void writeCanonical(Object value, StringBuilder output) {
        if (value == null) {
            output.append("null");
        } else if (value instanceof String text) {
            writeJsonString(text, output);
        } else if (value instanceof Boolean booleanValue) {
            output.append(booleanValue ? "true" : "false");
        } else if (value instanceof Number number) {
            output.append(canonicalNumberText(number));
        } else if (value instanceof List<?> list) {
            output.append('[');
            for (int index = 0; index < list.size(); index++) {
                if (index > 0) output.append(',');
                writeCanonical(list.get(index), output);
            }
            output.append(']');
        } else if (value instanceof Map<?, ?> map) {
            List<String> keys = new ArrayList<>(map.size());
            for (Object key : map.keySet()) keys.add(String.valueOf(key));
            Collections.sort(keys);
            output.append('{');
            for (int index = 0; index < keys.size(); index++) {
                if (index > 0) output.append(',');
                writeJsonString(keys.get(index), output);
                output.append(':');
                writeCanonical(map.get(keys.get(index)), output);
            }
            output.append('}');
        } else {
            throw refuse("SEJ_VALUE_REJECTED");
        }
    }

    static String canonicalNumberText(Number value) {
        double number = value.doubleValue();
        if (!Double.isFinite(number)) throw refuse("SEJ_VALUE_REJECTED");
        if (number == 0) return "0";
        return (number < 0 ? "-" : "") + esNumberText(Math.abs(number));
    }

    // The shortest round-tripping decimal with the declared exponent window:
    // decimal for magnitudes -6 through 20, otherwise a lowercase exponent.
    private static String esNumberText(double number) {
        String text = Double.toString(number);
        int exponent = 0;
        int marker = text.indexOf('E');
        if (marker >= 0) {
            exponent = Integer.parseInt(text.substring(marker + 1));
            text = text.substring(0, marker);
        }
        int point = text.indexOf('.');
        String digits;
        int position;
        if (point >= 0) {
            digits = text.substring(0, point) + text.substring(point + 1);
            position = point;
        } else {
            digits = text;
            position = text.length();
        }
        int first = 0;
        while (first < digits.length() - 1 && digits.charAt(first) == '0') first++;
        position -= first;
        digits = digits.substring(first);
        int end = digits.length();
        while (end > 1 && digits.charAt(end - 1) == '0') end--;
        digits = digits.substring(0, end);
        position += exponent;
        int magnitude = position - 1;
        if (magnitude >= -6 && magnitude < 21) {
            if (position <= 0) return "0." + "0".repeat(-position) + digits;
            if (position >= digits.length()) return digits + "0".repeat(position - digits.length());
            return digits.substring(0, position) + "." + digits.substring(position);
        }
        return digits.charAt(0) + (digits.length() > 1 ? "." + digits.substring(1) : "")
            + "e" + (magnitude >= 0 ? "+" : "") + magnitude;
    }

    private static Object canonicalize(Object value) {
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object member : list) result.add(canonicalize(member));
            return result;
        }
        if (value instanceof Map<?, ?> source) {
            List<String> keys = new ArrayList<>();
            for (Object key : source.keySet()) keys.add(String.valueOf(key));
            Collections.sort(keys);
            Map<String, Object> result = new LinkedHashMap<>();
            for (String key : keys) result.put(key, canonicalize(source.get(key)));
            return result;
        }
        return value;
    }

    private static String jsonStringify(Object value) {
        StringBuilder output = new StringBuilder();
        writeJson(value, output);
        return output.toString();
    }

    private static void writeJson(Object value, StringBuilder output) {
        if (value == null) {
            output.append("null");
        } else if (value instanceof String text) {
            writeJsonString(text, output);
        } else if (value instanceof Boolean booleanValue) {
            output.append(booleanValue ? "true" : "false");
        } else if (value instanceof Number) {
            output.append(numberText(value));
        } else if (value instanceof List<?> list) {
            output.append('[');
            for (int index = 0; index < list.size(); index++) {
                if (index > 0) output.append(',');
                writeJson(list.get(index), output);
            }
            output.append(']');
        } else if (value instanceof Map<?, ?> map) {
            output.append('{');
            boolean first = true;
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                if (!first) output.append(',');
                first = false;
                writeJsonString(String.valueOf(entry.getKey()), output);
                output.append(':');
                writeJson(entry.getValue(), output);
            }
            output.append('}');
        } else {
            throw refuse("OPERAND_NOT_PRIMITIVE");
        }
    }

    private static void writeJsonString(String value, StringBuilder output) {
        output.append('"');
        for (int index = 0; index < value.length(); index++) {
            char character = value.charAt(index);
            switch (character) {
                case '"' -> output.append("\\\"");
                case '\\' -> output.append("\\\\");
                case '\b' -> output.append("\\b");
                case '\f' -> output.append("\\f");
                case '\n' -> output.append("\\n");
                case '\r' -> output.append("\\r");
                case '\t' -> output.append("\\t");
                default -> {
                    if (character < 0x20) output.append(String.format("\\u%04x", (int) character));
                    else output.append(character);
                }
            }
        }
        output.append('"');
    }

    private static String escapeHtml(String value) {
        return value.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace("\"", "&quot;").replace("'", "&#39;");
    }

    private static String sha256(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    private static Object atPath(Object source, String path) {
        if (path.isEmpty()) return source;
        Object current = source;
        for (String segment : path.split("\\.", -1)) {
            if (segment.isEmpty()) continue;
            if (current instanceof Map<?, ?> map) current = map.get(segment);
            else if (current instanceof List<?> list) {
                Integer index = digitIndex(segment);
                current = index != null && index >= 0 && index < list.size() ? list.get(index) : null;
            } else if (current instanceof String text) {
                Integer index = digitIndex(segment);
                current = index != null && index >= 0 && index < text.length()
                    ? String.valueOf(text.charAt(index)) : null;
            } else {
                current = null;
            }
            if (current == null) return null;
        }
        return current;
    }

    private static Integer digitIndex(String segment) {
        for (int index = 0; index < segment.length(); index++) {
            if (!Character.isDigit(segment.charAt(index))) return null;
        }
        try {
            return Integer.parseInt(segment);
        } catch (NumberFormatException error) {
            return null;
        }
    }

    private static boolean strictEqual(Object left, Object right) {
        if (left instanceof Boolean || right instanceof Boolean) {
            return left instanceof Boolean leftBoolean && right instanceof Boolean rightBoolean
                && leftBoolean.equals(rightBoolean);
        }
        if (left instanceof Number leftNumber && right instanceof Number rightNumber) {
            return leftNumber.doubleValue() == rightNumber.doubleValue();
        }
        if (left == null || right == null) return left == right;
        if (left instanceof String leftText && right instanceof String rightText) return leftText.equals(rightText);
        if (left instanceof List<?> leftList && right instanceof List<?> rightList) {
            if (leftList.size() != rightList.size()) return false;
            for (int index = 0; index < leftList.size(); index++) {
                if (!strictEqual(leftList.get(index), rightList.get(index))) return false;
            }
            return true;
        }
        if (left instanceof Map<?, ?> leftMap && right instanceof Map<?, ?> rightMap) {
            if (!leftMap.keySet().equals(rightMap.keySet())) return false;
            for (Object key : leftMap.keySet()) {
                if (!strictEqual(leftMap.get(key), rightMap.get(key))) return false;
            }
            return true;
        }
        return false;
    }

    private static boolean isPrimitive(Object value) {
        return value == null || value instanceof String || value instanceof Boolean || value instanceof Number;
    }

    private static boolean truthy(Object value) {
        if (value == null) return false;
        if (value instanceof Boolean booleanValue) return booleanValue;
        if (value instanceof Number number) {
            double encoded = number.doubleValue();
            return encoded != 0 && !Double.isNaN(encoded);
        }
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Collection<?> collection) return !collection.isEmpty();
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        return true;
    }

    // Text conversion numbers render by the declared table: a shortest
    // round-tripping decimal, integral values below 1e15 without a fraction.
    private static String numberText(Object value) {
        double number = ((Number) value).doubleValue();
        if (Double.isNaN(number)) return "NaN";
        if (number == 0) return "0";
        if (number == Math.rint(number) && Math.abs(number) < 1e15) return Long.toString((long) number);
        return (number < 0 ? "-" : "") + roundTripText(Math.abs(number));
    }

    private static String roundTripText(double number) {
        String text = Double.toString(number);
        int exponent = 0;
        int marker = text.indexOf('E');
        if (marker >= 0) {
            exponent = Integer.parseInt(text.substring(marker + 1));
            text = text.substring(0, marker);
        }
        int point = text.indexOf('.');
        String digits;
        int position;
        if (point >= 0) {
            digits = text.substring(0, point) + text.substring(point + 1);
            position = point;
        } else {
            digits = text;
            position = text.length();
        }
        int first = 0;
        while (first < digits.length() - 1 && digits.charAt(first) == '0') first++;
        position -= first;
        digits = digits.substring(first);
        int end = digits.length();
        while (end > 1 && digits.charAt(end - 1) == '0') end--;
        digits = digits.substring(0, end);
        position += exponent;
        int magnitude = position - 1;
        if (magnitude >= -4 && magnitude < 15) {
            if (position <= 0) return "0." + "0".repeat(-position) + digits;
            if (position >= digits.length()) return digits + "0".repeat(position - digits.length());
            return digits.substring(0, position) + "." + digits.substring(position);
        }
        String exponentText = Integer.toString(Math.abs(magnitude));
        if (exponentText.length() < 2) exponentText = "0" + exponentText;
        return digits.charAt(0) + (digits.length() > 1 ? "." + digits.substring(1) : "")
            + "E" + (magnitude >= 0 ? "+" : "-") + exponentText;
    }

    private static int occurrences(String text, String token) {
        int count = 0;
        int index = text.indexOf(token);
        while (index >= 0) {
            count++;
            index = text.indexOf(token, index + token.length());
        }
        return count;
    }

    private static String coerceText(Object value) {
        if (value == null) return "null";
        if (value instanceof Boolean booleanValue) return booleanValue ? "true" : "false";
        if (value instanceof Number) return numberText(value);
        if (value instanceof String text) return text;
        if (value instanceof List<?> list) {
            StringBuilder output = new StringBuilder();
            for (int index = 0; index < list.size(); index++) {
                if (index > 0) output.append(',');
                output.append(coerceText(list.get(index)));
            }
            return output.toString();
        }
        if (value instanceof Map<?, ?>) return "[object Object]";
        throw refuse("OPERAND_NOT_PRIMITIVE");
    }

    private static Map<String, Object> directedGraphClosure(Object value) {
        boolean graphInputValid = value instanceof Map<?, ?>;
        Map<String, Object> graph = graphInputValid ? object(value) : new LinkedHashMap<>();
        List<Object> declaredNodeIds = listOrEmpty(graph.get("nodeIds"));
        List<Object> declaredEdges = listOrEmpty(graph.get("edges"));
        List<Object> declaredRootNodeIds = listOrEmpty(graph.get("rootNodeIds"));
        List<Object> declaredTerminalNodeIds = listOrEmpty(graph.get("terminalNodeIds"));
        List<Map<String, Object>> findings = new ArrayList<>();
        java.util.Set<String> findingKeys = new java.util.LinkedHashSet<>();

        if (!graphInputValid) addFinding(findings, findingKeys, "GRAPH_INPUT_INVALID", "input");
        if (!(graph.get("nodeIds") instanceof List<?>)) addFinding(findings, findingKeys, "GRAPH_NODE_IDS_REQUIRED", "nodeIds");
        if (!(graph.get("edges") instanceof List<?>)) addFinding(findings, findingKeys, "GRAPH_EDGES_REQUIRED", "edges");
        if (!(graph.get("rootNodeIds") instanceof List<?>)) addFinding(findings, findingKeys, "GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds");
        if (!(graph.get("terminalNodeIds") instanceof List<?>)) addFinding(findings, findingKeys, "GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds");

        Map<String, Integer> nodeCounts = new LinkedHashMap<>();
        for (Object declared : declaredNodeIds) {
            if (!(declared instanceof String nodeId) || nodeId.isEmpty()) {
                addFinding(findings, findingKeys, "GRAPH_NODE_ID_INVALID", display(declared));
                continue;
            }
            nodeCounts.merge(nodeId, 1, Integer::sum);
        }
        for (Map.Entry<String, Integer> entry : nodeCounts.entrySet()) {
            if (entry.getValue() > 1) addFinding(findings, findingKeys, "GRAPH_NODE_ID_DUPLICATE", entry.getKey());
        }
        List<String> nodeIds = new ArrayList<>(nodeCounts.keySet());
        Collections.sort(nodeIds);
        java.util.Set<String> nodeSet = new java.util.LinkedHashSet<>(nodeIds);

        Map<String, Integer> edgeCounts = new LinkedHashMap<>();
        List<Map<String, Object>> edges = new ArrayList<>();
        for (Object declared : declaredEdges) {
            Map<String, Object> edge = declared instanceof Map<?, ?> ? object(declared) : null;
            String edgeId = edge != null && edge.get("edgeId") instanceof String text ? text : null;
            String from = edge != null && edge.get("from") instanceof String text ? text : null;
            String to = edge != null && edge.get("to") instanceof String text ? text : null;
            if (edgeId == null || edgeId.isEmpty() || from == null || from.isEmpty() || to == null || to.isEmpty()) {
                addFinding(findings, findingKeys, "GRAPH_EDGE_INVALID", edgeId != null ? edgeId : "");
                continue;
            }
            edgeCounts.merge(edgeId, 1, Integer::sum);
            Map<String, Object> normalizedEdge = new LinkedHashMap<>();
            normalizedEdge.put("edgeId", edgeId);
            normalizedEdge.put("from", from);
            normalizedEdge.put("to", to);
            edges.add(normalizedEdge);
        }
        for (Map.Entry<String, Integer> entry : edgeCounts.entrySet()) {
            if (entry.getValue() > 1) addFinding(findings, findingKeys, "GRAPH_EDGE_ID_DUPLICATE", entry.getKey());
        }
        edges.sort(Comparator
            .comparing((Map<String, Object> edge) -> (String) edge.get("edgeId"))
            .thenComparing(edge -> (String) edge.get("from"))
            .thenComparing(edge -> (String) edge.get("to")));
        for (Map<String, Object> edge : edges) {
            if (!nodeSet.contains(edge.get("from"))) addFinding(findings, findingKeys, "GRAPH_EDGE_SOURCE_UNRESOLVED", (String) edge.get("edgeId"));
            if (!nodeSet.contains(edge.get("to"))) addFinding(findings, findingKeys, "GRAPH_EDGE_TARGET_UNRESOLVED", (String) edge.get("edgeId"));
        }

        List<String> rootNodeIds = normalizeDeclaredNodes(declaredRootNodeIds, nodeSet, findings, findingKeys,
            "GRAPH_ROOT_NODE_UNRESOLVED", "GRAPH_ROOT_NODE_ID_INVALID");
        List<String> terminalNodeIds = normalizeDeclaredNodes(declaredTerminalNodeIds, nodeSet, findings, findingKeys,
            "GRAPH_TERMINAL_NODE_UNRESOLVED", "GRAPH_TERMINAL_NODE_ID_INVALID");
        java.util.Set<String> terminalNodeSet = new java.util.LinkedHashSet<>(terminalNodeIds);

        findings.sort(Comparator
            .comparing((Map<String, Object> finding) -> (String) finding.get("code"))
            .thenComparing(finding -> (String) finding.get("subjectId")));
        if (!findings.isEmpty()) {
            Map<String, Object> rejected = new LinkedHashMap<>();
            rejected.put("disposition", "REJECTED");
            rejected.put("nodeIds", new ArrayList<>(nodeIds));
            rejected.put("edgeIds", distinctSorted(edges.stream().map(edge -> (String) edge.get("edgeId")).toList()));
            rejected.put("rootNodeIds", rootNodeIds);
            rejected.put("terminalNodeIds", terminalNodeIds);
            rejected.put("reachableNodeIds", new ArrayList<>());
            rejected.put("unreachableNodeIds", new ArrayList<>(nodeIds));
            rejected.put("traversalNodeIds", new ArrayList<>());
            rejected.put("traversalEdgeIds", new ArrayList<>());
            rejected.put("reachablePairs", new ArrayList<>());
            rejected.put("terminalReachability", new ArrayList<>());
            rejected.put("cycleComponents", new ArrayList<>());
            rejected.put("cycleEdgeIds", new ArrayList<>());
            rejected.put("fixedPointPasses", 0);
            rejected.put("findings", findings);
            return rejected;
        }

        Map<String, List<Map<String, Object>>> adjacency = new LinkedHashMap<>();
        for (String nodeId : nodeIds) adjacency.put(nodeId, new ArrayList<>());
        for (Map<String, Object> edge : edges) adjacency.get(edge.get("from")).add(edge);
        for (Map.Entry<String, List<Map<String, Object>>> entry : adjacency.entrySet()) {
            entry.getValue().sort(Comparator
                .comparing((Map<String, Object> edge) -> (String) edge.get("to"))
                .thenComparing(edge -> (String) edge.get("edgeId")));
        }

        Map<String, List<String>> closures = new LinkedHashMap<>();
        Map<String, Integer> passCounts = new LinkedHashMap<>();
        for (String nodeId : nodeIds) {
            List<String> reached = new ArrayList<>();
            reached.add(nodeId);
            java.util.Set<String> reachedSet = new java.util.LinkedHashSet<>(reached);
            List<String> frontier = new ArrayList<>(List.of(nodeId));
            int passes = 0;
            while (!frontier.isEmpty()) {
                java.util.Set<String> nextSet = new java.util.LinkedHashSet<>();
                frontier.sort(Comparator.naturalOrder());
                for (String current : frontier) {
                    for (Map<String, Object> edge : adjacency.get(current)) {
                        String target = (String) edge.get("to");
                        if (reachedSet.add(target)) nextSet.add(target);
                    }
                }
                frontier = new ArrayList<>(nextSet);
                passes++;
            }
            List<String> sortedReached = new ArrayList<>(reachedSet);
            Collections.sort(sortedReached);
            closures.put(nodeId, sortedReached);
            passCounts.put(nodeId, passes);
        }

        List<Map<String, Object>> reachablePairs = new ArrayList<>();
        for (String from : nodeIds) {
            for (String to : closures.get(from)) {
                Map<String, Object> pair = new LinkedHashMap<>();
                pair.put("from", from);
                pair.put("to", to);
                reachablePairs.add(pair);
            }
        }
        java.util.Set<String> reachableNodeSet = new java.util.LinkedHashSet<>();
        for (String rootNodeId : rootNodeIds) reachableNodeSet.addAll(closures.get(rootNodeId));
        List<String> reachableNodeIds = new ArrayList<>(reachableNodeSet);
        Collections.sort(reachableNodeIds);
        List<String> unreachableNodeIds = new ArrayList<>();
        for (String nodeId : nodeIds) if (!reachableNodeSet.contains(nodeId)) unreachableNodeIds.add(nodeId);

        List<String> traversalNodeIds = new ArrayList<>();
        List<String> traversalEdgeIds = new ArrayList<>();
        java.util.Set<String> traversedNodes = new java.util.LinkedHashSet<>();
        java.util.Set<String> traversedEdges = new java.util.LinkedHashSet<>();
        List<String> frontierNodes = new ArrayList<>(rootNodeIds);
        while (!frontierNodes.isEmpty()) {
            String nodeId = frontierNodes.remove(0);
            if (!traversedNodes.add(nodeId)) continue;
            traversalNodeIds.add(nodeId);
            for (Map<String, Object> edge : adjacency.get(nodeId)) {
                String edgeId = (String) edge.get("edgeId");
                if (traversedEdges.add(edgeId)) traversalEdgeIds.add(edgeId);
                String target = (String) edge.get("to");
                if (!traversedNodes.contains(target)) frontierNodes.add(target);
            }
            frontierNodes.sort(Comparator.naturalOrder());
        }

        List<Map<String, Object>> terminalReachability = new ArrayList<>();
        for (String nodeId : nodeIds) {
            List<String> terminal = new ArrayList<>();
            for (String reached : closures.get(nodeId)) if (terminalNodeSet.contains(reached)) terminal.add(reached);
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("nodeId", nodeId);
            entry.put("terminalNodeIds", terminal);
            terminalReachability.add(entry);
        }

        java.util.Set<String> assignedCycleNodes = new java.util.LinkedHashSet<>();
        List<List<String>> cycleComponents = new ArrayList<>();
        for (String nodeId : nodeIds) {
            if (assignedCycleNodes.contains(nodeId)) continue;
            List<String> mutuallyReachable = new ArrayList<>();
            for (String candidate : nodeIds) {
                if (closures.get(nodeId).contains(candidate) && closures.get(candidate).contains(nodeId)) {
                    mutuallyReachable.add(candidate);
                }
            }
            boolean hasSelfLoop = edges.stream().anyMatch(edge ->
                nodeId.equals(edge.get("from")) && nodeId.equals(edge.get("to")));
            if (mutuallyReachable.size() > 1 || hasSelfLoop) {
                assignedCycleNodes.addAll(mutuallyReachable);
                cycleComponents.add(mutuallyReachable);
            }
        }
        cycleComponents.sort(Comparator.comparing(component -> String.join("\u0000", component)));
        Map<String, Integer> cycleComponentByNode = new LinkedHashMap<>();
        for (int index = 0; index < cycleComponents.size(); index++) {
            for (String nodeId : cycleComponents.get(index)) cycleComponentByNode.put(nodeId, index);
        }
        List<String> cycleEdgeIds = new ArrayList<>();
        for (Map<String, Object> edge : edges) {
            String from = (String) edge.get("from");
            String to = (String) edge.get("to");
            if (cycleComponentByNode.containsKey(from)
                && cycleComponentByNode.get(from).equals(cycleComponentByNode.get(to))) {
                cycleEdgeIds.add((String) edge.get("edgeId"));
            }
        }
        Collections.sort(cycleEdgeIds);

        int fixedPointPasses = 0;
        for (int passes : passCounts.values()) fixedPointPasses = Math.max(fixedPointPasses, passes);

        Map<String, Object> closed = new LinkedHashMap<>();
        closed.put("disposition", "CLOSED");
        closed.put("nodeIds", new ArrayList<>(nodeIds));
        closed.put("edgeIds", edges.stream().map(edge -> (String) edge.get("edgeId")).toList());
        closed.put("rootNodeIds", rootNodeIds);
        closed.put("terminalNodeIds", terminalNodeIds);
        closed.put("reachableNodeIds", reachableNodeIds);
        closed.put("unreachableNodeIds", unreachableNodeIds);
        closed.put("traversalNodeIds", traversalNodeIds);
        closed.put("traversalEdgeIds", traversalEdgeIds);
        closed.put("reachablePairs", reachablePairs);
        closed.put("terminalReachability", terminalReachability);
        closed.put("cycleComponents", cycleComponents);
        closed.put("cycleEdgeIds", cycleEdgeIds);
        closed.put("fixedPointPasses", fixedPointPasses);
        closed.put("findings", new ArrayList<>());
        return closed;
    }

    private static List<Object> listOrEmpty(Object value) {
        return value instanceof List<?> list ? array(value) : new ArrayList<>();
    }

    private static List<String> normalizeDeclaredNodes(
        List<Object> values,
        java.util.Set<String> nodeSet,
        List<Map<String, Object>> findings,
        java.util.Set<String> findingKeys,
        String invalidCode,
        String invalidIdentityCode
    ) {
        for (Object declared : values) {
            if (!(declared instanceof String nodeId) || nodeId.isEmpty()) {
                addFinding(findings, findingKeys, invalidIdentityCode, display(declared));
            }
        }
        java.util.Set<String> normalized = new java.util.LinkedHashSet<>();
        for (Object declared : values) {
            if (declared instanceof String nodeId && !nodeId.isEmpty()) normalized.add(nodeId);
        }
        List<String> sorted = new ArrayList<>(normalized);
        Collections.sort(sorted);
        for (String nodeId : sorted) {
            if (!nodeSet.contains(nodeId)) addFinding(findings, findingKeys, invalidCode, nodeId);
        }
        List<String> resolved = new ArrayList<>();
        for (String nodeId : sorted) if (nodeSet.contains(nodeId)) resolved.add(nodeId);
        return resolved;
    }

    private static List<String> distinctSorted(List<String> values) {
        java.util.Set<String> distinct = new java.util.TreeSet<>(values);
        return new ArrayList<>(distinct);
    }

    private static void addFinding(
        List<Map<String, Object>> findings,
        java.util.Set<String> findingKeys,
        String code,
        String subjectId
    ) {
        if (!findingKeys.add(code + "\u0000" + subjectId)) return;
        Map<String, Object> finding = new LinkedHashMap<>();
        finding.put("code", code);
        finding.put("subjectId", subjectId);
        findings.add(finding);
    }

    private static String display(Object value) {
        if (value instanceof String text) return text;
        return value == null ? "" : jsonStringify(value);
    }

    private static Object require(Map<String, Object> authority, String property) {
        if (!authority.containsKey(property)) throw refuse("OPERAND_NOT_ADMITTED");
        return authority.get(property);
    }

    static ExecutionContext requireExecution(ExecutionContext execution) {
        if (execution == null) throw refuse("SEJ_PROGRAM_REQUIRED");
        return execution;
    }

    @SuppressWarnings("unchecked")
    static Object deepClone(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                result.put(String.valueOf(entry.getKey()), deepClone(entry.getValue()));
            }
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(deepClone(item));
            return result;
        }
        return value;
    }

    /**
     * bind-path (conformance/execution-graph/mechanics/bind-path.v1): a clone of
     * the carrier with the value written at the dotted path. Intermediates that
     * are not objects become objects; the source carrier is never mutated.
     */
    private Object bindPath(Map<String, Object> authority, Map<String, Object> scope, ExecutionContext execution) {
        Object carrier = scope.get(stringOr(authority.get("from"), "input"));
        if (!(carrier instanceof Map<?, ?>)) throw refuse("OPERAND_NOT_OBJECT");
        if (!(authority.get("path") instanceof String path)) throw refuse("OPERAND_NOT_TEXT");
        String[] segments = path.split("\\.", -1);
        if (path.isEmpty() || java.util.Arrays.stream(segments).anyMatch(String::isEmpty)) throw refuse("PATH_NOT_DECLARED");
        for (String segment : segments) {
            if (segment.equals("__proto__") || segment.equals("prototype") || segment.equals("constructor")) {
                throw refuse("PROTOTYPE_SEGMENT_REJECTED");
            }
        }
        Object value = evaluate(require(authority, "value"), scope, execution);
        Map<String, Object> result = object(deepClone(carrier));
        Map<String, Object> current = result;
        for (int index = 0; index < segments.length - 1; index++) {
            Object next = current.get(segments[index]);
            if (!(next instanceof Map<?, ?>)) {
                next = new LinkedHashMap<String, Object>();
                current.put(segments[index], next);
            }
            current = object(next);
        }
        current.put(segments[segments.length - 1], value);
        return result;
    }

    private static SemanticTransformationRefusalException refuse(String code) {
        return new SemanticTransformationRefusalException(code);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        if (!(value instanceof Map<?, ?>)) throw refuse("OPERAND_NOT_OBJECT");
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> array(Object value) {
        if (!(value instanceof List<?>)) throw refuse("OPERAND_NOT_ARRAY");
        return (List<Object>) value;
    }

    private static String string(Object value) {
        return (String) value;
    }

    private static String stringOr(Object value, String fallback) {
        return value instanceof String text ? text : fallback;
    }
}
