package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.CompiledPlanCache;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.platform.SemanticExecutionGraphCompilationProvider;

/**
 * Canonical graph host invariance at the Java compilation-provider boundary.
 *
 * <p>The shared vector {@code conformance/execution-graph/canonical-graph-host-invariance.v1.json}
 * declares that one declaration compiles to one canonical digest on every host.
 * Its seam asks each language to drive its kernel boot (the declared
 * compile-only stop of the command carrier, over a capability-authority read)
 * with each host environment set. This suite replays every outcome the vector
 * declares at the compilation-provider boundary the boot's compile port calls
 * (compilationSources, the same boundary run-declared-graph uses), threading the
 * invocation input as the sibling {@code input} member the carrier threads; the
 * case names say "compiler boundary". {@link BootCompileConformanceSuite} drives
 * the same outcomes through the boot's declared compile-only stop. The host axis:
 * the Java kernel reads no environment, so the canonical bytes are checked to
 * carry no value of any declared host environment or locator binding.
 */
public final class CanonicalGraphHostInvarianceSuite {
    private static final String VECTOR_PATH = "conformance/execution-graph/canonical-graph-host-invariance.v1.json";
    private static final String INPUT_CONTRACT = "hello-world-request.v1";

    private CanonicalGraphHostInvarianceSuite() {}

    public static void main(String[] args) {
        Conformance suite = new Conformance("CANONICAL GRAPH HOST INVARIANCE");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) {
        Map<String, Object> document;
        try {
            document = object(Conformance.json(VECTOR_PATH));
        } catch (Exception error) {
            suite.run("host invariance vector loads", () -> { throw error; });
            return;
        }
        Map<String, Object> fixtureRefs = object(document.get("fixtureRefs"));
        List<Map<String, Object>> hosts = new ArrayList<>();
        for (Object host : array(document.get("hostEnvironments"))) hosts.add(object(host));

        suite.run("compiler boundary: declared-locator-one-digest", () -> {
            Map<String, Object> outcome = object(vector(document, "declared-locator-one-digest").get("outcome"));
            Map<String, Object> compiled = compile(fixture(fixtureRefs, "hostLocator"), null);
            Map<String, Object> graph = object(compiled.get("canonicalGraph"));
            assertEquals(outcome.get("canonicalGraphDigest"), compiled.get("canonicalGraphDigest"), "canonicalGraphDigest");
            assertEquals(((Number) outcome.get("cellCount")).intValue(), array(graph.get("cells")).size(), "cellCount");
            assertEquals(((Number) outcome.get("edgeCount")).intValue(), array(graph.get("edges")).size(), "edgeCount");
            assertEquals(outcome.get("authorityDigest"), object(graph.get("authority")).get("authorityDigest"), "authorityDigest");
            Map<String, Object> declared = object(outcome.get("declaredLocatorsPreserved"));
            for (Object cellId : array(declared.get("cellIds"))) {
                Map<String, Object> cell = cell(graph, string(cellId));
                Map<String, Object> configuration = object(object(object(object(cell.get("execution"))
                    .get("configuration")).get("binding")).get("configuration"));
                assertEquals(declared.get("storeLocator"), configuration.get("storeLocator"), cellId + " storeLocator");
                List<Object> locators = new ArrayList<>();
                for (Object authority : array(configuration.get("credentialAuthorities"))) {
                    locators.add(object(authority).get("storeLocator"));
                }
                assertJson(declared.get("credentialAuthorities[].storeLocator"), locators, cellId + " credential authorities");
            }
        });

        for (Map<String, Object> host : hosts) {
            suite.run("compiler boundary: canonical bytes carry no value of host " + host.get("hostId"), () -> {
                Map<String, Object> compiled = compile(fixture(fixtureRefs, "hostLocator"), null);
                String canonical = JsonDocuments.canonicalize(compiled.get("canonicalGraph"));
                for (Object value : object(host.get("environment")).values()) {
                    check(!canonical.contains(string(value)), "host environment value " + value + " entered the canonical bytes");
                }
                Map<String, Object> bindings = object(object(host.get("bootConfiguration")).get("credentialVaultLocatorBindings"));
                for (Object value : bindings.values()) {
                    check(!canonical.contains(string(value)), "locator binding " + value + " entered the canonical bytes");
                }
            });
        }

        suite.run("compiler boundary: entity-order-is-host-independent", () -> {
            Map<String, Object> outcome = object(vector(document, "entity-order-is-host-independent").get("outcome"));
            Map<String, Object> compiled = compile(fixture(fixtureRefs, "hostLocator"), null);
            Map<String, Object> graph = object(compiled.get("canonicalGraph"));
            assertEquals(object(vector(document, "declared-locator-one-digest").get("outcome")).get("canonicalGraphDigest"),
                compiled.get("canonicalGraphDigest"), "canonicalGraphDigest");
            assertJson(outcome.get("cellOrder"), ids(graph.get("cells"), "cellId"), "cellOrder");
            assertJson(outcome.get("edgeOrder"), ids(graph.get("edges"), "edgeId"), "edgeOrder");
        });

        suite.run("compiler boundary: string-arrays-are-ordinal", () -> {
            Map<String, Object> outcome = object(vector(document, "string-arrays-are-ordinal").get("outcome"));
            Map<String, Object> compiled = compile(fixture(fixtureRefs, "stringOrder"), null);
            Map<String, Object> graph = object(compiled.get("canonicalGraph"));
            assertEquals(outcome.get("canonicalGraphDigest"), compiled.get("canonicalGraphDigest"), "canonicalGraphDigest");
            assertEquals(((Number) outcome.get("cellCount")).intValue(), array(graph.get("cells")).size(), "cellCount");
            assertEquals(((Number) outcome.get("edgeCount")).intValue(), array(graph.get("edges")).size(), "edgeCount");
            Map<String, Object> mechanic = cell(graph, "cell:mechanic:root.exchange");
            assertJson(outcome.get("variantOrder"), object(mechanic.get("outcome")).get("variants"), "variantOrder");
        });

        suite.run("compiler boundary: capability-shaped-source-forgets-the-invocation-input", () -> {
            Map<String, Object> vector = vector(document, "capability-shaped-source-forgets-the-invocation-input");
            Map<String, Object> outcome = object(vector.get("outcome"));
            Map<String, Object> fixture = fixture(fixtureRefs, "capabilityShaped");
            List<Object> observations = new ArrayList<>();
            for (Object invocationInput : array(vector.get("invocationInputs"))) {
                Map<String, Object> compiled = compile(fixture, invocationInput);
                assertJson(invocationInput, compiled.get("input"), "the invocation input is threaded verbatim");
                Map<String, Object> observation = new LinkedHashMap<>();
                observation.put("authorityDigest", object(object(compiled.get("canonicalGraph")).get("authority")).get("authorityDigest"));
                observation.put("canonicalGraphDigest", compiled.get("canonicalGraphDigest"));
                observations.add(observation);
            }
            Map<String, Object> expected = new LinkedHashMap<>();
            expected.put("authorityDigest", outcome.get("authorityDigest"));
            expected.put("canonicalGraphDigest", outcome.get("canonicalGraphDigest"));
            assertJson(List.of(expected, expected), observations, "one authorityDigest and one canonicalGraphDigest");
        });

        suite.run("compiler boundary: compile-only does not admit the invocation input (U13b)", () -> {
            Map<String, Object> fixture = inputContractFixture(fixture(fixtureRefs, "capabilityShaped"));
            Object expectedDigest = compile(fixture, null).get("canonicalGraphDigest");
            Map<String, Object> wrongMember = new LinkedHashMap<>();
            wrongMember.put("nome", "Sidney");
            Map<String, Object> declaredMember = new LinkedHashMap<>();
            declaredMember.put("name", "Sidney");
            for (Object invocationInput : List.of(new LinkedHashMap<String, Object>(), wrongMember, declaredMember)) {
                Map<String, Object> compiled = compile(fixture, invocationInput);
                assertEquals(expectedDigest, compiled.get("canonicalGraphDigest"), "canonicalGraphDigest");
                assertJson(invocationInput, compiled.get("input"), "the parsed value is threaded verbatim");
            }
        });
    }

