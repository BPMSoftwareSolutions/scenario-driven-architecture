package scenario.kernel.platform;

import scenario.kernel.adapters.JsonDocuments;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

public final class GraphNormalizer {
    private static final String COLLATION_ORDER =
        "_-,;:!?.'\"()[]{}@*/\\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ";
    private static final Map<Character, Integer> COLLATION_RANKS = new java.util.HashMap<>();

    static {
        for (int index = 0; index < COLLATION_ORDER.length(); index++) {
            COLLATION_RANKS.put(COLLATION_ORDER.charAt(index), index);
        }
        COLLATION_RANKS.put(' ', -1);
    }

    private GraphNormalizer() {}

    public static Comparator<String> collation() {
        return GraphNormalizer::compareCollated;
    }

    private static int compareCollated(String left, String right) {
        int length = Math.min(left.length(), right.length());
        for (int index = 0; index < length; index++) {
            int leftRank = rank(left.charAt(index));
            int rightRank = rank(right.charAt(index));
            if (leftRank != rightRank) return Integer.compare(leftRank, rightRank);
        }
        return Integer.compare(left.length(), right.length());
    }

    private static int rank(char character) {
        Integer rank = COLLATION_RANKS.get(character);
        return rank != null ? rank : character + 1000;
    }

    public static String sha256(Object value) {
        try {
            byte[] bytes = MessageDigest.getInstance("SHA-256")
                .digest(JsonDocuments.canonicalize(value).getBytes(StandardCharsets.UTF_8));
            StringBuilder result = new StringBuilder("sha256:");
            for (byte item : bytes) result.append(String.format("%02x", item));
            return result.toString();
        } catch (NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    public static Map<String, Object> normalizeGraph(Map<String, Object> graph) {
        Map<String, Object> normalized = new LinkedHashMap<>(graph);
        Map<String, Object> authority = new LinkedHashMap<>(object(graph.get("authority")));
        authority.put("sourceRefs", sorted(strings(authority.get("sourceRefs"))));
        normalized.put("authority", authority);

        List<Map<String, Object>> cells = new ArrayList<>();
        for (Object item : list(graph.get("cells"))) {
            Map<String, Object> cell = new LinkedHashMap<>(object(item));
            cell.put("sourcePointers", sorted(strings(cell.get("sourcePointers"))));
            cell.put("sourceAuthorityDigests", sorted(strings(cell.get("sourceAuthorityDigests"))));
            Object encodedOutcome = cell.get("outcome");
            if (encodedOutcome instanceof Map<?, ?> outcome && outcome.get("variants") != null) {
                Map<String, Object> normalizedOutcome = new LinkedHashMap<>(object(encodedOutcome));
                normalizedOutcome.put("variants", sorted(strings(outcome.get("variants"))));
                cell.put("outcome", normalizedOutcome);
            }
            cells.add(cell);
        }
        cells.sort(Comparator.comparing(cell -> text(cell.get("cellId")), collation()));
        normalized.put("cells", cells);

        List<Map<String, Object>> edges = new ArrayList<>();
        for (Object item : list(graph.get("edges"))) {
            Map<String, Object> edge = new LinkedHashMap<>(object(item));
            edge.put("sourcePointers", sorted(strings(edge.get("sourcePointers"))));
            edges.add(edge);
        }
        edges.sort(Comparator.comparing(edge -> text(edge.get("edgeId")), collation()));
        normalized.put("edges", edges);

        List<Map<String, Object>> decompositions = new ArrayList<>();
        for (Object item : list(graph.get("decompositions"))) {
            Map<String, Object> decomposition = new LinkedHashMap<>(object(item));
            decomposition.put("entryCellIds", sorted(strings(decomposition.get("entryCellIds"))));
            decomposition.put("exitCellIds", sorted(strings(decomposition.get("exitCellIds"))));
            decompositions.add(decomposition);
        }
        decompositions.sort(Comparator.comparing(item -> text(item.get("parentCellId")), collation()));
        normalized.put("decompositions", decompositions);

        List<Map<String, Object>> edgeGroups = new ArrayList<>();
        for (Object item : list(graph.get("edgeGroups"))) {
            Map<String, Object> group = new LinkedHashMap<>(object(item));
            group.put("edgeIds", sorted(strings(group.get("edgeIds"))));
            if (group.get("requiredSlotIds") != null) {
                group.put("requiredSlotIds", sorted(strings(group.get("requiredSlotIds"))));
            }
            edgeGroups.add(group);
        }
        edgeGroups.sort(Comparator.comparing(group -> text(group.get("groupId")), collation()));
        normalized.put("edgeGroups", edgeGroups);

        List<Map<String, Object>> recurrenceAuthorities = new ArrayList<>();
        for (Object item : list(graph.get("recurrenceAuthorities"))) {
            recurrenceAuthorities.add(object(item));
        }
        recurrenceAuthorities.sort(Comparator.comparing(item -> text(item.get("recurrenceAuthorityId")), collation()));
        normalized.put("recurrenceAuthorities", recurrenceAuthorities);

        List<Map<String, Object>> requiredProviderSlots = new ArrayList<>();
        for (Object item : list(graph.get("requiredProviderSlots"))) {
            Map<String, Object> slot = new LinkedHashMap<>(object(item));
            slot.put("profileConstraints", sorted(strings(slot.get("profileConstraints"))));
            requiredProviderSlots.add(slot);
        }
        requiredProviderSlots.sort(Comparator.comparing(slot -> text(slot.get("slotId")), collation()));
        normalized.put("requiredProviderSlots", requiredProviderSlots);

        return normalized;
    }

    public static String canonicalGraphDigest(Map<String, Object> graph) {
        return sha256(normalizeGraph(graph));
    }

    public static Map<String, Object> normalizeOverlay(Map<String, Object> overlay) {
        Map<String, Object> normalized = new LinkedHashMap<>(overlay);
        normalized.put("providerBindings", sortedBy(list(overlay.get("providerBindings")), "slotId"));
        normalized.put("physicalCells", sortedBy(list(overlay.get("physicalCells")), "cellId"));
        normalized.put("physicalEdges", sortedBy(list(overlay.get("physicalEdges")), "edgeId"));
        return normalized;
    }

    public static String realizedGraphDigest(Map<String, Object> graph, Map<String, Object> overlay) {
        Map<String, Object> value = new LinkedHashMap<>();
        value.put("canonicalGraphDigest", canonicalGraphDigest(graph));
        value.put("overlay", normalizeOverlay(overlay));
        return sha256(value);
    }

    private static List<Map<String, Object>> sortedBy(List<Map<String, Object>> values, String key) {
        List<Map<String, Object>> copy = new ArrayList<>(values);
        copy.sort(Comparator.comparing(item -> text(item.get(key)), collation()));
        return copy;
    }

    private static List<String> sorted(List<String> values) {
        List<String> copy = new ArrayList<>(values);
        copy.sort(Comparator.naturalOrder());
        return copy;
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Map<String, Object>> list(Object value) {
        return (List<Map<String, Object>>) value;
    }

    private static List<String> strings(Object value) {
        List<String> result = new ArrayList<>();
        if (value instanceof List<?> values) for (Object item : values) result.add(String.valueOf(item));
        return result;
    }

    private static String text(Object value) {
        return value == null ? "" : String.valueOf(value);
    }
}
