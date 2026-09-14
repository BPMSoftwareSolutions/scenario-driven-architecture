package scenario.kernel.platform;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

public final class SemanticTransformationGraphCompiler {
    private static final Set<String> CONTROL_KEYS = Set.of("op", "as", "path", "separator", "template");
    private static final Set<String> COLLECTION_OPERATORS = Set.of("map", "flat-map", "filter", "find", "some", "every");

    private record Child(String key, Map<String, Object> expression) {}

    private static final class Fragment {
        private final List<String> entryCellIds = new ArrayList<>();
        private final List<String> exitCellIds = new ArrayList<>();
        private final List<Map<String, Object>> cells = new ArrayList<>();
        private final List<Map<String, Object>> edges = new ArrayList<>();
        private final List<Map<String, Object>> edgeGroups = new ArrayList<>();
        private final List<Map<String, Object>> recurrenceAuthorities = new ArrayList<>();
        private final List<Map<String, Object>> requiredProviderSlots = new ArrayList<>();
    }

    public Map<String, Object> compile(
        String transformationId,
        Map<String, Object> root,
        String parentCellId,
        String authorityDigest,
        int maximumCollectionIterations,
        String scopeId
    ) {
        Fragment compiled = compileNode(transformationId, root, parentCellId, "expression", authorityDigest, maximumCollectionIterations, scopeId);
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("entryCellIds", compiled.entryCellIds);
        result.put("exitCellIds", compiled.exitCellIds);
        result.put("cells", compiled.cells);
        result.put("edges", compiled.edges);
        result.put("edgeGroups", compiled.edgeGroups);
        result.put("recurrenceAuthorities", compiled.recurrenceAuthorities);
        result.put("requiredProviderSlots", compiled.requiredProviderSlots);
        return result;
    }

    private Fragment compileNode(
        String transformationId,
        Map<String, Object> node,
        String parentCellId,
        String pointer,
        String authorityDigest,
        int maximumCollectionIterations,
        String scopeId
    ) {
        String op = String.valueOf(node.get("op"));
        String safePointer = pointer.replaceAll("[^a-zA-Z0-9._-]+", ".").replaceAll("^\\.+|\\.+$", "");
        String cellId = "cell:mechanic:" + scopeId + ":" + safePointer;
        if (op.equals("if")) {
            return compileIf(transformationId, node, parentCellId, pointer, cellId, authorityDigest, maximumCollectionIterations, scopeId);
        }
        Fragment result = new Fragment();
        result.exitCellIds.add(cellId);
        List<Fragment> children = new ArrayList<>();
        for (Child child : childExpressions(node)) {
            children.add(compileNode(transformationId, child.expression(), parentCellId, pointer + "/" + child.key(), authorityDigest, maximumCollectionIterations, scopeId));
        }
        for (Fragment child : children) merge(result, child);
        String providerSlotId = "slot:mechanic:" + scopeId + ":" + safePointer;
        boolean collection = COLLECTION_OPERATORS.contains(op);
        List<String> variants = collection ? List.of("CONTINUE", "STOP") : List.of("VALUE");
        Map<String, Object> cell = new LinkedHashMap<>();
        cell.put("cellId", cellId);
        cell.put("semanticAddress", transformationId + "#/" + pointer);
        cell.put("altitude", "mechanic");
        cell.put("parentCellId", parentCellId);
        cell.put("input", mapOf("portId", cellId + ":input", "contractId", "semantic-value.v1", "cardinality", children.size() > 1 ? "named-product" : "one"));
        cell.put("execution", mapOf(
            "kind", "mechanic",
            "authorityId", "mechanic:" + op + ".v1",
            "authorityDigest", GraphNormalizer.sha256(node),
            "protocolRef", "cell-execution-protocol.v1",
            "providerSlotId", providerSlotId,
            "configuration", node
        ));
        cell.put("outcome", mapOf("portId", cellId + ":outcome", "contractId", "semantic-value.v1", "variants", variants));
        cell.put("sourcePointers", List.of("semantic-transformation.authority.json#/" + pointer));
        cell.put("sourceAuthorityDigests", List.of(authorityDigest));
        result.cells.add(cell);
        List<String> profileConstraints = new ArrayList<>();
        profileConstraints.add("target-neutral");
        if (!collection) profileConstraints.add("deterministic");
        result.requiredProviderSlots.add(mapOf("slotId", providerSlotId, "cellId", cellId, "mechanicId", op, "profileConstraints", profileConstraints));
        if (children.isEmpty()) {
            result.entryCellIds.add(cellId);
        } else {
            result.entryCellIds.addAll(children.get(0).entryCellIds);
            for (int index = 0; index < children.size() - 1; index++) {
                Fragment current = children.get(index);
                Fragment next = children.get(index + 1);
                result.edges.add(edge(cellId + ":dependency:" + (index + 1), "sequence", current.exitCellIds.get(0), next.entryCellIds.get(0), authorityDigest, pointer, null, null, null));
            }
            result.edges.add(edge(cellId + ":dependency:result", "sequence", children.get(children.size() - 1).exitCellIds.get(0), cellId, authorityDigest, pointer, null, null, null));
        }
        if (collection) {
            String recurrenceAuthorityId = "recurrence:" + scopeId + ":" + safePointer;
            String groupId = "group:" + recurrenceAuthorityId;
            Map<String, Object> recur = edge(cellId + ":recur", "recurrence", cellId, cellId, authorityDigest, pointer, "CONTINUE", groupId, recurrenceAuthorityId);
            result.edges.add(recur);
            result.edgeGroups.add(mapOf("groupId", groupId, "kind", "recurrence", "edgeIds", List.of(recur.get("edgeId")), "policy", "bounded"));
            result.recurrenceAuthorities.add(mapOf(
                "recurrenceAuthorityId", recurrenceAuthorityId,
                "continuationVariant", "CONTINUE",
                "stopVariant", "STOP",
                "maximumIterations", maximumCollectionIterations,
                "cancellationPolicy", "immediate",
                "authorityDigest", GraphNormalizer.sha256(mapOf(
                    "transformationId", transformationId,
                    "scopeId", scopeId,
                    "pointer", pointer,
                    "maximumCollectionIterations", maximumCollectionIterations
                ))
            ));
        }
        return result;
    }

