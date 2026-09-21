package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;

import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;

public final class SemanticExecutionGraphValidator {
    public Map<String, Object> validate(Map<String, Object> graph) {
        return validate(graph, null);
    }

    public Map<String, Object> validate(Map<String, Object> graph, Map<String, Object> overlay) {
        List<Map<String, Object>> findings = new ArrayList<>();
        Map<String, Map<String, Object>> cellById = index(cells(graph), "cellId");
        Map<String, Map<String, Object>> edgeById = index(edges(graph), "edgeId");
        Map<String, Map<String, Object>> groupById = index(groups(graph), "groupId");
        Map<String, Map<String, Object>> recurrenceById = index(recurrences(graph), "recurrenceAuthorityId");

        for (String id : duplicates(values(cells(graph), "cellId"))) {
            findings.add(finding("DUPLICATE_CELL_ID", id, "Cell identity is not unique."));
        }
        for (String id : duplicates(values(edges(graph), "edgeId"))) {
            findings.add(finding("DUPLICATE_EDGE_ID", id, "Edge identity is not unique."));
        }
        for (String id : duplicates(values(groups(graph), "groupId"))) {
            findings.add(finding("DUPLICATE_GROUP_ID", id, "Edge-group identity is not unique."));
        }
        for (String id : duplicates(values(slots(graph), "slotId"))) {
            findings.add(finding("DUPLICATE_PROVIDER_SLOT_ID", id, "Provider-slot identity is not unique."));
        }
        for (String id : duplicates(values(recurrences(graph), "recurrenceAuthorityId"))) {
            findings.add(finding("DUPLICATE_RECURRENCE_AUTHORITY_ID", id, "Recurrence authority identity is not unique."));
        }
        String rootCellId = text(graph.get("rootCellId"));
        if (!cellById.containsKey(rootCellId)) {
            findings.add(finding("MISSING_ROOT_CELL", rootCellId, "The graph root does not resolve to a cell."));
        }

        for (Map<String, Object> cell : cells(graph)) {
            String cellId = text(cell.get("cellId"));
            Map<String, Object> execution = object(cell.get("execution"));
            if (!"cell-execution-protocol.v1".equals(text(execution.get("protocolRef")))) {
                findings.add(finding("MISSING_CELL_PROTOCOL", cellId, "Cell does not reference the universal protocol."));
            }
            if (strings(cell.get("sourcePointers")).isEmpty() || strings(cell.get("sourceAuthorityDigests")).isEmpty()) {
                findings.add(finding("MISSING_SOURCE_LINEAGE", cellId, "Cell source pointer and authority digest are required."));
            }
            if (cell.get("parentCellId") != null && !cellById.containsKey(text(cell.get("parentCellId")))) {
                findings.add(finding("MISSING_PARENT_CELL", cellId, "Parent '" + cell.get("parentCellId") + "' does not exist."));
            }
            if ("physical".equals(text(cell.get("altitude"))) && execution.get("primitiveProfileId") == null) {
                findings.add(finding("MISSING_PHYSICAL_PRIMITIVE_PROFILE", cellId, "Physical cells require a primitive profile."));
            }
            long outgoing = edges(graph).stream()
                .filter(edge -> cellId.equals(fromCellId(edge)) && !"return".equals(text(edge.get("kind"))) && !"testimony".equals(text(edge.get("kind"))))
                .count();
            if (Boolean.TRUE.equals(cell.get("terminal")) && outgoing > 0) {
                findings.add(finding("TERMINAL_CELL_HAS_OUTGOING_EDGE", cellId, "Terminal cells cannot continue executable topology."));
            }
        }

        for (Map<String, Object> edge : edges(graph)) {
            String edgeId = text(edge.get("edgeId"));
            Map<String, Object> from = cellById.get(fromCellId(edge));
            Map<String, Object> to = cellById.get(toCellId(edge));
            if (from == null || to == null) {
                findings.add(finding("ORPHAN_EDGE", edgeId, "One or both edge endpoints do not exist."));
                continue;
            }
            String kind = text(edge.get("kind"));
            Map<String, Object> fromOutcome = object(from.get("outcome"));
            Map<String, Object> toInput = object(to.get("input"));
            Map<String, Object> toOutcome = object(to.get("outcome"));
            Map<String, Object> fromPort = object(edge.get("from"));
            Map<String, Object> toPort = object(edge.get("to"));
            if (!text(fromOutcome.get("portId")).equals(text(fromPort.get("portId")))) {
                findings.add(finding("EDGE_SOURCE_PORT_MISMATCH", edgeId, "Edge source is not the cell outcome port."));
            }
            if (!"return".equals(kind) && !text(toInput.get("portId")).equals(text(toPort.get("portId")))) {
                findings.add(finding("EDGE_DESTINATION_PORT_MISMATCH", edgeId, "Edge destination is not the cell input port."));
            }
            if ("return".equals(kind) && !text(toOutcome.get("portId")).equals(text(toPort.get("portId")))) {
                findings.add(finding("RETURN_PORT_MISMATCH", edgeId, "Return edge must target the parent outcome port."));
            }
            if (!text(fromOutcome.get("contractId")).equals(text(toInput.get("contractId"))) && !"return".equals(kind) && optionalText(edge.get("bindingAuthorityId")) == null) {
                findings.add(finding("EDGE_CONTRACT_MISMATCH", edgeId, "Different endpoint contracts require binding authority."));
            }
            String groupId = optionalText(edge.get("groupId"));
            if (groupId != null && !groupById.containsKey(groupId)) {
                findings.add(finding("MISSING_EDGE_GROUP", edgeId, "Group '" + groupId + "' does not exist."));
            }
            String selectsVariant = optionalText(edge.get("selectsVariant"));
            if (selectsVariant != null && !strings(fromOutcome.get("variants")).contains(selectsVariant)) {
                findings.add(finding("UNDECLARED_BRANCH_VARIANT", edgeId, "Edge selects '" + selectsVariant + "', which '" + from.get("cellId") + "' does not declare."));
            }
            String recurrenceAuthorityId = optionalText(edge.get("recurrenceAuthorityId"));
            if ("recurrence".equals(kind) && (recurrenceAuthorityId == null || !recurrenceById.containsKey(recurrenceAuthorityId))) {
                findings.add(finding("UNDECLARED_RECURRENCE", edgeId, "Recurrence edge has no admitted bounded authority."));
            }
            if ("recurrence".equals(kind) && recurrenceAuthorityId != null && recurrenceById.containsKey(recurrenceAuthorityId)) {
                Map<String, Object> authority = recurrenceById.get(recurrenceAuthorityId);
                List<String> admitted = authority.get("continuationVariants") != null
                    ? strings(authority.get("continuationVariants"))
                    : List.of(text(authority.get("continuationVariant")));
                if (selectsVariant == null || !admitted.contains(selectsVariant)) {
                    findings.add(finding("RECURRENCE_CONTINUATION_VARIANT_MISMATCH", edgeId,
                        "Recurrence edge variant '" + (selectsVariant == null ? "<missing>" : selectsVariant) + "' is not admitted by '" + authority.get("recurrenceAuthorityId") + "'."));
                }
            }
        }

        for (Map<String, Object> authority : recurrences(graph)) {
            String recurrenceAuthorityId = text(authority.get("recurrenceAuthorityId"));
            Object maximumIterations = authority.get("maximumIterations");
            if (!isInteger(maximumIterations) || ((Number) maximumIterations).longValue() < 1) {
                findings.add(finding("INVALID_RECURRENCE_BOUND", recurrenceAuthorityId, "Recurrence maximumIterations must be a positive integer."));
            }
            if (optionalText(authority.get("budgetContractId")) != null && optionalText(authority.get("budgetValuePath")) == null) {
                findings.add(finding("RECURRENCE_BUDGET_VALUE_PATH_REQUIRED", recurrenceAuthorityId, "An input-bound recurrence budget requires budgetValuePath."));
            }
            if (optionalText(authority.get("budgetValuePath")) != null && optionalText(authority.get("budgetContractId")) == null) {
                findings.add(finding("RECURRENCE_BUDGET_CONTRACT_REQUIRED", recurrenceAuthorityId, "budgetValuePath requires budgetContractId."));
            }
            List<Map<String, Object>> recurrenceEdges = edges(graph).stream()
                .filter(edge -> "recurrence".equals(text(edge.get("kind"))) && recurrenceAuthorityId.equals(text(edge.get("recurrenceAuthorityId"))))
                .toList();
            Set<String> sourceVariants = new HashSet<>();
            for (Map<String, Object> edge : recurrenceEdges) {
                Map<String, Object> source = cellById.get(fromCellId(edge));
                if (source != null) sourceVariants.addAll(strings(object(source.get("outcome")).get("variants")));
            }
            if (!sourceVariants.contains(text(authority.get("stopVariant")))) {
                findings.add(finding("RECURRENCE_STOP_VARIANT_UNDECLARED", recurrenceAuthorityId, "No recurrence source declares stop variant '" + authority.get("stopVariant") + "'."));
            }
            if ("route-cancelled".equals(text(authority.get("cancellationPolicy")))) {
                Set<String> destinations = new LinkedHashSet<>();
                for (Map<String, Object> edge : recurrenceEdges) destinations.add(toCellId(edge));
                for (String destinationId : destinations) {
                    boolean routed = edges(graph).stream()
                        .anyMatch(edge -> destinationId.equals(fromCellId(edge)) && "cancellation".equals(text(edge.get("kind"))));
                    if (!routed) {
                        findings.add(finding("RECURRENCE_CANCELLATION_ROUTE_MISSING", destinationId, "Recurrence '" + recurrenceAuthorityId + "' requires a cancellation edge at its iteration boundary."));
                    }
                }
            }
        }

        for (Map<String, Object> group : groups(graph)) {
            String groupId = text(group.get("groupId"));
            for (String edgeId : strings(group.get("edgeIds"))) {
                if (!edgeById.containsKey(edgeId)) {
                    findings.add(finding("MISSING_GROUP_EDGE", groupId, "Group edge '" + edgeId + "' does not exist."));
                }
            }
            List<Map<String, Object>> members = new ArrayList<>();
            for (String edgeId : strings(group.get("edgeIds"))) {
                if (edgeById.containsKey(edgeId)) members.add(edgeById.get(edgeId));
            }
            String kind = text(group.get("kind"));
            boolean graphV2 = "sda-semantic-execution-graph.v2".equals(text(graph.get("graphType")));
            // Graph-v2 declares success, failure and cancellation settlement
            // routes into the same named join group; graph-v1 keeps its strict
            // kind equality.
            boolean mismatch = members.stream().anyMatch(edge ->
                !groupId.equals(text(edge.get("groupId")))
                    || (!kind.equals(text(edge.get("kind")))
                        && !(graphV2 && "join".equals(kind)
                            && ("failure".equals(text(edge.get("kind")))
                                || "cancellation".equals(text(edge.get("kind")))))));
            if (mismatch) {
                findings.add(finding("EDGE_GROUP_MEMBERSHIP_MISMATCH", groupId, "Group members must name the group and topology kind."));
            }
            if ("selection".equals(kind)) {
                if (!Boolean.TRUE.equals(group.get("exhaustive"))) {
                    findings.add(finding("NON_EXHAUSTIVE_BRANCH_AUTHORITY", groupId, "Selection groups must be explicitly exhaustive."));
                }
                if (!Boolean.TRUE.equals(group.get("exclusive"))) {
                    findings.add(finding("NON_EXCLUSIVE_BRANCH_AUTHORITY", groupId, "Selection groups must be explicitly exclusive."));
                }
                List<String> variants = new ArrayList<>();
                for (Map<String, Object> edge : members) {
                    String selectsVariant = optionalText(edge.get("selectsVariant"));
                    if (selectsVariant != null) variants.add(selectsVariant);
                }
                for (String variant : duplicates(variants)) {
                    findings.add(finding("DUPLICATE_BRANCH_VARIANT", groupId, "Variant '" + variant + "' is selected more than once."));
                }
                String defaultEdgeId = optionalText(group.get("defaultEdgeId"));
                if (defaultEdgeId != null && !strings(group.get("edgeIds")).contains(defaultEdgeId)) {
                    findings.add(finding("INVALID_DEFAULT_EDGE", groupId, "Default edge is not a group member."));
                }
            }
            if ("broadcast".equals(kind) && !"all".equals(text(group.get("policy")))) {
                findings.add(finding("INVALID_BROADCAST_POLICY", groupId, "Broadcast requires the all policy."));
            }
            if ("join".equals(kind)) {
                Set<String> produced = new HashSet<>();
                for (Map<String, Object> edge : members) {
                    String joinSlotId = optionalText(edge.get("joinSlotId"));
                    if (joinSlotId != null) produced.add(joinSlotId);
                }
                for (String slotId : strings(group.get("requiredSlotIds"))) {
                    if (!produced.contains(slotId)) {
                        findings.add(finding("JOIN_INPUT_UNSATISFIED", groupId, "Required join slot '" + slotId + "' has no producer."));
                    }
                }
            }
        }

        for (Map<String, Object> edge : undeclaredCycleEdges(graph)) {
            findings.add(finding("UNDECLARED_RECURRENCE", text(edge.get("edgeId")), "Cycle is reachable without traversing an admitted recurrence edge."));
        }

        if (cellById.containsKey(rootCellId)) {
            Set<String> reached = new HashSet<>();
            ArrayDeque<String> pending = new ArrayDeque<>();
            pending.add(rootCellId);
            while (!pending.isEmpty()) {
                String current = pending.removeFirst();
                if (reached.contains(current)) continue;
                reached.add(current);
                for (Map<String, Object> edge : edges(graph)) {
                    if (current.equals(fromCellId(edge))) pending.addLast(toCellId(edge));
                }
                for (Map<String, Object> decomposition : decompositions(graph)) {
                    if (current.equals(text(decomposition.get("parentCellId")))) {
                        for (String entry : strings(decomposition.get("entryCellIds"))) pending.addLast(entry);
                    }
                }
            }
            for (Map<String, Object> cell : cells(graph)) {
                if (!reached.contains(text(cell.get("cellId")))) {
                    findings.add(finding("UNREACHABLE_CELL", text(cell.get("cellId")), "Cell is not reachable from the graph root."));
                }
            }
        }

        for (Map<String, Object> decomposition : decompositions(graph)) {
            String parentCellId = text(decomposition.get("parentCellId"));
            if (!cellById.containsKey(parentCellId)) {
                findings.add(finding("MISSING_DECOMPOSITION_PARENT", parentCellId, "Decomposition parent does not exist."));
            }
            List<String> memberIds = new ArrayList<>(strings(decomposition.get("entryCellIds")));
            memberIds.addAll(strings(decomposition.get("exitCellIds")));
            for (String id : memberIds) {
                if (!cellById.containsKey(id)) {
                    findings.add(finding("MISSING_DECOMPOSITION_CELL", id, "Decomposition entry or exit does not exist."));
                }
            }
            for (String id : strings(decomposition.get("exitCellIds"))) {
                boolean hasReturn = edges(graph).stream().anyMatch(edge ->
                    "return".equals(text(edge.get("kind"))) && id.equals(fromCellId(edge)) && parentCellId.equals(toCellId(edge)));
                if (!hasReturn) {
                    findings.add(finding("MISSING_RETURN_PATH", id, "Every decomposition exit requires an explicit return edge."));
                }
            }
        }

        for (Map<String, Object> slot : slots(graph)) {
            String slotId = text(slot.get("slotId"));
            String cellId = text(slot.get("cellId"));
            Map<String, Object> cell = cellById.get(cellId);
            if (cell == null || !slotId.equals(text(object(cell.get("execution")).get("providerSlotId")))) {
                findings.add(finding("PROVIDER_SLOT_CELL_MISMATCH", slotId, "Provider slot must resolve to the declaring cell."));
            }
            if (overlay != null) {
                long matches = list(overlay.get("providerBindings")).stream()
                    .filter(binding -> slotId.equals(text(binding.get("slotId")))
                        && cellId.equals(text(binding.get("cellId")))
                        && text(slot.get("mechanicId")).equals(text(binding.get("mechanicId"))))
                    .count();
                if (matches != 1) {
                    findings.add(finding("PROVIDER_BINDING_DIVERGENCE", slotId, "Expected exactly one provider binding, observed " + matches + "."));
                }
            }
        }

        if (overlay != null) {
            String digest = GraphNormalizer.canonicalGraphDigest(graph);
            if (!text(overlay.get("graphId")).equals(text(graph.get("graphId"))) || !text(overlay.get("canonicalGraphDigest")).equals(digest)) {
                findings.add(finding("CANONICAL_TOPOLOGY_DIVERGENCE", text(overlay.get("overlayId")), "Overlay is not bound to these canonical graph bytes."));
            }
            Set<String> canonicalIds = new HashSet<>();
            for (Map<String, Object> cell : cells(graph)) canonicalIds.add(text(cell.get("cellId")));
            for (Map<String, Object> edge : edges(graph)) canonicalIds.add(text(edge.get("edgeId")));
            List<String> overlayIds = new ArrayList<>();
            for (Map<String, Object> cell : list(overlay.get("physicalCells"))) overlayIds.add(text(cell.get("cellId")));
            for (Map<String, Object> edge : list(overlay.get("physicalEdges"))) overlayIds.add(text(edge.get("edgeId")));
            for (String id : overlayIds) {
                if (canonicalIds.contains(id)) {
                    findings.add(finding("OVERLAY_SEMANTIC_MUTATION", id, "Overlay physical identities cannot replace canonical identities."));
                }
            }
        }

        Map<String, Object> normalizedOnce = GraphNormalizer.normalizeGraph(graph);
        Map<String, Object> normalizedTwice = GraphNormalizer.normalizeGraph(normalizedOnce);
        if (!JsonDocuments.canonicalize(normalizedOnce).equals(JsonDocuments.canonicalize(normalizedTwice))) {
            findings.add(finding("NON_DETERMINISTIC_GRAPH_NORMALIZATION", text(graph.get("graphId")), "Graph normalization is not idempotent."));
        }

        findings.sort(Comparator
            .comparing((Map<String, Object> item) -> text(item.get("code")), GraphNormalizer.collation())
            .thenComparing(item -> text(item.get("subjectId")), GraphNormalizer.collation()));
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", findings.isEmpty() ? "ADMITTED" : "REJECTED");
        result.put("findings", findings);
        return result;
    }

