package scenario.kernel.adapters;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Closed, bounded, pure execution of existing transformation authority. The
 * bundle digests bind the authority and profile bytes; invocation data never
 * selects operations, modules, or documents.
 */
public final class SemanticTransformationProgram {
    private static final Set<String> SUPPORTED = Set.of(
        "literal", "path", "object", "array", "let", "if", "equals", "structural-equals",
        "greater-than", "add", "subtract", "multiply", "divide", "modulo",
        "includes", "lookup", "format", "join", "try-parse-json", "call",
        "refuse", "matches", "type", "length", "unique", "object-entries",
        "object-from-entries", "json-canonical", "map", "filter", "find", "some", "every",
        "document-select");
    private static final Map<String, Integer> CEILINGS = Map.of(
        "steps", 200000,
        "depth", 64,
        "nodes", 20000,
        "stringLength", 262144,
        "documentBytes", 16777216);
    private static final List<String> OPERATION_FIELDS = List.of(
        "required", "optional", "expressions", "maps", "lists", "strings", "booleans");
    private static final BigDecimal SAFE_INTEGER = new BigDecimal("9007199254740991");
    private static final Pattern ADMITTED_PATTERN = Pattern.compile(
        "^\\^\\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\\]\\[(?:[A-Za-z0-9]|A-Z|a-z|0-9)+\\]\\*\\$$");

    private final Map<String, Map<String, Object>> expressions = new LinkedHashMap<>();
    private final Map<String, List<String>> documentInputs = new LinkedHashMap<>();
    final Map<String, Integer> limits = new LinkedHashMap<>();

    public static SemanticTransformationProgram load(byte[] authority, byte[] profile, Map<String, Object> bundle) {
        if (!digest(authority).equals(bundle.get("authorityDigest"))
            || !digest(profile).equals(bundle.get("profileDigest"))) {
            throw refusal("SEJ_AUTHORITY_DIGEST_MISMATCH");
        }
        return new SemanticTransformationProgram(
            JsonDocuments.parse(new String(authority, StandardCharsets.UTF_8)),
            JsonDocuments.parse(new String(profile, StandardCharsets.UTF_8)));
    }