    private Fragment compileIf(
        String transformationId,
        Map<String, Object> node,
        String parentCellId,
        String pointer,
        String cellId,
        String authorityDigest,
        int maximumCollectionIterations,
        String scopeId
    ) {
        Map<String, Object> when = expression(node.get("when"));
        Map<String, Object> thenValue = expression(node.get("then"));
        Map<String, Object> elseValue = expression(node.get("else"));
        if (when == null || thenValue == null || elseValue == null) {
            throw new IllegalStateException("TRANSFORMATION_IF_INCOMPLETE: '" + pointer + "'.");
        }
        Fragment predicate = compileNode(transformationId, when, parentCellId, pointer + "/when", authorityDigest, maximumCollectionIterations, scopeId);
        Fragment selected = compileNode(transformationId, thenValue, parentCellId, pointer + "/then", authorityDigest, maximumCollectionIterations, scopeId);
        Fragment alternate = compileNode(transformationId, elseValue, parentCellId, pointer + "/else", authorityDigest, maximumCollectionIterations, scopeId);
        Fragment result = new Fragment();
        result.entryCellIds.addAll(predicate.entryCellIds);
        result.exitCellIds.add(cellId);
        merge(result, predicate);
        merge(result, selected);
        merge(result, alternate);
        String routerId = cellId + ":selection";
        Map<String, Object> router = new LinkedHashMap<>();
        router.put("cellId", routerId);
        router.put("semanticAddress", transformationId + "#/" + pointer + "/selection");
        router.put("altitude", "mechanic");
        router.put("parentCellId", parentCellId);
        router.put("input", mapOf("portId", routerId + ":input", "contractId", "semantic-value.v1"));
        router.put("execution", mapOf(
            "kind", "junction",
            "authorityId", "junction:boolean-selection.v1",
            "authorityDigest", GraphNormalizer.sha256(node.get("when")),
            "protocolRef", "cell-execution-protocol.v1"
        ));
        router.put("outcome", mapOf("portId", routerId + ":outcome", "contractId", "semantic-value.v1", "variants", List.of("TRUE", "FALSE")));
        router.put("sourcePointers", List.of("semantic-transformation.authority.json#/" + pointer + "/when"));
        router.put("sourceAuthorityDigests", List.of(authorityDigest));
        result.cells.add(router);

        String resultSlotId = "slot:mechanic:" + scopeId + ":" + pointer.replaceAll("[^a-zA-Z0-9._-]+", ".") + ":result";
        Map<String, Object> identityCell = new LinkedHashMap<>();
        identityCell.put("cellId", cellId);
        identityCell.put("semanticAddress", transformationId + "#/" + pointer);
        identityCell.put("altitude", "mechanic");
        identityCell.put("parentCellId", parentCellId);
        identityCell.put("input", mapOf("portId", cellId + ":input", "contractId", "semantic-value.v1"));
        identityCell.put("execution", mapOf(
            "kind", "mechanic",
            "authorityId", "mechanic:identity.v1",
            "authorityDigest", GraphNormalizer.sha256(node),
            "protocolRef", "cell-execution-protocol.v1",
            "providerSlotId", resultSlotId
        ));
        identityCell.put("outcome", mapOf("portId", cellId + ":outcome", "contractId", "semantic-value.v1", "variants", List.of("VALUE")));
        identityCell.put("sourcePointers", List.of("semantic-transformation.authority.json#/" + pointer));
        identityCell.put("sourceAuthorityDigests", List.of(authorityDigest));
        result.cells.add(identityCell);
        result.requiredProviderSlots.add(mapOf("slotId", resultSlotId, "cellId", cellId, "mechanicId", "identity", "profileConstraints", List.of("deterministic", "target-neutral")));

        result.edges.add(edge(routerId + ":predicate", "sequence", predicate.exitCellIds.get(0), routerId, authorityDigest, pointer, null, null, null));
        String groupId = "group:" + routerId;
        Map<String, Object> trueEdge = edge(routerId + ":true", "selection", routerId, selected.entryCellIds.get(0), authorityDigest, pointer, "TRUE", groupId, null);
        Map<String, Object> falseEdge = edge(routerId + ":false", "selection", routerId, alternate.entryCellIds.get(0), authorityDigest, pointer, "FALSE", groupId, null);
        result.edges.add(trueEdge);
        result.edges.add(falseEdge);
        Map<String, Object> group = new LinkedHashMap<>();
        group.put("groupId", groupId);
        group.put("kind", "selection");
        group.put("edgeIds", List.of(trueEdge.get("edgeId"), falseEdge.get("edgeId")));
        group.put("policy", "exactly-one");
        group.put("exhaustive", true);
        group.put("exclusive", true);
        group.put("defaultEdgeId", falseEdge.get("edgeId"));
        result.edgeGroups.add(group);
        result.edges.add(edge(cellId + ":then-result", "sequence", selected.exitCellIds.get(0), cellId, authorityDigest, pointer, null, null, null));
        result.edges.add(edge(cellId + ":else-result", "sequence", alternate.exitCellIds.get(0), cellId, authorityDigest, pointer, null, null, null));
        return result;
    }

