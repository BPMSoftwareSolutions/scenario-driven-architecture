package scenario.kernel.platform;

import java.math.BigDecimal;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import scenario.kernel.execution.ContractAdmissionException;

/**
 * Projected-consumer contract admission over a compiled plan's
 * {@code contractCatalog}. It resolves schema aliases and {@code $ref}, verifies
 * declared digests, supplies the platform {@code semantic-value.v1} carrier
 * schema when the catalog omits it, and treats an unknown contract as a missing
 * platform capability rather than a silent pass.
 */
public final class SemanticContractCatalogAdmission {
    private static final String SEMANTIC_VALUE_CONTRACT_ID = "semantic-value.v1";
    private static final Set<String> SUPPORTED_SCHEMA_KEYWORDS = Set.of(
        "$schema", "$id", "title", "description", "default", "examples",
        "$comment", "$defs", "$anchor", "$dynamicAnchor", "$vocabulary",
        "format", "contentEncoding", "contentMediaType", "contentSchema",
        "deprecated", "readOnly", "writeOnly",
        "type", "const", "enum", "minLength", "maxLength", "pattern",
        "minimum", "maximum", "minItems", "maxItems", "uniqueItems", "items",
        "contains", "required", "properties", "additionalProperties", "minProperties", "maxProperties",
        "allOf", "anyOf", "oneOf", "not", "if", "then", "else", "$ref"
    );

    private final Map<String, Map<String, Object>> schemas = new LinkedHashMap<>();
    private final Map<String, Map<String, Object>> documents = new LinkedHashMap<>();
    private final Set<String> contractIds = new HashSet<>();

    public SemanticContractCatalogAdmission(Map<String, Object> contractCatalog) {
        if (contractCatalog == null) throw new NullPointerException("contractCatalog");
        Object rawContracts = contractCatalog.get("contracts");
        if (!(rawContracts instanceof Map<?, ?> contracts)) {
            throw new IllegalStateException(
                "MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.");
        }
        for (Map.Entry<?, ?> contract : contracts.entrySet()) {
            String contractId = String.valueOf(contract.getKey());
            if (!(contract.getValue() instanceof Map<?, ?> rawEntry)) {
                throw new IllegalStateException("CONTRACT_AUTHORITY_INVALID: '" + contractId + "'.");
            }
            Map<String, Object> entry = cast(rawEntry);
            if (!(entry.get("schema") instanceof Map<?, ?> rawSchema)) {
                throw new IllegalStateException("CONTRACT_AUTHORITY_INVALID: '" + contractId + "'.");
            }
            Map<String, Object> schema = cast(rawSchema);
            verifyDigest(entry, schema, contractId);
            schemas.put(contractId, schema);
            contractIds.add(contractId);
            registerDocumentAliases(entry, schema);
        }
        if (!contractIds.contains(SEMANTIC_VALUE_CONTRACT_ID)) {
            Map<String, Object> schema = semanticValueSchema();
            schemas.put(SEMANTIC_VALUE_CONTRACT_ID, schema);
            contractIds.add(SEMANTIC_VALUE_CONTRACT_ID);
        }
    }

    public boolean admits(String contractId, Object value) {
        if (contractId == null || !contractIds.contains(contractId)) {
            throw new ContractAdmissionException(
                "MISSING_SDA_PLATFORM_CAPABILITY: schema '" + contractId + "' is unavailable.");
        }
        try {
            return matchesSchema(schemas.get(contractId), value, null, Set.of(), documents);
        } catch (UnsupportedSchemaMechanicsException unsupported) {
            return false;
        }
    }

    /**
     * Whether the value is inside one self-contained schema document. Internal
     * {@code $ref} resolves against the document itself; unsupported schema
     * mechanics raise {@code MISSING_SDA_PLATFORM_CAPABILITY}.
     */
    public static boolean matchesSchema(Map<String, Object> schema, Object value) {
        if (schema == null) throw new NullPointerException("schema");
        return matchesSchema(schema, value, null, Set.of(), null);
    }