    private static String digest(byte[] bytes) {
        try {
            return "sha256:" + HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(bytes));
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @SuppressWarnings("unchecked")
    public SemanticTransformationProgram(Object authorityNode, Object profileNode) {
        Object clonedAuthority = SemanticTransformationEngine.deepClone(authorityNode);
        Object clonedProfile = SemanticTransformationEngine.deepClone(profileNode);
        Map<String, Object> authority = clonedAuthority instanceof Map<?, ?> ? (Map<String, Object>) clonedAuthority : null;
        Map<String, Object> profile = clonedProfile instanceof Map<?, ?> ? (Map<String, Object>) clonedProfile : null;
        if (profile == null
            || !exact(profile, List.of("profileType", "profileId", "limits", "operations"), List.of())
            || !"semantic-transformation-profile.v1".equals(profile.get("profileType"))
            || !(profile.get("profileId") instanceof String identifier && !identifier.isEmpty())
            || !exact(profile.get("limits"), CEILINGS.keySet(), List.of())
            || !(profile.get("operations") instanceof Map<?, ?> operations)) {
            throw refusal("SEJ_PROFILE_REJECTED");
        }
        for (Map.Entry<String, Integer> ceiling : CEILINGS.entrySet()) {
            Object declared = ((Map<?, ?>) profile.get("limits")).get(ceiling.getKey());
            if (!(declared instanceof Long || declared instanceof Integer || declared instanceof Short)
                || ((Number) declared).longValue() < 1
                || ((Number) declared).longValue() > ceiling.getValue()) {
                throw refusal("SEJ_PROFILE_REJECTED");
            }
            limits.put(ceiling.getKey(), ((Number) declared).intValue());
        }
        for (Map.Entry<?, ?> operation : operations.entrySet()) {
            Object spec = operation.getValue();
            if (!(operation.getKey() instanceof String name) || !SUPPORTED.contains(name)
                || !exact(spec, List.of("required"), OPERATION_FIELDS.subList(1, OPERATION_FIELDS.size()))) {
                throw refusal("SEJ_PROFILE_REJECTED");
            }
            for (Object field : ((Map<?, ?>) spec).values()) {
                if (!(field instanceof List<?> names)) throw refusal("SEJ_PROFILE_REJECTED");
                for (Object item : names) if (!(item instanceof String)) throw refusal("SEJ_PROFILE_REJECTED");
            }
        }
        inspectValue(authority);
        if (!exact(authority, List.of("authorityType", "transformations"), List.of())
            || !"semantic-transformation-authority.v1".equals(authority.get("authorityType"))
            || !(authority.get("transformations") instanceof List<?> definitions)
            || definitions.isEmpty()) {
            throw refusal("SEJ_AUTHORITY_REJECTED");
        }
        Map<String, List<String>> graph = new LinkedHashMap<>();
        for (Object entry : definitions) {
            if (!(entry instanceof Map<?, ?> definition)
                || !exact(definition, List.of("id", "expression"), List.of("documentInputs"))
                || !(definition.get("id") instanceof String id) || id.isEmpty()
                || expressions.containsKey(id)
                || !(definition.get("expression") instanceof Map)) {
                throw refusal("SEJ_AUTHORITY_REJECTED");
            }
            List<String> names = new ArrayList<>();
            if (definition.containsKey("documentInputs")) {
                if (!(definition.get("documentInputs") instanceof List<?> declared)) {
                    throw refusal("SEJ_AUTHORITY_REJECTED");
                }
                for (Object name : declared) {
                    if (!(name instanceof String text) || text.isEmpty() || names.contains(text)) {
                        throw refusal("SEJ_AUTHORITY_REJECTED");
                    }
                    names.add(text);
                }
            }
            documentInputs.put(id, names);
            expressions.put(id, (Map<String, Object>) definition.get("expression"));
            graph.put(id, new ArrayList<>());
        }
        int[] nodes = {0};
        for (Map.Entry<String, Map<String, Object>> definition : expressions.entrySet()) {
            admit(definition.getValue(), operations, graph.get(definition.getKey()), nodes, 0);
        }
        Set<String> visited = new LinkedHashSet<>();
        Set<String> active = new LinkedHashSet<>();
        Map<String, Integer> heights = new LinkedHashMap<>();
        for (String id : graph.keySet()) visit(id, graph, visited, active, heights, 0);
    }

    private void admit(
        Object node,
        Map<?, ?> operations,
        List<String> references,
        int[] nodes,
        int depth
    ) {
        nodes[0]++;
        if (nodes[0] > limits.get("nodes") || depth > limits.get("depth")) throw refusal("SEJ_LIMIT_EXCEEDED");
        if (!(node instanceof Map<?, ?> expression) || !(expression.get("op") instanceof String operation)
            || !(operations.get(operation) instanceof Map<?, ?> spec)
            || !exact(expression, prepend("op", spec.get("required")), asStrings(spec.get("optional")))) {
            throw refusal("SEJ_EXPRESSION_REJECTED");
        }
        for (String key : asStrings(spec.get("strings"))) {
            if (expression.containsKey(key) && !(expression.get(key) instanceof String)) {
                throw refusal("SEJ_EXPRESSION_REJECTED");
            }
        }
        for (String key : asStrings(spec.get("booleans"))) {
            if (expression.containsKey(key) && !(expression.get(key) instanceof Boolean)) {
                throw refusal("SEJ_EXPRESSION_REJECTED");
            }
        }
        for (String key : asStrings(spec.get("expressions"))) {
            admit(expression.get(key), operations, references, nodes, depth + 1);
        }
        for (String key : asStrings(spec.get("maps"))) {
            if (!(expression.get(key) instanceof Map<?, ?> fields)) throw refusal("SEJ_EXPRESSION_REJECTED");
            for (Object child : fields.values()) admit(child, operations, references, nodes, depth + 1);
        }
        for (String key : asStrings(spec.get("lists"))) {
            if (!(expression.get(key) instanceof List<?> children)) throw refusal("SEJ_EXPRESSION_REJECTED");
            for (Object child : children) admit(child, operations, references, nodes, depth + 1);
        }
        if ("call".equals(operation)) {
            if (!(expression.get("target") instanceof String target)) throw refusal("SEJ_EXPRESSION_REJECTED");
            references.add(target);
        }
        if ("document-select".equals(operation)) {
            if (!(expression.get("document") instanceof String document)) throw refusal("SEJ_EXPRESSION_REJECTED");
            boolean declared = false;
            for (List<String> names : documentInputs.values()) declared = declared || names.contains(document);
            if (!declared) throw refusal("SEJ_REFERENCE_REJECTED");
        }
        if ("matches".equals(operation)) {
            if (!(expression.get("pattern") instanceof String pattern)) throw refusal("SEJ_EXPRESSION_REJECTED");
            if (pattern.length() > 128 || !ADMITTED_PATTERN.matcher(pattern).matches()) {
                throw refusal("SEJ_EXPRESSION_REJECTED");
            }
        }
        if ("literal".equals(operation)) inspectValue(expression.get("value"));
    }

    private void visit(
        String id,
        Map<String, List<String>> graph,
        Set<String> visited,
        Set<String> active,
        Map<String, Integer> heights,
        int depth
    ) {
        if (depth > limits.get("depth")) throw refusal("SEJ_LIMIT_EXCEEDED");
        if (!graph.containsKey(id)) throw refusal("SEJ_REFERENCE_REJECTED");
        if (active.contains(id)) throw refusal("SEJ_REFERENCE_CYCLE");
        if (visited.contains(id)) return;
        active.add(id);
        for (String next : graph.get(id)) visit(next, graph, visited, active, heights, depth + 1);
        active.remove(id);
        int height = 0;
        for (String next : graph.get(id)) height = Math.max(height, heights.getOrDefault(next, 0) + 1);
        if (height > limits.get("depth")) throw refusal("SEJ_LIMIT_EXCEEDED");
        heights.put(id, height);
        visited.add(id);
    }

    int inspectValue(Object value) {
        int[] nodes = {0};
        long[] textUnits = {0};
        inspectVisit(value, 0, nodes, textUnits);
        return nodes[0];
    }

    private void inspectVisit(Object value, int depth, int[] nodes, long[] textUnits) {
        nodes[0]++;
        if (nodes[0] > limits.get("nodes") || depth > limits.get("depth")) throw refusal("SEJ_LIMIT_EXCEEDED");
        if (value == null) return;
        if (value instanceof String text) {
            if (!wellFormed(text)) throw refusal("SEJ_VALUE_REJECTED");
            textUnits[0] += text.length();
            if (textUnits[0] > limits.get("stringLength")) throw refusal("SEJ_LIMIT_EXCEEDED");
            return;
        }
        if (value instanceof Map<?, ?> map) {
            for (Map.Entry<?, ?> entry : map.entrySet()) {
                inspectVisit(String.valueOf(entry.getKey()), depth + 1, nodes, textUnits);
                inspectVisit(entry.getValue(), depth + 1, nodes, textUnits);
            }
            return;
        }
        if (value instanceof List<?> list) {
            for (Object item : list) inspectVisit(item, depth + 1, nodes, textUnits);
            return;
        }
        if (value instanceof Boolean) return;
        if (value instanceof Number number) {
            if (unsafeNumber(number)) throw refusal("SEJ_VALUE_REJECTED");
            return;
        }
        throw refusal("SEJ_VALUE_REJECTED");
    }

    private static boolean wellFormed(String text) {
        for (int index = 0; index < text.length(); index++) {
            char character = text.charAt(index);
            if (Character.isHighSurrogate(character)) {
                if (index + 1 >= text.length() || !Character.isLowSurrogate(text.charAt(index + 1))) return false;
                index++;
            } else if (Character.isLowSurrogate(character)) {
                return false;
            }
        }
        return true;
    }

    private static boolean unsafeNumber(Number value) {
        if (value instanceof Long || value instanceof Integer || value instanceof Short || value instanceof Byte) {
            long integer = value.longValue();
            return integer > 9007199254740991L || integer < -9007199254740991L;
        }
        if (value instanceof BigDecimal decimal) {
            if (decimal.scale() <= 0 || decimal.stripTrailingZeros().scale() <= 0) {
                return decimal.abs().compareTo(SAFE_INTEGER) > 0;
            }
            return !Double.isFinite(decimal.doubleValue());
        }
        double number = value.doubleValue();
        return !Double.isFinite(number)
            || (number == Math.rint(number) && Math.abs(number) > 9007199254740991.0);
    }

    public Object execute(String id, Object input) {
        Map<String, String> documents = new LinkedHashMap<>();
        long byteCount = 0;
        for (String name : documentInputs.getOrDefault(id, List.of())) {
            if (!(input instanceof Map<?, ?> source) || !(source.get(name) instanceof String document)) {
                throw refusal("SEJ_DOCUMENT_REJECTED");
            }
            byteCount += document.getBytes(StandardCharsets.UTF_8).length;
            if (byteCount > limits.get("documentBytes")) throw refusal("SEJ_DOCUMENT_LIMIT_EXCEEDED");
            documents.put(name, document);
        }
        if (!documents.isEmpty()) {
            Map<String, Object> values = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : ((Map<?, ?>) input).entrySet()) {
                String key = String.valueOf(entry.getKey());
                values.put(key, documents.containsKey(key) ? null : SemanticTransformationEngine.deepClone(entry.getValue()));
            }
            input = values;
        }
        inspectValue(input);
        return new Execution(this, documents).call(id, SemanticTransformationEngine.deepClone(input));
    }

