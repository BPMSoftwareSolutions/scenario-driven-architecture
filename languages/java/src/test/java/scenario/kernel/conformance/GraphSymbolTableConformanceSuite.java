package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.zip.GZIPInputStream;
import scenario.kernel.adapters.CompiledPlanCache;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.platform.ExecutionGraphCaptured;
import scenario.kernel.platform.GraphNormalizer;
import scenario.kernel.platform.GraphSymbolTable;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;

/**
 * Graph symbol table: one pinned canonical graph, one table, one tableDigest.
 *
 * <p>The shared vector {@code conformance/execution-graph/graph-symbol-table.v1.json}
 * drives this suite, against the rule declared in
 * {@code kernel/schemas/graph-symbol-table.v1.schema.json#/$defs/derivation}.
 * Each positive vector obtains its projection by {@code source.kind}:
 * <ul>
 * <li>inline: {@code inlineProjections};</li>
 * <li>corpus: the equity corpus's canonical graph, checked against its pin and
 * its recomputed canonical digest, then projected by the captured builder;</li>
 * <li>compiled: the declared fixture compiled at the Java compilation-provider
 * boundary (the invocation input threaded as the sibling {@code input} member
 * the carrier threads), then projected by the captured builder; the case
 * names say "compiler boundary". The same vectors are replayed through the
 * boot's declared compile-only stop by {@link BootCompileConformanceSuite}.</li>
 * </ul>
 * Every refusal vector is raised as {@link IllegalArgumentException} with the
 * declared message. The vectors name node, python and csharp as targets; Java
 * replays every vector those obligation targets replay.
 */
public final class GraphSymbolTableConformanceSuite {
    private static final String VECTOR_PATH = "conformance/execution-graph/graph-symbol-table.v1.json";
    private static final String CONFORMANCE_TYPE = "graph-symbol-table-conformance.v1";
    private static final List<String> TABLES = List.of("cells", "edges", "ports", "groups");
    private static final List<String> DIRECTIONS = List.of("input", "outcome");
    private static final List<String> OBLIGATION_TARGETS = List.of("node", "python", "csharp");

    private GraphSymbolTableConformanceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("GRAPH SYMBOL TABLE");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) {
        Map<String, Object> vector;
        try {
            vector = Conformance.corpus(VECTOR_PATH, CONFORMANCE_TYPE);
        } catch (Exception error) {
            suite.run("graph symbol table vector loads", () -> { throw error; });
            return;
        }
        Map<String, Object> inline = object(vector.get("inlineProjections"));
        Map<String, Object> fixtureRefs = object(vector.get("fixtureRefs"));
        Map<String, Object> corpora = new HashMap<>();
        for (Object item : array(vector.get("vectors"))) {
            Map<String, Object> entry = object(item);
            if (!targeted(entry)) continue;
            Map<String, Object> source = object(entry.get("source"));
            String label = "compiled".equals(source.get("kind")) ? " (compiler boundary)" : "";
            suite.run("derives:" + entry.get("vectorId") + label, () -> derives(entry, inline, fixtureRefs, corpora));
        }
        for (Object item : array(vector.get("refusals"))) {
            Map<String, Object> refusal = object(item);
            if (!targeted(refusal)) continue;
            suite.run("refuses:" + refusal.get("vectorId"), () -> refuses(refusal, inline));
        }
        suite.run("the table digest is the kernel's canonical sha256 of the table", () -> {
            Map<String, Object> projection = object(copy(inline.get("pair")));
            Map<String, Object> derived = GraphSymbolTable.derive(projection, projection.get("canonicalGraphDigest"));
            assertEquals(GraphNormalizer.sha256(derived.get("table")), derived.get("tableDigest"), "tableDigest");
        });
        suite.run("the derivation does not mutate its projection", () -> {
            Map<String, Object> projection = object(copy(inline.get("typedMinimal")));
            Object original = copy(projection);
            GraphSymbolTable.derive(projection, projection.get("canonicalGraphDigest"));
            assertJson(original, projection, "projection");
        });
    }

    static boolean targeted(Map<String, Object> entry) {
        List<Object> targets = array(entry.get("targets"));
        for (String target : OBLIGATION_TARGETS) if (!targets.contains(target)) return false;
        return true;
    }

    private static void derives(Map<String, Object> entry, Map<String, Object> inline, Map<String, Object> fixtureRefs,
        Map<String, Object> corpora) throws Exception {
        Map<String, Object> expected = object(entry.get("expected"));
        String pin = string(expected.get("canonicalGraphDigest"));
        List<Map<String, Object>> projections = projections(entry, pin, inline, fixtureRefs, corpora);
        check(!projections.isEmpty(), "at least one projection");
        Set<Object> digests = new LinkedHashSet<>();
        for (Map<String, Object> projection : projections) {
            Map<String, Object> derived = GraphSymbolTable.derive(projection, pin);
            assertDerived(projection, derived, expected);
            digests.add(derived.get("tableDigest"));
        }
        // One pinned graph: every invocation input gives exactly one distinct tableDigest.
        assertJson(List.of(expected.get("tableDigest")), new ArrayList<>(digests), "distinct tableDigests");
    }

    private static List<Map<String, Object>> projections(Map<String, Object> entry, String pin, Map<String, Object> inline,
        Map<String, Object> fixtureRefs, Map<String, Object> corpora) throws Exception {
        Map<String, Object> source = object(entry.get("source"));
        String kind = string(source.get("kind"));
        switch (kind) {
            case "inline" -> {
                return List.of(object(copy(inline.get(string(source.get("projectionRef"))))));
            }
            case "corpus" -> {
                Map<String, Object> document = object(corpora.computeIfAbsent(string(source.get("fixture")),
                    fixture -> gunzip(string(fixtureRefs.get(fixture)))));
                Object carried = at(document, string(source.get("canonicalGraphDigestPath")));
                Map<String, Object> graph = object(at(document, string(source.get("graphPath"))));
                assertEquals(pin, carried, "the corpus pin");
                assertEquals(pin, GraphNormalizer.canonicalGraphDigest(graph), "the recomputed canonical digest");
                return List.of(ExecutionGraphCaptured.record(graph, carried));
            }
            case "compiled" -> {
                Map<String, Object> fixture = object(Conformance.json(string(fixtureRefs.get(string(source.get("fixture"))))));
                List<Object> inputs = source.get("invocationInputs") instanceof List<?> declared
                    ? new ArrayList<>(declared) : new ArrayList<>(java.util.Collections.singletonList(null));
                List<Map<String, Object>> projections = new ArrayList<>();
                for (Object invocationInput : inputs) {
                    Map<String, Object> sources = object(copy(fixture.get("sources")));
                    if (invocationInput != null) sources.put("input", copy(invocationInput));
                    Map<String, Object> compiled = SemanticExecutionGraphCompilationProvider.compileThrough(
                        new CompiledPlanCache(0), sources);
                    projections.add(ExecutionGraphCaptured.record(compiled.get("canonicalGraph"), compiled.get("canonicalGraphDigest")));
                }
                return projections;
            }
            default -> throw new AssertionError("UNKNOWN_SOURCE_KIND:" + kind);
        }
    }

    private static Object gunzip(String relative) {
        try (GZIPInputStream input = new GZIPInputStream(new ByteArrayInputStream(Conformance.bytes(relative)))) {
            return JsonDocuments.parse(new String(input.readAllBytes(), StandardCharsets.UTF_8));
        } catch (Exception error) {
            throw new IllegalStateException("cannot read " + relative, error);
        }
    }

    private static Object at(Object document, String path) {
        Object value = document;
        for (String member : path.split("\\.")) value = object(value).get(member);
        return value;
    }

    /**
     * Arrival order per table, as schema #/$defs/derivation step 3 declares it:
     * cells and edges as listed, ports cell by cell (input before outcome), and
     * groups edge by edge with repeated links skipped.
     */
    private static Map<String, List<Object>> arrival(Map<String, Object> projection) {
        List<Object> cells = new ArrayList<>();
        List<Object> ports = new ArrayList<>();
        for (Object item : array(projection.get("cells"))) {
            Map<String, Object> cell = object(item);
            cells.add(cell.get("cellId"));
            for (String direction : DIRECTIONS) ports.add(object(object(cell.get("ports")).get(direction)).get("portId"));
        }
        List<Object> edges = new ArrayList<>();
        List<Object> groups = new ArrayList<>();
        for (Object item : array(projection.get("edges"))) {
            Map<String, Object> edge = object(item);
            edges.add(edge.get("edgeId"));
            Object groupId = edge.get("groupId");
            if (groupId != null && !groups.contains(groupId)) groups.add(groupId);
        }
        Map<String, List<Object>> arrival = new LinkedHashMap<>();
        arrival.put("cells", cells);
        arrival.put("edges", edges);
        arrival.put("ports", ports);
        arrival.put("groups", groups);
        return arrival;
    }

    static void assertDerived(Map<String, Object> projection, Map<String, Object> derived, Map<String, Object> expected) {
        Map<String, Object> table = object(derived.get("table"));
        assertJson(List.of("table", "tableDigest"), new ArrayList<>(derived.keySet()), "derived members");
        assertEquals(expected.get("tableDigest"), derived.get("tableDigest"), "tableDigest");
        assertEquals(expected.get("canonicalGraphDigest"), table.get("canonicalGraphDigest"), "table canonicalGraphDigest");
        Map<String, Object> counts = new LinkedHashMap<>();
        for (String name : TABLES) counts.put(name, array(table.get(name)).size());
        assertJson(expected.get("counts"), counts, "counts");
        if (expected.containsKey("table")) assertJson(expected.get("table"), table, "table");

        if (expected.get("index") instanceof List<?> assertions) {
            for (Object item : assertions) {
                Map<String, Object> assertion = object(item);
                List<Object> named = array(table.get(string(assertion.get("table"))));
                assertEquals(assertion.get("identity"), named.get(((Number) assertion.get("index")).intValue()),
                    "index " + assertion.get("table") + "/" + assertion.get("index"));
            }
        }

        Map<String, Map<String, Object>> cells = new HashMap<>();
        for (Object item : array(projection.get("cells"))) cells.put(string(object(item).get("cellId")), object(item));
        if (expected.get("ports") instanceof List<?> ports) {
            for (Object item : ports) {
                Map<String, Object> port = object(item);
                assertEquals(port.get("cellId"), array(table.get("cells")).get(((Number) port.get("cellIndex")).intValue()), "port cell index");
                assertEquals(port.get("portId"), array(table.get("ports")).get(((Number) port.get("portIndex")).intValue()), "port index");
                Map<String, Object> cell = cells.get(string(port.get("cellId")));
                assertEquals(port.get("portId"), object(object(cell.get("ports")).get(string(port.get("direction")))).get("portId"),
                    "declared port");
            }
        }

        Map<String, Map<String, Object>> edges = new HashMap<>();
        for (Object item : array(projection.get("edges"))) edges.put(string(object(item).get("edgeId")), object(item));
        if (expected.get("groupLinks") instanceof List<?> links) {
            for (Object item : links) {
                Map<String, Object> link = object(item);
                assertEquals(link.get("edgeId"), array(table.get("edges")).get(((Number) link.get("edgeIndex")).intValue()), "edge index");
                assertEquals(link.get("groupId"), array(table.get("groups")).get(((Number) link.get("groupIndex")).intValue()), "group index");
                assertEquals(link.get("groupId"), edges.get(string(link.get("edgeId"))).get("groupId"), "declared group link");
            }
        }

        Map<String, List<Object>> arrival = arrival(projection);
        if (expected.containsKey("positionsDiffering")) {
            Map<String, Object> differing = new LinkedHashMap<>();
            for (String name : TABLES) {
                List<Object> ordered = array(table.get(name));
                int count = 0;
                for (int position = 0; position < arrival.get(name).size(); position++) {
                    if (!ordered.get(position).equals(arrival.get(name).get(position))) count++;
                }
                differing.put(name, count);
            }
            assertJson(expected.get("positionsDiffering"), differing, "positionsDiffering");
        }
        if (expected.get("arrivalDifferences") instanceof List<?> differences) {
            for (Object item : differences) {
                Map<String, Object> difference = object(item);
                String name = string(difference.get("table"));
                assertEquals(difference.get("identity"), arrival.get(name).get(((Number) difference.get("arrivalIndex")).intValue()),
                    "arrival " + name);
                assertEquals(difference.get("identity"), array(table.get(name)).get(((Number) difference.get("tableIndex")).intValue()),
                    "table " + name);
            }
        }
    }

    private static void refuses(Map<String, Object> refusal, Map<String, Object> inline) {
        Map<String, Object> input = object(refusal.get("input"));
        Map<String, Object> expected = object(refusal.get("expected"));
        Object projection = copy(inline.get(string(input.get("projectionRef"))));
        IllegalArgumentException caught = expectThrows(IllegalArgumentException.class,
            () -> GraphSymbolTable.derive(projection, input.get("canonicalGraphDigest")), String.valueOf(refusal.get("vectorId")));
        assertEquals(expected.get("message"), caught.getMessage(), "message");
        check(caught.getMessage().startsWith(string(expected.get("code"))), "message starts with the code");
    }
}
