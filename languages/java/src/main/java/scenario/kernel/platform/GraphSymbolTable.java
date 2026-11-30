package scenario.kernel.platform;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * The graph-local symbol table of one pinned canonical graph.
 *
 * <p>{@code graph-symbol-table.v1} (kernel/schemas/graph-symbol-table.v1.schema.json)
 * gives each graph-minted identity a 0-based index inside a typed table (cells,
 * edges, ports, groups). The table is derived from the public projection
 * ({@code execution-graph-captured.v1}) under the pinned canonicalGraphDigest,
 * and an index is meaningful only together with that digest.
 *
 * <p>This resolves the schema's {@code #/$defs/derivation} rule natively. It
 * reads only identity members, runs the declared checks in order and refuses on
 * the first failure with {@link IllegalArgumentException} carrying the declared
 * message. Each table is re-sorted explicitly in UTF-16 code-unit order: the
 * projection's arrival (collation) order is never the index order.
 * {@code tableDigest} is the kernel's existing canonical-graph {@code sha256}
 * ({@link GraphNormalizer#sha256}); no new canonicalizer is introduced.
 */
public final class GraphSymbolTable {
    private static final String OBSERVATION_TYPE = "execution-graph-captured.v1";
    private static final Pattern DIGEST = Pattern.compile("sha256:[a-f0-9]{64}");
    private static final Pattern IDENTITY = Pattern.compile("[a-z0-9][A-Za-z0-9._:\\-]*");
    private static final List<String> DIRECTIONS = List.of("input", "outcome");
    private static final List<String> ENDPOINTS = List.of("from", "to");

    public static final String PROJECTION_INVALID = "GRAPH_SYMBOL_TABLE_PROJECTION_INVALID";
    public static final String DIGEST_MISSING = "GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISSING";
    public static final String DIGEST_MISMATCH = "GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISMATCH";
    public static final String OUTSIDE_ALPHABET = "GRAPH_SYMBOL_TABLE_IDENTITY_OUTSIDE_ALPHABET";
    public static final String DUPLICATE = "GRAPH_SYMBOL_TABLE_IDENTITY_DUPLICATE";
    public static final String ENDPOINT_UNDECLARED = "GRAPH_SYMBOL_TABLE_ENDPOINT_UNDECLARED";

    private GraphSymbolTable() {}

    /** Derives {@code {"table": ..., "tableDigest": ...}} or refuses with {@link IllegalArgumentException}. */
    public static Map<String, Object> derive(Object projection, Object canonicalGraphDigest) {
        Map<String, Object> record = mapping(projection, "projection");
        Shape shape = checkShape(record);
        String pin = checkPin(record, canonicalGraphDigest);

        List<String> cellArrival = new ArrayList<>();
        for (Map<String, Object> cell : shape.cells()) cellArrival.add((String) cell.get("cellId"));
        List<String> edgeArrival = new ArrayList<>();
        for (Map<String, Object> edge : shape.edges()) edgeArrival.add((String) edge.get("edgeId"));
        List<String> portArrival = new ArrayList<>();
        for (Map<String, Object> cell : shape.cells()) {
            for (String direction : DIRECTIONS) portArrival.add(portId(cell, direction));
        }
        List<String> groupArrival = new ArrayList<>();
        for (Map<String, Object> edge : shape.edges()) {
            if (edge.get("groupId") != null) groupArrival.add((String) edge.get("groupId"));
        }
        List<String> cellIds = identities("cells", cellArrival, false);
        List<String> edgeIds = identities("edges", edgeArrival, false);
        List<String> portIds = identities("ports", portArrival, false);
        List<String> groupIds = identities("groups", groupArrival, true);

        // Step 4: an endpoint is a reference to a declared port of a declared
        // cell. No index is ever invented for an undeclared value (law 3).
        Map<String, Set<String>> declaredPorts = new HashMap<>();
        for (Map<String, Object> cell : shape.cells()) {
            Set<String> ports = new HashSet<>();
            for (String direction : DIRECTIONS) ports.add(portId(cell, direction));
            declaredPorts.put((String) cell.get("cellId"), ports);
        }
        for (Map<String, Object> edge : shape.edges()) {
            for (String side : ENDPOINTS) {
                Map<String, Object> endpoint = cast(edge.get(side));
                Set<String> ports = declaredPorts.get((String) endpoint.get("cellId"));
                if (ports == null || !ports.contains((String) endpoint.get("portId"))) {
                    throw new IllegalArgumentException(ENDPOINT_UNDECLARED + ":" + edge.get("edgeId") + ":" + side);
                }
            }
        }

        // Step 5: sort each typed table explicitly, pin it, digest it.
        Map<String, Object> table = new LinkedHashMap<>();
        table.put("canonicalGraphDigest", pin);
        table.put("cells", identityOrder(cellIds));
        table.put("edges", identityOrder(edgeIds));
        table.put("ports", identityOrder(portIds));
        table.put("groups", identityOrder(groupIds));
        Map<String, Object> derived = new LinkedHashMap<>();
        derived.put("table", table);
        derived.put("tableDigest", GraphNormalizer.sha256(table));
        return derived;
    }

    private record Shape(List<Map<String, Object>> cells, List<Map<String, Object>> edges) {}

    /**
     * Step 1: the projection is a derivable execution-graph-captured.v1 record.
     * The first failing member, in the declared check order, is named.
     */
    private static Shape checkShape(Map<String, Object> record) {
        if (!OBSERVATION_TYPE.equals(record.get("observationType"))) throw invalid("observationType");
        if (!(record.get("cells") instanceof List<?> cells)) throw invalid("cells");
        if (!(record.get("edges") instanceof List<?> edges)) throw invalid("edges");
        List<Map<String, Object>> cellRecords = new ArrayList<>();
        for (int index = 0; index < cells.size(); index++) {
            String owner = "cells/" + index;
            Map<String, Object> cell = mapping(cells.get(index), owner);
            string(cell.get("cellId"), owner + "/cellId");
            Map<String, Object> ports = mapping(cell.get("ports"), owner + "/ports");
            for (String direction : DIRECTIONS) {
                Map<String, Object> port = mapping(ports.get(direction), owner + "/ports/" + direction);
                string(port.get("portId"), owner + "/ports/" + direction + "/portId");
            }
            cellRecords.add(cell);
        }
        List<Map<String, Object>> edgeRecords = new ArrayList<>();
        for (int index = 0; index < edges.size(); index++) {
            String owner = "edges/" + index;
            Map<String, Object> edge = mapping(edges.get(index), owner);
            string(edge.get("edgeId"), owner + "/edgeId");
            for (String side : ENDPOINTS) {
                Map<String, Object> endpoint = mapping(edge.get(side), owner + "/" + side);
                string(endpoint.get("cellId"), owner + "/" + side + "/cellId");
                string(endpoint.get("portId"), owner + "/" + side + "/portId");
            }
            if (edge.get("groupId") != null) string(edge.get("groupId"), owner + "/groupId");
            edgeRecords.add(edge);
        }
        return new Shape(cellRecords, edgeRecords);
    }

    /**
     * Step 2: the pin and the projection's own digest are digests, and equal.
     * The derivation never recomputes a canonical graph digest.
     */
    private static String checkPin(Map<String, Object> record, Object canonicalGraphDigest) {
        if (!(canonicalGraphDigest instanceof String pin) || !DIGEST.matcher(pin).matches()) {
            throw new IllegalArgumentException(DIGEST_MISSING + ":pinned");
        }
        if (!(record.get("canonicalGraphDigest") instanceof String carried) || !DIGEST.matcher(carried).matches()) {
            throw new IllegalArgumentException(DIGEST_MISSING + ":projection");
        }
        if (!carried.equals(pin)) throw new IllegalArgumentException(DIGEST_MISMATCH);
        return pin;
    }

    /**
     * Step 3: every identity is inside the projectionId alphabet. A second
     * occurrence refuses (cells, edges, ports) or is skipped (group links).
     */
    private static List<String> identities(String table, List<String> arrival, boolean dedupe) {
        Set<String> seen = new HashSet<>();
        List<String> identities = new ArrayList<>();
        for (String identity : arrival) {
            if (!IDENTITY.matcher(identity).matches()) {
                throw new IllegalArgumentException(OUTSIDE_ALPHABET + ":" + table + ":" + identity);
            }
            if (!seen.add(identity)) {
                if (dedupe) continue;
                throw new IllegalArgumentException(DUPLICATE + ":" + table + ":" + identity);
            }
            identities.add(identity);
        }
        return identities;
    }

    /**
     * UTF-16 code-unit order of the identity string ({@link String#compareTo}):
     * never collation and never arrival order.
     */
    private static List<String> identityOrder(List<String> identities) {
        List<String> ordered = new ArrayList<>(identities);
        ordered.sort(String::compareTo);
        return ordered;
    }

    private static String portId(Map<String, Object> cell, String direction) {
        Map<String, Object> ports = cast(cell.get("ports"));
        return (String) cast(ports.get(direction)).get("portId");
    }

    private static IllegalArgumentException invalid(String member) {
        return new IllegalArgumentException(PROJECTION_INVALID + ":" + member);
    }

    private static Map<String, Object> mapping(Object value, String member) {
        if (!(value instanceof Map<?, ?>)) throw invalid(member);
        return cast(value);
    }

    private static String string(Object value, String member) {
        if (!(value instanceof String text)) throw invalid(member);
        return text;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> cast(Object value) {
        return (Map<String, Object>) value;
    }
}