    private static List<Map<String, Object>> undeclaredCycleEdges(Map<String, Object> graph) {
        Map<String, List<Map<String, Object>>> outgoing = new LinkedHashMap<>();
        for (Map<String, Object> edge : edges(graph)) {
            String kind = text(edge.get("kind"));
            if ("return".equals(kind) || "testimony".equals(kind) || "recurrence".equals(kind)) continue;
            outgoing.computeIfAbsent(fromCellId(edge), ignored -> new ArrayList<>()).add(edge);
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> edge : edges(graph)) {
            String kind = text(edge.get("kind"));
            if (!"recurrence".equals(kind) && !"return".equals(kind) && !"testimony".equals(kind)
                && reaches(toCellId(edge), fromCellId(edge), outgoing)) {
                result.add(edge);
            }
        }
        return result;
    }

    private static boolean reaches(String start, String target, Map<String, List<Map<String, Object>>> outgoing) {
        ArrayDeque<String> pending = new ArrayDeque<>();
        pending.add(start);
        Set<String> visited = new HashSet<>();
        while (!pending.isEmpty()) {
            String current = pending.removeFirst();
            if (current.equals(target)) return true;
            if (visited.contains(current)) continue;
            visited.add(current);
            for (Map<String, Object> edge : outgoing.getOrDefault(current, List.of())) pending.addLast(toCellId(edge));
        }
        return false;
    }