    /**
     * Fail-closed admission against one self-contained schema document: a value
     * the schema cannot judge with the supported mechanics is not admitted.
     */
    public static boolean admitsSchema(Object schema, Object value) {
        if (!(schema instanceof Map<?, ?> map)) return false;
        try {
            return matchesSchema(cast(map), value, null, Set.of(), null);
        } catch (UnsupportedSchemaMechanicsException unsupported) {
            return false;
        }
    }

    private void registerDocumentAliases(Map<String, Object> entry, Map<String, Object> schema) {
        for (Object alias : new Object[] {entry.get("schemaRef"), entry.get("schemaId"), schema.get("$id")}) {
            if (!(alias instanceof String text) || text.isEmpty()) continue;
            documents.putIfAbsent(text, schema);
            String fileName = fileName(text);
            if (!fileName.isEmpty()) documents.putIfAbsent(fileName, schema);
        }
    }

    private static String fileName(String alias) {
        int index = alias.lastIndexOf('/');
        return index < 0 ? alias : alias.substring(index + 1);
    }

    private static void verifyDigest(Map<String, Object> entry, Map<String, Object> schema, String contractId) {
        if (!(entry.get("schemaDigest") instanceof String declared) || declared.isEmpty()) return;
        String observed = sha256Hex(jsonStringify(schema));
        String normalized = declared.startsWith("sha256:") ? declared.substring("sha256:".length()) : declared;
        if (!observed.equalsIgnoreCase(normalized)) {
            String subject = entry.get("schemaId") instanceof String schemaId ? schemaId : contractId;
            throw new IllegalStateException("CONTRACT_AUTHORITY_DIGEST_MISMATCH: '" + subject + "'");
        }
    }

    private static Map<String, Object> semanticValueSchema() {
        Map<String, Object> schema = new LinkedHashMap<>();
        schema.put("$schema", "https://json-schema.org/draft/2020-12/schema");
        schema.put("$id", "https://schemas.scenario-driven.dev/kernel/semantic-value.v1.schema.json");
        List<Object> oneOf = new ArrayList<>();
        for (String type : List.of("null", "boolean", "number", "string", "array", "object")) {
            Map<String, Object> member = new LinkedHashMap<>();
            member.put("type", type);
            oneOf.add(member);
        }
        schema.put("oneOf", oneOf);
        return schema;
    }

