package scenario.kernel.platform;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * The declared public circuit record of a composed execution graph.
 *
 * <p>{@code execution-graph-captured.v1} is built once at plan capture: after
 * compile and before execution. It carries identity scalars, cells (id,
 * altitude, kind, authority, parent, address, ports) and edges (id, kind,
 * endpoints, declared selection) only. Execution configuration, provider
 * bindings, source pointers, credential locators and the invocation input never
 * enter it.
 *
 * <p>Every member the record reads is required by the canonical cell and edge
 * schemas. A canonical graph that does not carry one is malformed: the record
 * refuses it by name and never substitutes, omits or skips the member.
 */
public final class ExecutionGraphCaptured {
    public static final String OBSERVATION_TYPE = "execution-graph-captured.v1";

    private ExecutionGraphCaptured() {}

    /** The public circuit record of one compiled canonical graph. */
    public static Map<String, Object> record(Object canonicalGraph, Object canonicalGraphDigest) {
        return record(canonicalGraph, canonicalGraphDigest, null);
    }

    /** The public circuit record, owned by the root it executes under when one is named. */
    public static Map<String, Object> record(Object canonicalGraph, Object canonicalGraphDigest, String rootExecutionId) {
        Map<String, Object> graph = requiredMapping("graph", "canonicalGraph", canonicalGraph);
        if (!(canonicalGraphDigest instanceof String digest) || digest.isEmpty()) {
            throw missing("graph", "canonicalGraphDigest");
        }
        if (!(graph.get("cells") instanceof List<?> cells)) throw missing("graph", "cells");
        if (!(graph.get("edges") instanceof List<?> edges)) throw missing("graph", "edges");
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("observationType", OBSERVATION_TYPE);
        record.put("graphId", required("graph", "graphId", graph.get("graphId")));
        record.put("canonicalGraphDigest", digest);
        // The root the graph executes under: the run's default or the nested
        // child invocation identity the caller minted.
        if (rootExecutionId != null && !rootExecutionId.isEmpty()) record.put("rootExecutionId", rootExecutionId);
        List<Object> cellRecords = new ArrayList<>(cells.size());
        for (int index = 0; index < cells.size(); index++) cellRecords.add(cellRecord(cells.get(index), index));
        record.put("cells", cellRecords);
        List<Object> edgeRecords = new ArrayList<>(edges.size());
        for (int index = 0; index < edges.size(); index++) edgeRecords.add(edgeRecord(edges.get(index), index));
        record.put("edges", edgeRecords);
        return record;
    }

    private static Map<String, Object> cellRecord(Object cell, int index) {
        String owner = cell instanceof Map<?, ?> map && map.get("cellId") != null
            ? String.valueOf(map.get("cellId")) : "cells/" + index;
        Map<String, Object> source = requiredMapping(owner, "cell", cell);
        Object cellId = required(owner, "cellId", source.get("cellId"));
        Object altitude = required(owner, "altitude", source.get("altitude"));
        Map<String, Object> execution = requiredMapping(owner, "execution", source.get("execution"));
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("cellId", cellId);
        record.put("altitude", altitude);
        record.put("kind", required(owner, "execution.kind", execution.get("kind")));
        record.put("authorityId", authorityId(owner, execution.get("authorityId")));
        // A root cell declares a null parent; an absent parent is not a root.
        if (!source.containsKey("parentCellId")) throw missing(owner, "parentCellId");
        record.put("parentCellId", source.get("parentCellId"));
        record.put("semanticAddress", required(owner, "semanticAddress", source.get("semanticAddress")));
        Map<String, Object> ports = new LinkedHashMap<>();
        ports.put("input", port(owner, "input", source.get("input")));
        ports.put("outcome", outcomePort(owner, source.get("outcome")));
        record.put("ports", ports);
        return record;
    }

