package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.HashSet;
import java.util.Set;

/** Target-native plan-v3 token scheduler. Capability authority is not interpreted here. */
public final class SemanticExecutionGraphScheduler {
    @FunctionalInterface
    public interface Provider {
        ProviderOutcome execute(Object input, ExecutionContext context) throws Exception;
    }

    public record ProviderOutcome(Object outcomeValue, String outcomeVariant, String disposition) {
        public ProviderOutcome(Object outcomeValue) { this(outcomeValue, null, "completed"); }
    }

    public record ExecutionContext(
        String graphId,
        String cellId,
        String cellExecutionId,
        String rootExecutionId,
        String providerProfileId,
        Map<String, Object> configuration,
        String primitiveProfileId,
        Object rootInput,
        Integer foldIndex
    ) {
        public Object invokePhysicalEffect(String requestedProfileId, Effect effect) throws Exception {
            if (providerProfileId == null || !requestedProfileId.equals(primitiveProfileId)) {
                throw new IllegalStateException("UNDECLARED_PHYSICAL_EFFECT: '" + requestedProfileId + "'");
            }
            return effect.execute();
        }
    }

    @FunctionalInterface
    public interface Effect { Object execute() throws Exception; }

    private record Token(String cellId, Object input, String parentExecutionId, String resumeExecutionId) {}

    private final Map<String, Object> graph;
    private final Map<String, Provider> providers;
    private Object rootInput;
    private final Map<String, Map<String, Object>> cells = new HashMap<>();
    private final Map<String, List<Map<String, Object>>> outgoing = new HashMap<>();
    private final Map<String, Map<String, Object>> bindings = new HashMap<>();
    private final Map<String, Map<String, Object>> groups = new HashMap<>();
    private final Map<String, Map<String, Object>> recurrences = new HashMap<>();
    private final Map<String, Map<String, Object>> decompositions = new HashMap<>();

    public SemanticExecutionGraphScheduler(Map<String, Object> plan, Map<String, Provider> providers) {
        if (!"consumer-execution-embodiment-plan.v3".equals(plan.get("executionEmbodimentPlanType"))) {
            throw new IllegalArgumentException("GRAPH_SCHEDULER_REQUIRES_PLAN_V3");
        }
        graph = object(plan.get("canonicalGraph"));
        Map<String, Object> overlay = object(plan.get("realizationOverlay"));
        if (!"sda-semantic-execution-graph.v1".equals(graph.get("graphType"))) {
            throw new IllegalArgumentException("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1");
        }
        String graphDigest = digest(graph);
        if (!graphDigest.equals(plan.get("canonicalGraphDigest")) || !graphDigest.equals(overlay.get("canonicalGraphDigest"))) {
            throw new IllegalArgumentException("CANONICAL_TOPOLOGY_DIVERGENCE");
        }
        this.providers = Map.copyOf(providers);
        for (Map<String, Object> cell : objects(graph.get("cells"))) cells.put(text(cell.get("cellId")), cell);
        for (Map<String, Object> edge : objects(graph.get("edges"))) {
            outgoing.computeIfAbsent(text(object(edge.get("from")).get("cellId")), ignored -> new ArrayList<>()).add(edge);
        }
        outgoing.values().forEach(values -> values.sort(Comparator.comparing(item -> text(item.get("edgeId")))));
        for (Map<String, Object> binding : objects(overlay.get("providerBindings"))) bindings.put(text(binding.get("slotId")), binding);
        for (Map<String, Object> group : objects(graph.get("edgeGroups"))) groups.put(text(group.get("groupId")), group);
        for (Map<String, Object> recurrence : objects(graph.get("recurrenceAuthorities"))) recurrences.put(text(recurrence.get("recurrenceAuthorityId")), recurrence);
        for (Map<String, Object> decomposition : objects(graph.get("decompositions"))) decompositions.put(text(decomposition.get("parentCellId")), decomposition);
    }