    private static boolean exact(Object value, Collection<String> required, Collection<String> optional) {
        if (!(value instanceof Map<?, ?> map)) return false;
        for (String key : required) if (!map.containsKey(key)) return false;
        for (Object key : map.keySet()) {
            if (!required.contains(key) && (optional == null || !optional.contains(key))) return false;
        }
        return true;
    }

    private static List<String> asStrings(Object value) {
        List<String> result = new ArrayList<>();
        if (value instanceof List<?> list) {
            for (Object item : list) if (item instanceof String text) result.add(text);
        }
        return result;
    }

    private static List<String> prepend(String first, Object required) {
        List<String> result = new ArrayList<>();
        result.add(first);
        result.addAll(asStrings(required));
        return result;
    }

    private static SemanticTransformationRefusalException refusal(String code) {
        return new SemanticTransformationRefusalException(code);
    }

    /** The bounded execution state a single admitted program run owns. */
    final class Execution implements SemanticTransformationEngine.ExecutionContext {
        private final SemanticTransformationProgram program;
        private final Map<String, String> documents;
        private final Map<String, Object[]> parsed = new LinkedHashMap<>();
        private final SemanticTransformationEngine engine = new SemanticTransformationEngine();
        private int steps;
        private int depth;

        private Execution(SemanticTransformationProgram program, Map<String, String> documents) {
            this.program = program;
            this.documents = documents;
        }