    private static Map<String, Object> compile(Map<String, Object> fixture, Object invocationInput) {
        Map<String, Object> sources = object(copy(fixture.get("sources")));
        if (invocationInput != null) sources.put("input", copy(invocationInput));
        return SemanticExecutionGraphCompilationProvider.compileThrough(new CompiledPlanCache(0), sources);
    }

    private static Map<String, Object> fixture(Map<String, Object> fixtureRefs, String name) throws Exception {
        return object(Conformance.json(string(fixtureRefs.get(name))));
    }

    private static Map<String, Object> vector(Map<String, Object> document, String vectorId) {
        for (Object item : array(document.get("vectors"))) {
            Map<String, Object> vector = object(item);
            if (vectorId.equals(vector.get("vectorId"))) return vector;
        }
        throw new AssertionError("VECTOR_NOT_FOUND:" + vectorId);
    }

    private static Map<String, Object> cell(Map<String, Object> graph, String cellId) {
        for (Object item : array(graph.get("cells"))) {
            Map<String, Object> cell = object(item);
            if (cellId.equals(cell.get("cellId"))) return cell;
        }
        throw new AssertionError("CELL_NOT_FOUND:" + cellId);
    }

    private static List<Object> ids(Object entries, String member) {
        List<Object> ids = new ArrayList<>();
        for (Object item : array(entries)) ids.add(object(item).get(member));
        return ids;
    }

    /** The capability-shaped fixture with a declared input contract and interface, as the python suite builds it. */
    private static Map<String, Object> inputContractFixture(Map<String, Object> base) {
        Map<String, Object> fixture = object(copy(base));
        Map<String, Object> sources = object(fixture.get("sources"));
        Map<String, Object> interfaceAuthority = sources.get("interfaceAuthority") instanceof Map<?, ?>
            ? object(sources.get("interfaceAuthority")) : new LinkedHashMap<>();
        sources.put("interfaceAuthority", interfaceAuthority);
        interfaceAuthority.put("interfaces", JsonDocuments.parse("""
            [{"interfaceId": "hello-cli", "kind": "cli",
              "configuration": {"input": {"type": "text", "contract": "hello-world-request.v1", "path": "payload.name"}}}]
            """));
        Map<String, Object> schema = object(JsonDocuments.parse("""
            {"$id": "https://schemas.example/hello-world-request.v1.schema.json",
             "type": "object", "required": ["contractId", "payload"], "additionalProperties": false,
             "properties": {
               "contractId": {"const": "hello-world-request.v1"},
               "payload": {"type": "object", "required": ["name"], "additionalProperties": false,
                           "properties": {"name": {"type": "string", "minLength": 1}}}}}
            """));
        Map<String, Object> contract = new LinkedHashMap<>();
        contract.put("schema", schema);
        contract.put("schemaId", schema.get("$id"));
        Map<String, Object> contracts = new LinkedHashMap<>();
        contracts.put(INPUT_CONTRACT, contract);
        Map<String, Object> contractAuthorities = new LinkedHashMap<>();
        contractAuthorities.put("contracts", contracts);
        sources.put("contractAuthorities", contractAuthorities);
        return fixture;
    }
}