    // seen holds the references already followed for this value, each with the
    // document that states it, so a schema that refers to itself without moving to
    // a nested value ends. A nested value (a member, an item, a contained item, an
    // additional member) starts with none.
    private static boolean matchesSchema(
        Map<String, Object> schema,
        Object value,
        Map<String, Object> root,
        Set<VisitedReference> seen,
        Map<String, Map<String, Object>> documents
    ) {
        Map<String, Object> resolvedRoot = root == null ? schema : root;
        List<String> unsupported = new ArrayList<>();
        for (Object keyword : schema.keySet()) {
            if (!(keyword instanceof String text) || !SUPPORTED_SCHEMA_KEYWORDS.contains(text)) {
                unsupported.add(String.valueOf(keyword));
            }
        }
        if (!unsupported.isEmpty()) {
            Collections.sort(unsupported);
            throw new UnsupportedSchemaMechanicsException(
                "MISSING_SDA_PLATFORM_CAPABILITY: unsupported schema mechanics " + unsupported);
        }
        if (schema.get("$ref") instanceof String reference
            && !seen.contains(new VisitedReference(resolvedRoot, reference))) {
            ResolvedSchema target = resolveReference(reference, resolvedRoot, documents);
            Set<VisitedReference> nextSeen = new HashSet<>(seen);
            nextSeen.add(new VisitedReference(resolvedRoot, reference));
            if (!matchesSchema(target.schema(), value, target.root(), nextSeen, documents)) return false;
        }
        if (schema.containsKey("const") && !jsonEquals(value, schema.get("const"))) return false;
        if (schema.get("enum") instanceof List<?> enumValues
            && enumValues.stream().noneMatch(candidate -> jsonEquals(value, candidate))) return false;
        if (schema.containsKey("allOf")) {
            Object conjuncts = schema.get("allOf");
            if (!(conjuncts instanceof List<?> list)) return false;
            for (Object conjunct : list) {
                if (!(conjunct instanceof Map<?, ?> map)
                    || !matchesSchema(cast(map), value, resolvedRoot, seen, documents)) return false;
            }
        }
        if (schema.containsKey("anyOf")) {
            Object branches = schema.get("anyOf");
            if (!(branches instanceof List<?> list)) return false;
            boolean matched = false;
            for (Object branch : list) {
                if (branch instanceof Map<?, ?> map
                    && matchesSchema(cast(map), value, resolvedRoot, seen, documents)) {
                    matched = true;
                    break;
                }
            }
            if (!matched) return false;
        }
        if (schema.containsKey("oneOf")) {
            Object branches = schema.get("oneOf");
            if (!(branches instanceof List<?> list)) return false;
            int matched = 0;
            for (Object branch : list) {
                if (branch instanceof Map<?, ?> map
                    && matchesSchema(cast(map), value, resolvedRoot, seen, documents)) matched++;
            }
            if (matched != 1) return false;
        }
        if (schema.get("not") instanceof Map<?, ?> negated
            && matchesSchema(cast(negated), value, resolvedRoot, seen, documents)) return false;
        if (schema.containsKey("if")) {
            Object condition = schema.get("if");
            boolean satisfied = condition instanceof Map<?, ?> map
                && matchesSchema(cast(map), value, resolvedRoot, seen, documents);
            Object branch = satisfied ? schema.get("then") : schema.get("else");
            if (branch instanceof Map<?, ?> map
                && !matchesSchema(cast(map), value, resolvedRoot, seen, documents)) return false;
        }
        if (schema.get("type") != null) {
            Object expectedType = schema.get("type");
            boolean typeMatched = false;
            if (expectedType instanceof List<?> types) {
                for (Object candidate : types) {
                    if (matchesType(String.valueOf(candidate), value)) {
                        typeMatched = true;
                        break;
                    }
                }
            } else {
                typeMatched = matchesType(String.valueOf(expectedType), value);
            }
            if (!typeMatched) return false;
        }
        if (value instanceof String text) {
            if (schema.containsKey("minLength")) {
                Object minimum = schema.get("minLength");
                if (!isIntegralNumber(minimum) || text.length() < ((Number) minimum).intValue()) return false;
            }
            if (schema.containsKey("maxLength")) {
                Object maximum = schema.get("maxLength");
                if (!isIntegralNumber(maximum) || text.length() > ((Number) maximum).intValue()) return false;
            }
            if (schema.containsKey("pattern")) {
                Object pattern = schema.get("pattern");
                if (!(pattern instanceof String patternText)) return false;
                if (!compilePattern(patternText).matcher(text).find()) return false;
            }
        }
        if (isNumeric(value)) {
            BigDecimal numeric = toBigDecimal(value);
            if (schema.containsKey("minimum")) {
                Object minimum = schema.get("minimum");
                if (!isNumeric(minimum) || numeric.compareTo(toBigDecimal(minimum)) < 0) return false;
            }
            if (schema.containsKey("maximum")) {
                Object maximum = schema.get("maximum");
                if (!isNumeric(maximum) || numeric.compareTo(toBigDecimal(maximum)) > 0) return false;
            }
        }
        if (value instanceof List<?> array) {
            if (schema.containsKey("minItems")) {
                Object minimumItems = schema.get("minItems");
                if (!isIntegralNumber(minimumItems) || array.size() < ((Number) minimumItems).intValue()) return false;
            }
            if (schema.containsKey("maxItems")) {
                Object maximumItems = schema.get("maxItems");
                if (!isIntegralNumber(maximumItems) || array.size() > ((Number) maximumItems).intValue()) return false;
            }
            if (Boolean.TRUE.equals(schema.get("uniqueItems"))) {
                for (int index = 0; index < array.size(); index++) {
                    for (int other = index + 1; other < array.size(); other++) {
                        if (jsonEquals(array.get(index), array.get(other))) return false;
                    }
                }
            }
            if (schema.get("items") instanceof Map<?, ?> itemSchema) {
                for (Object item : array) {
                    if (!matchesSchema(cast(itemSchema), item, resolvedRoot, Set.of(), documents)) return false;
                }
            }
            if (schema.get("contains") instanceof Map<?, ?> containsSchema) {
                boolean found = false;
                for (Object item : array) {
                    if (matchesSchema(cast(containsSchema), item, resolvedRoot, Set.of(), documents)) {
                        found = true;
                        break;
                    }
                }
                if (!found) return false;
            }
        }
        if (value instanceof Map<?, ?> object) {
            Object required = schema.getOrDefault("required", List.of());
            if (!(required instanceof List<?> requiredNames)) return false;
            for (Object name : requiredNames) {
                if (!object.containsKey(String.valueOf(name))) return false;
            }
            Object properties = schema.getOrDefault("properties", Map.of());
            if (!(properties instanceof Map<?, ?> propertyMap)) return false;
            if (schema.containsKey("minProperties")) {
                Object minimum = schema.get("minProperties");
                if (!isNumeric(minimum) || BigDecimal.valueOf(object.size()).compareTo(toBigDecimal(minimum)) < 0) {
                    return false;
                }
            }
            if (schema.containsKey("maxProperties")) {
                Object maximum = schema.get("maxProperties");
                if (!isNumeric(maximum) || BigDecimal.valueOf(object.size()).compareTo(toBigDecimal(maximum)) > 0) {
                    return false;
                }
            }
            Object additional = schema.get("additionalProperties");
            if (Boolean.FALSE.equals(additional)) {
                for (Object key : object.keySet()) {
                    if (!propertyMap.containsKey(key)) return false;
                }
            }
            for (Map.Entry<?, ?> property : propertyMap.entrySet()) {
                if (object.containsKey(property.getKey()) && property.getValue() instanceof Map<?, ?> child
                    && !matchesSchema(cast(child), object.get(property.getKey()), resolvedRoot, Set.of(), documents)) {
                    return false;
                }
            }
            // An undeclared member is admitted only against the declared schema
            // for additional members.
            if (additional instanceof Map<?, ?> additionalSchema) {
                for (Map.Entry<?, ?> member : object.entrySet()) {
                    if (!propertyMap.containsKey(member.getKey())
                        && !matchesSchema(cast(additionalSchema), member.getValue(), resolvedRoot, Set.of(), documents)) {
                        return false;
                    }
                }
            }
        }
        return true;
    }

