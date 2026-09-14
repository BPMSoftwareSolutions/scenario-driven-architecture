package scenario.kernel.adapters;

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

/**
 * Executes the canonical transformation vocabulary from authority data against
 * the declared mechanic conformance vectors. The vectors are the authority; no
 * target's runtime is the specification.
 */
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
            case "path" -> atPath(
                scope.get(stringOr(authority.get("from"), "input")),
                stringOr(authority.get("path"), ""));
            case "object" -> evaluateObject(object(require(authority, "fields")), scope);
            case "array" -> evaluateArray(array(require(authority, "items")), scope);
            case "merge" -> evaluateMerge(array(require(authority, "values")), scope);
            case "map", "flat-map", "filter", "find", "some", "every" -> evaluateSequence(authority, scope, operation);
            case "includes" -> includes(
                evaluate(authority.get("in"), scope), evaluate(authority.get("value"), scope));
            case "intersects" -> intersects(
                evaluate(authority.get("left"), scope), evaluate(authority.get("right"), scope));
            case "equals" -> equalsOperands(
                evaluate(authority.get("left"), scope), evaluate(authority.get("right"), scope));
            case "length" -> length(evaluate(authority.get("value"), scope));
            case "greater-than" -> greaterThan(
                evaluate(authority.get("left"), scope), evaluate(authority.get("right"), scope));
            case "if" -> truthy(evaluate(authority.get("when"), scope))
                ? evaluate(authority.get("then"), scope) : evaluate(authority.get("else"), scope);
            case "unique" -> unique(evaluate(authority.get("value"), scope));
            case "object-values" -> objectValues(evaluate(authority.get("value"), scope));
            case "join" -> join(
                evaluate(authority.get("value"), scope), stringOr(authority.get("separator"), ""));
            case "format" -> evaluateFormat(authority, scope);
            case "trim" -> coerceText(evaluate(authority.get("value"), scope)).strip();
            case "lower-case" -> coerceText(evaluate(authority.get("value"), scope)).toLowerCase(Locale.ROOT);
            case "escape-html" -> escapeHtml(coerceText(evaluate(authority.get("value"), scope)));
            case "sha256" -> sha256(coerceText(evaluate(authority.get("value"), scope)));
            case "base64-decode-utf8" -> new String(
                Base64.getDecoder().decode(coerceText(evaluate(authority.get("value"), scope))),
                StandardCharsets.UTF_8);
            case "json-stringify" -> jsonStringify(evaluate(authority.get("value"), scope));
            case "canonicalize" -> canonicalize(evaluate(authority.get("value"), scope));
            case "directed-graph-closure" -> directedGraphClosure(evaluate(authority.get("value"), scope));
            case "parse-json" -> parseJson(evaluate(authority.get("value"), scope));
            case "try-parse-json" -> tryParseJson(evaluate(authority.get("value"), scope));
            case "let" -> evaluateLet(authority, scope);
            default -> throw refuse("MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '" + operation + "'");
        };
    }

    private Map<String, Object> evaluateObject(Map<String, Object> fields, Map<String, Object> scope) {
        Map<String, Object> result = new LinkedHashMap<>();
        fields.forEach((name, value) -> result.put(name, evaluate(value, scope)));
        return result;
    }

    private List<Object> evaluateArray(List<Object> items, Map<String, Object> scope) {
        List<Object> result = new ArrayList<>(items.size());
        for (Object item : items) result.add(evaluate(item, scope));
        return result;
    }

    private Map<String, Object> evaluateMerge(List<Object> values, Map<String, Object> scope) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (Object value : values) {
            Object evaluated = evaluate(value, scope);
            if (evaluated == null) continue;
            if (!(evaluated instanceof Map<?, ?> source)) throw refuse("OPERAND_NOT_OBJECT");
            for (Map.Entry<?, ?> entry : source.entrySet()) {
                result.put(String.valueOf(entry.getKey()), entry.getValue());
            }
        }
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
            if (operation.equals("map")) {
                result.add(evaluate(require(authority, "value"), next));
                continue;
            }
            if (operation.equals("flat-map")) {
                Object mapped = evaluate(require(authority, "value"), next);
                if (mapped instanceof List<?> items) result.addAll(items);
                else result.add(mapped);
                continue;
            }
            boolean matches = truthy(evaluate(require(authority, "where"), next));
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

    private Object evaluateLet(Map<String, Object> authority, Map<String, Object> scope) {
        Map<String, Object> next = new LinkedHashMap<>(scope);
        object(require(authority, "bindings")).forEach((name, value) -> next.put(name, evaluate(value, next)));
        return evaluate(require(authority, "value"), next);
    }

    private String evaluateFormat(Map<String, Object> authority, Map<String, Object> scope) {
        String result = stringOr(authority.get("template"), "");
        for (Map.Entry<String, Object> entry : object(require(authority, "values")).entrySet()) {
            Object evaluated = evaluate(entry.getValue(), scope);
            String rendered;
            if (evaluated == null) rendered = "null";
            else if (evaluated instanceof Boolean booleanValue) rendered = booleanValue ? "true" : "false";
            else if (evaluated instanceof Number) rendered = numberText(evaluated);
            else if (evaluated instanceof String text) rendered = text;
            else throw refuse("OPERAND_NOT_PRIMITIVE");
            result = result.replace("{" + entry.getKey() + "}", rendered);
        }
        return result;
    }

    private static boolean equalsOperands(Object left, Object right) {
        if (!isPrimitive(left) || !isPrimitive(right)) throw refuse("OPERAND_NOT_PRIMITIVE");
        return strictEqual(left, right);
    }

    private static boolean includes(Object container, Object target) {
        if (container instanceof String text) return text.contains(coerceText(target));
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

    private static String join(Object value, String separator) {
        List<Object> members = array(value);
        List<String> rendered = new ArrayList<>(members.size());
        for (Object member : members) {
            if (member == null) rendered.add("");
            else if (member instanceof Boolean booleanValue) rendered.add(booleanValue ? "true" : "false");
            else if (member instanceof Number) rendered.add(numberText(member));
            else if (member instanceof String text) rendered.add(text);
            else throw refuse("OPERAND_NOT_PRIMITIVE");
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

    private static Object tryParseJson(Object value) {
        if (value == null) return notParsed();
        if (!(value instanceof String text)) return notParsed();
        try {
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("disposition", "PARSED");
            result.put("value", JsonDocuments.parse(text));
            return result;
        } catch (RuntimeException error) {
            return notParsed();
        }
    }

    private static Map<String, Object> notParsed() {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", "NOT_PARSED");
        result.put("value", null);
        return result;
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

    private static String numberText(Object value) {
        double number = ((Number) value).doubleValue();
        if (Double.isNaN(number)) return "NaN";
        if (number == 0) return "0";
        if (number == Math.rint(number) && Math.abs(number) < 1e15) return Long.toString((long) number);
        return Double.toString(number);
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