    public Map<String, Object> execute(Object input, String suppliedRootExecutionId) throws Exception {
        String rootExecutionId = suppliedRootExecutionId == null || suppliedRootExecutionId.isBlank()
            ? "execution:" + graph.get("graphId") : suppliedRootExecutionId;
        rootInput = input;
        ArrayDeque<Token> queue = new ArrayDeque<>();
        queue.add(new Token(text(graph.get("rootCellId")), input, null, null));
        Map<String, Integer> occurrences = new HashMap<>();
        Map<String, Integer> recurrenceCounts = new HashMap<>();
        Map<String, Map<String, Object>> joins = new HashMap<>();
        Set<String> completedFirstJoins = new HashSet<>();
        List<Map<String, Object>> cellTestimony = new ArrayList<>();
        List<Map<String, Object>> edgeTestimony = new ArrayList<>();
        int logicalOrder = 0;
        ProviderOutcome terminal = null;
        while (!queue.isEmpty()) {
            Token token = queue.removeFirst();
            Map<String, Object> cell = cells.get(token.cellId());
            if (cell == null) throw new IllegalStateException("UNEXPECTED_CELL_EXECUTED: '" + token.cellId() + "'");
            int occurrence = occurrences.merge(token.cellId(), 1, Integer::sum);
            String executionId = token.resumeExecutionId() == null
                ? rootExecutionId + ":" + token.cellId() + ":" + occurrence : token.resumeExecutionId();
            Map<String, Object> decomposition = decompositions.get(token.cellId());
            if (decomposition != null && token.resumeExecutionId() == null) {
                List<String> entries = strings(decomposition.get("entryCellIds"));
                entries.sort(String::compareTo);
                for (String entry : entries) queue.add(new Token(entry, token.input(), executionId, null));
                continue;
            }
            ProviderOutcome outcome;
            String profile = null;
            if (token.resumeExecutionId() != null) {
                outcome = new ProviderOutcome(token.input(), variant(token.input(), cell), "completed");
            } else {
                Executed executed = executeCell(cell, token.input(), executionId, rootExecutionId);
                outcome = executed.outcome();
                profile = executed.providerProfileId();
            }
            List<Map<String, Object>> selected = selectEdges(token.cellId(), outcome.outcomeVariant(), outcome.disposition(), recurrenceCounts);
            Map<String, Object> cellEvidence = new LinkedHashMap<>();
            cellEvidence.put("cellId", token.cellId());
            cellEvidence.put("cellExecutionId", executionId);
            cellEvidence.put("occurrenceId", executionId);
            cellEvidence.put("outcomeVariant", outcome.outcomeVariant());
            cellEvidence.put("disposition", outcome.disposition());
            cellEvidence.put("providerProfileId", profile);
            cellEvidence.put("logicalOrder", logicalOrder++);
            cellTestimony.add(cellEvidence);
            if (selected.isEmpty()) {
                terminal = outcome;
                continue;
            }
            for (Map<String, Object> edge : selected) {
                Object edgeInput = outcome.outcomeValue();
                String admission = "admitted";
                if ("join".equals(edge.get("kind"))) {
                    String key = edge.get("groupId") + ":" + object(edge.get("to")).get("cellId") + ":" + rootExecutionId;
                    Map<String, Object> group = groups.get(text(edge.get("groupId")));
                    boolean firstAdmitted = "first-admitted".equals(group.get("policy"));
                    if (firstAdmitted && completedFirstJoins.contains(key)) {
                        admission = "cancelled";
                    } else {
                        Map<String, Object> buffer = joins.computeIfAbsent(key, ignored -> new LinkedHashMap<>());
                        buffer.put(text(edge.get("joinSlotId")), edgeInput);
                        boolean ready = firstAdmitted || strings(group.get("requiredSlotIds")).stream().allMatch(buffer::containsKey);
                        if (ready) {
                            edgeInput = new LinkedHashMap<>(buffer);
                            joins.remove(key);
                            if (firstAdmitted) completedFirstJoins.add(key);
                        } else admission = "buffered";
                    }
                }
                edgeTestimony.add(new LinkedHashMap<>(Map.of(
                    "edgeId", edge.get("edgeId"), "admissionDisposition", admission, "logicalOrder", logicalOrder++
                )));
                if (!"admitted".equals(admission)) continue;
                String target = text(object(edge.get("to")).get("cellId"));
                String resume = "return".equals(edge.get("kind"))
                    ? (token.parentExecutionId() == null ? rootExecutionId + ":" + target + ":1" : token.parentExecutionId()) : null;
                queue.add(new Token(target, edgeInput, token.parentExecutionId(), resume));
            }
        }
        if (terminal == null) throw new IllegalStateException("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME");
        List<Map<String, Object>> pathCells = cellTestimony.stream().map(item -> {
            Map<String, Object> reduced = new LinkedHashMap<>();
            reduced.put("cellId", item.get("cellId")); reduced.put("occurrenceId", item.get("occurrenceId")); reduced.put("iterationId", null);
            reduced.put("outcomeVariant", item.get("outcomeVariant")); reduced.put("disposition", item.get("disposition"));
            return reduced;
        }).toList();
        List<Map<String, Object>> pathEdges = edgeTestimony.stream().map(item -> {
            Map<String, Object> reduced = new LinkedHashMap<>();
            reduced.put("edgeId", item.get("edgeId")); reduced.put("iterationId", null); reduced.put("admissionDisposition", item.get("admissionDisposition"));
            return reduced;
        }).toList();
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", terminal.disposition()); result.put("outcome", terminal.outcomeValue()); result.put("outcomeVariant", terminal.outcomeVariant());
        result.put("cellTestimony", cellTestimony); result.put("edgeTestimony", edgeTestimony); result.put("observedPathDigest", digest(Map.of("cells", pathCells, "edges", pathEdges)));
        return result;
    }