    /**
     * A declared pattern is ECMAScript: outside an escape and a character class,
     * {@code $} is the end of the text, where java's also stands before a final
     * line terminator.
     */
    private static Pattern compilePattern(String declared) {
        StringBuilder translated = new StringBuilder(declared.length() + 2);
        boolean inClass = false;
        for (int index = 0; index < declared.length(); index++) {
            char character = declared.charAt(index);
            if (character == '\\' && index + 1 < declared.length()) {
                translated.append(character).append(declared.charAt(++index));
                continue;
            }
            if (character == '[') inClass = true;
            else if (character == ']') inClass = false;
            if (character == '$' && !inClass) translated.append("\\z");
            else translated.append(character);
        }
        return Pattern.compile(translated.toString());
    }

    private static ResolvedSchema resolveReference(
        String reference,
        Map<String, Object> root,
        Map<String, Map<String, Object>> documents
    ) {
        int hash = reference.indexOf('#');
        String documentReference = hash < 0 ? reference : reference.substring(0, hash);
        String fragment = hash < 0 ? "" : reference.substring(hash + 1);
        Map<String, Object> document;
        if (documentReference.isEmpty()) {
            document = root;
        } else if (documents != null && documents.containsKey(documentReference)) {
            document = documents.get(documentReference);
        } else {
            throw new UnsupportedSchemaMechanicsException(
                "MISSING_SDA_PLATFORM_CAPABILITY: external schema reference '" + reference + "' is unresolved");
        }
        Object target = document;
        for (String rawSegment : fragment.split("/", -1)) {
            if (rawSegment.isEmpty()) continue;
            String segment = rawSegment.replace("~1", "/").replace("~0", "~");
            if (target instanceof List<?> list) {
                int index;
                try {
                    index = Integer.parseInt(segment);
                } catch (NumberFormatException invalid) {
                    target = null;
                    index = -1;
                }
                target = index >= 0 && index < list.size() ? list.get(index) : null;
            } else if (target instanceof Map<?, ?> map) {
                target = map.get(segment);
            } else {
                target = null;
            }
            if (target == null) {
                throw new UnsupportedSchemaMechanicsException(
                    "MISSING_SDA_PLATFORM_CAPABILITY: schema reference '" + reference + "' is unresolved");
            }
        }
        if (!(target instanceof Map<?, ?> targetMap)) {
            throw new UnsupportedSchemaMechanicsException(
                "MISSING_SDA_PLATFORM_CAPABILITY: schema reference '" + reference + "' is unresolved");
        }
        return new ResolvedSchema(cast(targetMap), document);
    }