    private Map<String, Object> edge(
        String edgeId,
        String kind,
        String fromCellId,
        String toCellId,
        String authorityDigest,
        String pointer,
        String selectsVariant,
        String groupId,
        String recurrenceAuthorityId
    ) {
        Map<String, Object> edge = new LinkedHashMap<>();
        edge.put("edgeId", edgeId);
        edge.put("kind", kind);
        edge.put("from", mapOf("cellId", fromCellId, "portId", fromCellId + ":outcome"));
        edge.put("to", mapOf("cellId", toCellId, "portId", toCellId + ":input"));
        edge.put("edgeContractId", "semantic-value.v1");
        edge.put("authorityDigest", authorityDigest);
        edge.put("sourcePointers", List.of("semantic-transformation.authority.json#/" + pointer));
        if (selectsVariant != null) edge.put("selectsVariant", selectsVariant);
        if (groupId != null) edge.put("groupId", groupId);
        if (recurrenceAuthorityId != null) edge.put("recurrenceAuthorityId", recurrenceAuthorityId);
        return edge;
    }

    private static List<Child> childExpressions(Map<String, Object> node) {
        List<String> keys = new ArrayList<>(node.keySet());
        keys.sort(Comparator.naturalOrder());
        List<Child> children = new ArrayList<>();
        for (String key : keys) {
            if (CONTROL_KEYS.contains(key)) continue;
            Object value = node.get(key);
            Map<String, Object> direct = expression(value);
            if (direct != null) {
                children.add(new Child(key, direct));
            } else if (value instanceof List<?> items) {
                for (int index = 0; index < items.size(); index++) {
                    Map<String, Object> nested = expression(items.get(index));
                    if (nested != null) children.add(new Child(key + "/" + index, nested));
                }
            } else if (value instanceof Map<?, ?>) {
                for (Map.Entry<String, Object> entry : object(value).entrySet()) {
                    Map<String, Object> nested = expression(entry.getValue());
                    if (nested != null) children.add(new Child(key + "/" + entry.getKey(), nested));
                }
            }
        }
        return children;
    }

    private static Map<String, Object> expression(Object value) {
        if (value instanceof Map<?, ?> map && map.get("op") instanceof String) return object(value);
        return null;
    }

    private static void merge(Fragment target, Fragment source) {
        target.cells.addAll(source.cells);
        target.edges.addAll(source.edges);
        target.edgeGroups.addAll(source.edgeGroups);
        target.recurrenceAuthorities.addAll(source.recurrenceAuthorities);
        target.requiredProviderSlots.addAll(source.requiredProviderSlots);
    }

    private static Map<String, Object> mapOf(Object... pairs) {
        Map<String, Object> map = new LinkedHashMap<>();
        for (int index = 0; index < pairs.length; index += 2) map.put((String) pairs[index], pairs[index + 1]);
        return map;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }
}