    private record Executed(ProviderOutcome outcome, String providerProfileId) {}

    private Executed executeCell(Map<String, Object> cell, Object input, String executionId, String rootExecutionId) throws Exception {
        Map<String, Object> execution = object(cell.get("execution"));
        if ("operation:for-each".equals(execution.get("authorityId"))) return executeFold(cell, input, executionId, rootExecutionId);
        String slot = nullableText(execution.get("providerSlotId"));
        if (slot == null && "junction".equals(execution.get("kind"))) return new Executed(new ProviderOutcome(input, variant(input, cell), "completed"), null);
        Map<String, Object> binding = bindings.get(slot);
        if (binding == null) throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'");
        String profile = text(binding.get("providerProfileId"));
        Provider provider = providers.get(profile);
        if (provider == null) throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + profile + "'");
        ProviderOutcome raw = provider.execute(input, new ExecutionContext(
            text(graph.get("graphId")), text(cell.get("cellId")), executionId, rootExecutionId, profile,
            execution.get("configuration") instanceof Map<?, ?> ? object(execution.get("configuration")) : Map.of(),
            nullableText(execution.get("primitiveProfileId")), rootInput, null
        ));
        return new Executed(new ProviderOutcome(
            raw.outcomeValue(), raw.outcomeVariant() == null ? variant(raw.outcomeValue(), cell) : raw.outcomeVariant(),
            raw.disposition() == null ? "completed" : raw.disposition()
        ), profile);
    }

    private Executed executeFold(Map<String, Object> cell, Object input, String executionId, String rootExecutionId) throws Exception {
        Map<String, Object> execution = object(cell.get("execution"));
        Map<String, Object> configuration = execution.get("configuration") instanceof Map<?, ?> encoded ? object(encoded) : Map.of();
        Object collection = valueAtPath(input, text(configuration.get("collectionValuePath")));
        if (!(collection instanceof List<?> items)) {
            return new Executed(new ProviderOutcome(
                Map.of("code", "FOR_EACH_COLLECTION_REJECTED", "path", text(configuration.get("collectionValuePath"))),
                "FAILURE", "failed"), null);
        }
        int maximum = configuration.get("maximumIterations") instanceof Number bound ? bound.intValue() : 0;
        if (maximum < 1 || items.size() > maximum) throw new IllegalStateException("FOR_EACH_BOUND_EXCEEDED: '" + cell.get("cellId") + "'.");
        String slot = nullableText(execution.get("providerSlotId"));
        Map<String, Object> binding = bindings.get(slot);
        if (binding == null) throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + slot + "'");
        String profile = text(binding.get("providerProfileId"));
        Provider provider = providers.get(profile);
        if (provider == null) throw new IllegalStateException("PROVIDER_BINDING_DIVERGENCE: '" + profile + "'");
        List<Object> results = new ArrayList<>();
        for (int index = 0; index < items.size(); index++) {
            ProviderOutcome outcome = provider.execute(items.get(index), new ExecutionContext(
                text(graph.get("graphId")), text(cell.get("cellId")), executionId, rootExecutionId, profile,
                configuration, nullableText(execution.get("primitiveProfileId")), rootInput, index));
            results.add(outcome.outcomeValue());
        }
        return new Executed(new ProviderOutcome(results, "SUCCESS", "completed"), profile);
    }

    private static Object valueAtPath(Object value, String declaredPath) {
        List<String> segments = new ArrayList<>();
        if (declaredPath.startsWith("/")) {
            for (String segment : declaredPath.substring(1).split("/", -1)) {
                segments.add(segment.replace("~1", "/").replace("~0", "~"));
            }
        } else {
            segments.addAll(List.of(declaredPath.split("\\.")));
        }
        Object current = value;
        for (String segment : segments) {
            if (segment.isEmpty()) continue;
            if (current instanceof List<?> list) {
                try {
                    int index = Integer.parseInt(segment);
                    if (index < 0 || index >= list.size()) return null;
                    current = list.get(index);
                } catch (NumberFormatException error) {
                    return null;
                }
            } else if (current instanceof Map<?, ?> map) {
                if (!map.containsKey(segment)) return null;
                current = map.get(segment);
            } else return null;
        }
        return current;
    }

    private List<Map<String, Object>> selectEdges(String cellId, String variant, String disposition, Map<String, Integer> recurrenceCounts) {
        List<Map<String, Object>> candidates = new ArrayList<>();
        for (Map<String, Object> edge : outgoing.getOrDefault(cellId, List.of())) {
            String kind = text(edge.get("kind"));
            if (("failed".equals(disposition) || "rejected".equals(disposition))) {
                if ("failure".equals(kind) || ("selection".equals(kind) && variant.equals(edge.get("selectsVariant")))) candidates.add(edge);
            } else if ("cancelled".equals(disposition)) {
                if ("cancellation".equals(kind)) candidates.add(edge);
            } else if (!"failure".equals(kind) && !"cancellation".equals(kind)) candidates.add(edge);
        }
        List<Map<String, Object>> selections = candidates.stream().filter(item -> "selection".equals(item.get("kind"))).toList();
        if (!selections.isEmpty()) {
            List<Map<String, Object>> matched = selections.stream().filter(item -> variant.equals(item.get("selectsVariant"))).toList();
            candidates = matched.isEmpty() ? candidates.stream().filter(item -> !"selection".equals(item.get("kind"))).toList() : matched;
        }
        List<Map<String, Object>> result = new ArrayList<>();
        for (Map<String, Object> edge : candidates) {
            if ("recurrence".equals(edge.get("kind"))) {
                if (!variant.equals(edge.get("selectsVariant"))) continue;
                String authorityId = text(edge.get("recurrenceAuthorityId"));
                int count = recurrenceCounts.merge(authorityId, 1, Integer::sum);
                if (count > ((Number) recurrences.get(authorityId).get("maximumIterations")).intValue()) throw new IllegalStateException("RECURRENCE_BOUND_EXCEEDED: '" + authorityId + "'");
            }
            result.add(edge);
        }
        result.sort(Comparator.comparing(item -> text(item.get("edgeId"))));
        return result;
    }

    private static String variant(Object value, Map<String, Object> cell) {
        if (value instanceof Boolean flag) return flag ? "TRUE" : "FALSE";
        if (value instanceof Map<?, ?>) for (String key : List.of("outcomeVariant", "variant", "route", "disposition", "status", "kind")) {
            String candidate = nullableText(object(value).get(key));
            if (candidate != null) return candidate;
        }
        List<String> variants = strings(object(cell.get("outcome")).get("variants"));
        return variants.size() == 1 ? variants.get(0) : "SUCCESS";
    }

    private static String digest(Object value) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256").digest(JsonDocuments.canonicalize(value).getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder("sha256:");
            for (byte item : bytes) result.append(String.format("%02x", item));
            return result.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) { return (Map<String, Object>) value; }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> objects(Object value) { return (List<Map<String, Object>>) value; }

    private static List<String> strings(Object value) {
        if (!(value instanceof List<?> values)) return new ArrayList<>();
        return new ArrayList<>(values.stream().map(String::valueOf).toList());
    }

    private static String text(Object value) { return String.valueOf(value); }
    private static String nullableText(Object value) { return value == null ? null : String.valueOf(value); }
}