    private static boolean matchesType(String type, Object value) {
        return switch (type) {
            case "object" -> value instanceof Map<?, ?>;
            case "array" -> value instanceof List<?>;
            case "string" -> value instanceof String;
            case "integer" -> isIntegralNumber(value);
            case "number" -> value instanceof Number;
            case "boolean" -> value instanceof Boolean;
            case "null" -> value == null;
            default -> false;
        };
    }

    private static boolean isIntegralNumber(Object value) {
        return value instanceof Long || value instanceof Integer || value instanceof Short
            || value instanceof Byte || value instanceof BigInteger;
    }

    private static boolean isNumeric(Object value) {
        return value instanceof Number;
    }

    private static BigDecimal toBigDecimal(Object value) {
        if (value instanceof BigDecimal decimal) return decimal;
        if (value instanceof BigInteger integer) return new BigDecimal(integer);
        if (value instanceof Double || value instanceof Float) {
            return BigDecimal.valueOf(((Number) value).doubleValue());
        }
        return BigDecimal.valueOf(((Number) value).longValue());
    }

    private static boolean jsonEquals(Object left, Object right) {
        if (left == null || right == null) return left == right;
        if (left instanceof Number leftNumber && right instanceof Number rightNumber) {
            return toBigDecimal(leftNumber).compareTo(toBigDecimal(rightNumber)) == 0;
        }
        if (left instanceof Map<?, ?> leftMap && right instanceof Map<?, ?> rightMap) {
            if (leftMap.size() != rightMap.size()) return false;
            for (Map.Entry<?, ?> entry : leftMap.entrySet()) {
                if (!rightMap.containsKey(entry.getKey())) return false;
                if (!jsonEquals(entry.getValue(), rightMap.get(entry.getKey()))) return false;
            }
            return true;
        }
        if (left instanceof List<?> leftList && right instanceof List<?> rightList) {
            if (leftList.size() != rightList.size()) return false;
            for (int index = 0; index < leftList.size(); index++) {
                if (!jsonEquals(leftList.get(index), rightList.get(index))) return false;
            }
            return true;
        }
        return left.equals(right);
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
        } else if (value instanceof BigDecimal decimal) {
            output.append(decimal.stripTrailingZeros().toPlainString());
        } else if (value instanceof Number) {
            output.append(value);
        } else if (value instanceof List<?> items) {
            output.append('[');
            for (int index = 0; index < items.size(); index++) {
                if (index > 0) output.append(',');
                writeJson(items.get(index), output);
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
            throw new IllegalStateException("CONTRACT_AUTHORITY_INVALID: unsupported schema value.");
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

    private static String sha256Hex(String value) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder();
            for (byte item : digest) result.append(String.format("%02x", item));
            return result.toString();
        } catch (NoSuchAlgorithmException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }

    /** A reference and the document that states it, which is the same document only by identity. */
    private record VisitedReference(Map<String, Object> document, String reference) {
        @Override
        public boolean equals(Object other) {
            return other instanceof VisitedReference visited
                && document == visited.document && reference.equals(visited.reference);
        }

        @Override
        public int hashCode() {
            return 31 * System.identityHashCode(document) + reference.hashCode();
        }
    }

    private record ResolvedSchema(Map<String, Object> schema, Map<String, Object> root) {}

    private static final class UnsupportedSchemaMechanicsException extends RuntimeException {
        private static final long serialVersionUID = 1L;

        private UnsupportedSchemaMechanicsException(String message) {
            super(message);
        }
    }
}