    private static Map<String, Object> finding(String code, String subjectId, String message) {
        Map<String, Object> finding = new LinkedHashMap<>();
        finding.put("code", code);
        finding.put("subjectId", subjectId);
        finding.put("message", message);
        return finding;
    }

    private static List<String> duplicates(List<String> values) {
        Set<String> seen = new HashSet<>();
        Set<String> found = new TreeSet<>();
        for (String value : values) {
            if (!seen.add(value)) found.add(value);
        }
        return new ArrayList<>(found);
    }

    private static boolean isInteger(Object value) {
        return value instanceof Integer || value instanceof Long || value instanceof Short || value instanceof Byte;
    }

    private static Map<String, Map<String, Object>> index(List<Map<String, Object>> values, String key) {
        Map<String, Map<String, Object>> result = new LinkedHashMap<>();
        for (Map<String, Object> value : values) result.put(text(value.get(key)), value);
        return result;
    }

    private static List<String> values(List<Map<String, Object>> values, String key) {
        List<String> result = new ArrayList<>();
        for (Map<String, Object> value : values) result.add(text(value.get(key)));
        return result;
    }

    private static List<Map<String, Object>> cells(Map<String, Object> graph) { return list(graph.get("cells")); }
    private static List<Map<String, Object>> edges(Map<String, Object> graph) { return list(graph.get("edges")); }
    private static List<Map<String, Object>> groups(Map<String, Object> graph) { return list(graph.get("edgeGroups")); }
    private static List<Map<String, Object>> recurrences(Map<String, Object> graph) { return list(graph.get("recurrenceAuthorities")); }
    private static List<Map<String, Object>> slots(Map<String, Object> graph) { return list(graph.get("requiredProviderSlots")); }
    private static List<Map<String, Object>> decompositions(Map<String, Object> graph) { return list(graph.get("decompositions")); }

    private static String fromCellId(Map<String, Object> edge) { return text(object(edge.get("from")).get("cellId")); }
    private static String toCellId(Map<String, Object> edge) { return text(object(edge.get("to")).get("cellId")); }

    private static String optionalText(Object value) {
        if (value instanceof String string && !string.isEmpty()) return string;
        return null;
    }

    private static List<String> strings(Object value) {
        List<String> result = new ArrayList<>();
        if (value instanceof List<?> values) for (Object item : values) result.add(text(item));
        return result;
    }

    private static String text(Object value) { return String.valueOf(value); }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) { return (Map<String, Object>) value; }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Object value) {
        if (value == null) return List.of();
        return (List<Map<String, Object>>) value;
    }
}