        @Override
        public void enter() {
            if (++steps > program.limits.get("steps") || ++depth > program.limits.get("depth")) {
                throw refusal("SEJ_LIMIT_EXCEEDED");
            }
        }

        @Override
        public void leave() {
            depth--;
        }

        @Override
        public void text(long length) {
            if (length > program.limits.get("stringLength")) throw refusal("SEJ_LIMIT_EXCEEDED");
        }

        @Override
        public void inspect(Object value) {
            steps += program.inspectValue(value);
            if (steps > program.limits.get("steps")) throw refusal("SEJ_LIMIT_EXCEEDED");
        }

        @Override
        public Object call(String target, Object value) {
            Map<String, Object> expression = program.expressions.get(target);
            if (expression == null) throw refusal("SEJ_REFERENCE_REJECTED");
            return engine.transform(expression, value, value, this);
        }

        @Override
        public Object select(String name, Object selections, boolean stripBom) {
            String source = documents.get(name);
            if (source == null) throw refusal("SEJ_DOCUMENT_REJECTED");
            if (!(selections instanceof List<?> list)) throw refusal("SEJ_SELECTION_REJECTED");
            Set<String> keys = new LinkedHashSet<>();
            for (Object item : list) {
                if (!(item instanceof Map<?, ?> selection)
                    || !exact(selection, List.of("key", "path", "mode"), List.of())
                    || !(selection.get("key") instanceof String key)
                    || !(selection.get("path") instanceof String)
                    || !("value".equals(selection.get("mode")) || "type".equals(selection.get("mode")))
                    || !keys.add(key)) {
                    throw refusal("SEJ_SELECTION_REJECTED");
                }
            }
            String cacheKey = name + "\u0000" + stripBom;
            if (!parsed.containsKey(cacheKey)) {
                String text = source;
                if (stripBom && text.startsWith("\uFEFF")) text = text.substring(1);
                int nesting = 0;
                boolean quoted = false;
                boolean escaped = false;
                for (int index = 0; index < text.length(); index++) {
                    char character = text.charAt(index);
                    if (quoted) {
                        if (escaped) escaped = false;
                        else if (character == '\\') escaped = true;
                        else if (character == '"') quoted = false;
                    } else if (character == '"') {
                        quoted = true;
                    } else if (character == '{' || character == '[') {
                        if (++nesting > program.limits.get("depth")) throw refusal("SEJ_DOCUMENT_LIMIT_EXCEEDED");
                    } else if (character == '}' || character == ']') {
                        nesting--;
                    }
                }
                Object document;
                try {
                    document = JsonDocuments.parse(text);
                } catch (RuntimeException error) {
                    document = null;
                }
                parsed.put(cacheKey, new Object[] {document});
            }
            Object document = parsed.get(cacheKey)[0];
            if (document == null) return null;
            Map<String, Object> result = new LinkedHashMap<>();
            for (Object item : list) {
                Map<?, ?> selection = (Map<?, ?>) item;
                Object value = document;
                String path = (String) selection.get("path");
                if (!path.isEmpty()) {
                    for (String segment : path.split("\\.", -1)) value = documentField(value, segment);
                }
                Object selected;
                if ("type".equals(selection.get("mode"))) {
                    selected = documentType(value);
                } else {
                    if (value != null) program.inspectValue(value);
                    selected = value;
                }
                result.put((String) selection.get("key"), selected);
                inspect(result);
            }
            return result;
        }

        private Object documentField(Object value, String name) {
            if (!(value instanceof Map<?, ?> parent) || !parent.containsKey(name)) return null;
            return parent.get(name);
        }

        private String documentType(Object value) {
            if (value == null) return "null";
            if (value instanceof Map<?, ?>) return "object";
            if (value instanceof List<?>) return "array";
            if (value instanceof String) return "string";
            if (value instanceof Boolean) return "boolean";
            return "number";
        }
    }
}