    private static Map<String, Object> edgeRecord(Object edge, int index) {
        String owner = edge instanceof Map<?, ?> map && map.get("edgeId") != null
            ? String.valueOf(map.get("edgeId")) : "edges/" + index;
        Map<String, Object> source = requiredMapping(owner, "edge", edge);
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("edgeId", required(owner, "edgeId", source.get("edgeId")));
        record.put("kind", required(owner, "kind", source.get("kind")));
        record.put("from", endpoint(owner, "from", source.get("from")));
        record.put("to", endpoint(owner, "to", source.get("to")));
        if (source.get("selectsVariant") != null) record.put("selectsVariant", source.get("selectsVariant"));
        if (source.get("groupId") != null) record.put("groupId", source.get("groupId"));
        return record;
    }

    private static Map<String, Object> port(String owner, String member, Object value) {
        Map<String, Object> source = requiredMapping(owner, member, value);
        Map<String, Object> port = new LinkedHashMap<>();
        port.put("portId", required(owner, member + ".portId", source.get("portId")));
        port.put("contractId", required(owner, member + ".contractId", source.get("contractId")));
        return port;
    }

    private static Map<String, Object> outcomePort(String owner, Object value) {
        Map<String, Object> record = port(owner, "outcome", value);
        Map<String, Object> source = requiredMapping(owner, "outcome", value);
        if (source.get("variants") != null) record.put("variants", declaredVariants(owner, source.get("variants")));
        if (source.get("variantClassifications") != null) {
            record.put("variantClassifications", declaredClassifications(owner, source.get("variantClassifications")));
        }
        return record;
    }

    /**
     * The cell's declared execution authority identity, copied verbatim. A
     * cell without it is a compile defect refused by name, never defaulted.
     */
    private static String authorityId(String owner, Object value) {
        if (!(value instanceof String text) || text.isEmpty()) {
            throw new IllegalArgumentException("EXECUTION_GRAPH_CAPTURED_AUTHORITY_ID_MISSING: '" + owner + "'.");
        }
        return text;
    }

    /** The compiled outcome port's declared variants, copied verbatim and in order. */
    private static List<Object> declaredVariants(String owner, Object value) {
        if (!(value instanceof List<?> variants)) {
            throw new IllegalArgumentException("EXECUTION_GRAPH_CAPTURED_OUTCOME_VARIANTS_INVALID: '" + owner + "'.");
        }
        for (Object variant : variants) {
            if (!(variant instanceof String text) || text.isEmpty()) {
                throw new IllegalArgumentException("EXECUTION_GRAPH_CAPTURED_OUTCOME_VARIANTS_INVALID: '" + owner + "'.");
            }
        }
        return new ArrayList<>(variants);
    }

    /** The compiled outcome port's declared classifications, copied verbatim. */
    private static Map<String, Object> declaredClassifications(String owner, Object value) {
        if (!(value instanceof Map<?, ?> classifications)) {
            throw new IllegalArgumentException("EXECUTION_GRAPH_CAPTURED_OUTCOME_CLASSIFICATIONS_INVALID: '" + owner + "'.");
        }
        Map<String, Object> copy = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : classifications.entrySet()) {
            if (!(entry.getValue() instanceof String text) || text.isEmpty()) {
                throw new IllegalArgumentException("EXECUTION_GRAPH_CAPTURED_OUTCOME_CLASSIFICATIONS_INVALID: '" + owner + "'.");
            }
            copy.put(String.valueOf(entry.getKey()), text);
        }
        return copy;
    }

    private static Map<String, Object> endpoint(String owner, String member, Object value) {
        Map<String, Object> source = requiredMapping(owner, member, value);
        Map<String, Object> endpoint = new LinkedHashMap<>();
        endpoint.put("cellId", required(owner, member + ".cellId", source.get("cellId")));
        endpoint.put("portId", required(owner, member + ".portId", source.get("portId")));
        return endpoint;
    }

    private static IllegalArgumentException missing(String owner, String member) {
        return new IllegalArgumentException("EXECUTION_GRAPH_CAPTURED_MEMBER_MISSING:" + owner + ":" + member);
    }

    private static Object required(String owner, String member, Object value) {
        if (value == null) throw missing(owner, member);
        return value;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> requiredMapping(String owner, String member, Object value) {
        if (!(value instanceof Map<?, ?>)) throw missing(owner, member);
        return (Map<String, Object>) value;
    }
}
