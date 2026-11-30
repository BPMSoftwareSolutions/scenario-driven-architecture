package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.platform.GraphSymbolTable;

/**
 * The declared compile-only stop at the kernel boot (U3): the boot-level vectors
 * of {@code conformance/execution-graph/canonical-graph-host-invariance.v1.json}
 * and the compiled vectors of {@code conformance/execution-graph/graph-symbol-table.v1.json}.
 *
 * <p>The vectors' seam rule: drive the language boot, not only the compiler. The
 * capability-authority read returns the fixture's sources as graph_source, the
 * command operation row declares {@code stopWhen.stateMember = canonicalGraph},
 * and the compile port runs the language's real compilation provider. Here the
 * declared compile command goes through the carrier the kernel entry uses
 * ({@link CommandCarrier#delivery}); the reads are served by a provider bound to
 * the declared-read port (D17); the declared graph runner's compile port is
 * bound by a host provider authority to a host export that calls the kernel's
 * real compilation provider and records the compiled plan, as python's suite
 * wraps it, so the canonical graph itself can be inspected. One case binds the
 * kernel's own compilation port instead.
 *
 * <p>The host axis: python and C# set each host's environment before a run,
 * because their boots expand credential-vault locators from it (KV-005). The
 * Java kernel reads no environment and expands no locator, so every host's run
 * is one run; each host's environment and locator bindings are still checked
 * absent from the canonical bytes. The {@code realization-may-vary} vector
 * asserts nothing beyond the canonical digest asserted here.
 */
public final class BootCompileConformanceSuite {
    private static final String HOST_INVARIANCE = "conformance/execution-graph/canonical-graph-host-invariance.v1.json";
    private static final String SYMBOL_TABLE = "conformance/execution-graph/graph-symbol-table.v1.json";
    private static final String RECORDED_COMPILE = "conformance-recorded-compilation-port.v1";

    private BootCompileConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("BOOT COMPILE");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> document = object(Conformance.json(HOST_INVARIANCE));
        Map<String, Object> fixtureRefs = object(document.get("fixtureRefs"));
        Map<String, Object> contract = CarrierHarness.contract();
        Path host = CarrierHarness.hostAuthority("boot-compile", Map.of("eventPorts", List.of(
            CarrierHarness.eventPort(RECORDED_COMPILE, CarrierHarness.Mechanics.class, "compileRecorded"))));
        Compiler boot = new Compiler(new CommandCarrier.Host(host, null, null), contract, RECORDED_COMPILE);

        suite.run("boot compile-only stop: declared-locator-one-digest", () -> {
            Map<String, Object> outcome = object(vector(document, "declared-locator-one-digest").get("outcome"));
            Compiled compiled = boot.compile(fixture(fixtureRefs, "hostLocator"), null);
            assertEquals(outcome.get("canonicalGraphDigest"), compiled.digest(), "canonicalGraphDigest");
            Map<String, Object> graph = compiled.graph();
            assertEquals(((Number) outcome.get("cellCount")).intValue(), array(graph.get("cells")).size(), "cellCount");
            assertEquals(((Number) outcome.get("edgeCount")).intValue(), array(graph.get("edges")).size(), "edgeCount");
            assertEquals(outcome.get("authorityDigest"), object(graph.get("authority")).get("authorityDigest"), "authorityDigest");
            Map<String, Object> declared = object(outcome.get("declaredLocatorsPreserved"));
            for (Object cellId : array(declared.get("cellIds"))) {
                Map<String, Object> configuration = object(object(object(object(cell(graph, string(cellId)).get("execution"))
                    .get("configuration")).get("binding")).get("configuration"));
                assertEquals(declared.get("storeLocator"), configuration.get("storeLocator"), cellId + " storeLocator");
                List<Object> locators = new ArrayList<>();
                for (Object authority : array(configuration.get("credentialAuthorities"))) locators.add(object(authority).get("storeLocator"));
                assertJson(declared.get("credentialAuthorities[].storeLocator"), locators, cellId + " credential authorities");
            }
        });

        suite.run("boot compile-only stop: the canonical bytes carry no value of any declared host", () -> {
            Compiled compiled = boot.compile(fixture(fixtureRefs, "hostLocator"), null);
            String canonical = JsonDocuments.compact(compiled.graph());
            for (Object item : array(document.get("hostEnvironments"))) {
                Map<String, Object> declaredHost = object(item);
                for (Object value : object(declaredHost.get("environment")).values()) {
                    check(!canonical.contains(string(value)), declaredHost.get("hostId") + ": " + value + " entered the canonical bytes");
                }
                for (Object value : object(object(declaredHost.get("bootConfiguration")).get("credentialVaultLocatorBindings")).values()) {
                    check(!canonical.contains(string(value)), declaredHost.get("hostId") + ": locator " + value + " entered the canonical bytes");
                }
            }
        });

        suite.run("boot compile-only stop: entity-order-is-host-independent", () -> {
            Map<String, Object> outcome = object(vector(document, "entity-order-is-host-independent").get("outcome"));
            Compiled compiled = boot.compile(fixture(fixtureRefs, "hostLocator"), null);
            assertEquals(object(vector(document, "declared-locator-one-digest").get("outcome")).get("canonicalGraphDigest"),
                compiled.digest(), "canonicalGraphDigest");
            assertJson(outcome.get("cellOrder"), ids(compiled.graph().get("cells"), "cellId"), "cellOrder");
            assertJson(outcome.get("edgeOrder"), ids(compiled.graph().get("edges"), "edgeId"), "edgeOrder");
        });

        suite.run("boot compile-only stop: string-arrays-are-ordinal", () -> {
            Map<String, Object> outcome = object(vector(document, "string-arrays-are-ordinal").get("outcome"));
            Compiled compiled = boot.compile(fixture(fixtureRefs, "stringOrder"), null);
            Map<String, Object> graph = compiled.graph();
            assertEquals(outcome.get("canonicalGraphDigest"), compiled.digest(), "canonicalGraphDigest");
            assertEquals(((Number) outcome.get("cellCount")).intValue(), array(graph.get("cells")).size(), "cellCount");
            assertEquals(((Number) outcome.get("edgeCount")).intValue(), array(graph.get("edges")).size(), "edgeCount");
            assertJson(outcome.get("variantOrder"), object(cell(graph, "cell:mechanic:root.exchange").get("outcome")).get("variants"),
                "variantOrder");
        });

        suite.run("boot compile-only stop: capability-shaped-source-forgets-the-invocation-input", () -> {
            Map<String, Object> vector = vector(document, "capability-shaped-source-forgets-the-invocation-input");
            Map<String, Object> outcome = object(vector.get("outcome"));
            List<Object> observations = new ArrayList<>();
            for (Object invocationInput : array(vector.get("invocationInputs"))) {
                Compiled compiled = boot.compile(fixture(fixtureRefs, "capabilityShaped"), invocationInput);
                assertJson(invocationInput, compiled.plan().get("input"), "the invocation input is threaded verbatim");
                Map<String, Object> observation = new LinkedHashMap<>();
                observation.put("authorityDigest", object(compiled.graph().get("authority")).get("authorityDigest"));
                observation.put("canonicalGraphDigest", compiled.digest());
                observations.add(observation);
            }
            Map<String, Object> expected = new LinkedHashMap<>();
            expected.put("authorityDigest", outcome.get("authorityDigest"));
            expected.put("canonicalGraphDigest", outcome.get("canonicalGraphDigest"));
            assertJson(List.of(expected, expected), observations, "one authorityDigest and one canonicalGraphDigest");
        });

        suite.run("boot compile-only stop: compile-only does not admit the invocation input (U13b)", () -> {
            Map<String, Object> fixture = inputContractFixture(fixture(fixtureRefs, "capabilityShaped"));
            String expected = boot.compile(fixture, null).digest();
            for (String input : List.of("{}", "{\"nome\": \"Sidney\"}", "{\"name\": \"Sidney\"}")) {
                Compiled compiled = boot.compile(fixture, JsonDocuments.parse(input));
                assertEquals(expected, compiled.digest(), "canonicalGraphDigest for " + input);
                assertJson(JsonDocuments.parse(input), compiled.plan().get("input"), "the parsed value is threaded verbatim");
            }
        });

        suite.run("boot compile-only stop: the kernel's own compilation port compiles the declared digest", () -> {
            Compiler builtIn = new Compiler(CommandCarrier.Host.NONE, contract, CarrierHarness.COMPILATION_PORT);
            Map<String, Object> outcome = object(vector(document, "declared-locator-one-digest").get("outcome"));
            Map<String, Object> result = builtIn.deliver(fixture(fixtureRefs, "hostLocator"), null);
            assertEquals(outcome.get("canonicalGraphDigest"),
                object(object(result.get("outcome")).get("result")).get("canonicalGraphDigest"), "canonicalGraphDigest");
        });

        // ---------------------------------------------------------- graph symbol table, compiled at the boot

        Map<String, Object> symbolTable = Conformance.corpus(SYMBOL_TABLE, "graph-symbol-table-conformance.v1");
        Map<String, Object> symbolFixtures = object(symbolTable.get("fixtureRefs"));
        for (Object item : array(symbolTable.get("vectors"))) {
            Map<String, Object> entry = object(item);
            Map<String, Object> source = object(entry.get("source"));
            if (!"compiled".equals(source.get("kind")) || !GraphSymbolTableConformanceSuite.targeted(entry)) continue;
            suite.run("graph symbol table: derives:" + entry.get("vectorId") + " (boot compile-only stop)", () -> {
                Map<String, Object> expected = object(entry.get("expected"));
                String pin = string(expected.get("canonicalGraphDigest"));
                Map<String, Object> fixture = object(Conformance.json(string(symbolFixtures.get(string(source.get("fixture"))))));
                List<Object> inputs = source.get("invocationInputs") instanceof List<?> declared
                    ? new ArrayList<>(declared) : new ArrayList<>(Collections.singletonList(null));
                Set<Object> digests = new LinkedHashSet<>();
                for (Object invocationInput : inputs) {
                    // The projection is the boot's own compile-only output: the
                    // captured circuit record the declared stop returns.
                    Map<String, Object> projection = object(copy(
                        object(boot.deliver(fixture, invocationInput).get("outcome")).get("result")));
                    Map<String, Object> derived = GraphSymbolTable.derive(projection, pin);
                    GraphSymbolTableConformanceSuite.assertDerived(projection, derived, expected);
                    digests.add(derived.get("tableDigest"));
                }
                assertJson(List.of(expected.get("tableDigest")), new ArrayList<>(digests), "distinct tableDigests");
            });
        }
    }

    /** The compiled plan the recorded compile port answered, and the canonical digest the boot returned. */
    private record Compiled(Map<String, Object> plan, String digest) {
        Map<String, Object> graph() {
            return object(plan.get("canonicalGraph"));
        }
    }

    /** The declared compile command through the carrier, over one fixture's sources. */
    private record Compiler(CommandCarrier.Host host, Map<String, Object> contract, String compilePort) {
        Map<String, Object> deliver(Map<String, Object> fixture, Object input) throws Exception {
            Map<String, Object> sources = object(fixture.get("sources"));
            CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
                .source(CarrierHarness.RUN_DECLARED_GRAPH, CarrierHarness.runDeclaredGraph(compilePort));
            estate.defaultGraphSource = sources;
            CarrierHarness.Mechanics.reset();
            Map<String, Object> result = CarrierHarness.deliver(host, estate, null,
                CarrierHarness.compileEnvelope(CarrierHarness.capabilityId(sources), input), CarrierHarness.compileOperations(true),
                contract);
            assertEquals("terminated", result.get("disposition"), "disposition");
            assertEquals("execution-graph-captured.v1", object(object(result.get("outcome")).get("result")).get("observationType"),
                "the compile-only stop returns the captured circuit");
            return result;
        }

        Compiled compile(Map<String, Object> fixture, Object input) throws Exception {
            Map<String, Object> result = deliver(fixture, input);
            Map<String, Object> plan = CarrierHarness.Mechanics.compiled;
            check(plan != null, "the compile port ran");
            String digest = string(object(object(result.get("outcome")).get("result")).get("canonicalGraphDigest"));
            assertEquals(plan.get("canonicalGraphDigest"), digest, "the boot returns the compiled digest");
            return new Compiled(plan, digest);
        }
    }

    private static Map<String, Object> fixture(Map<String, Object> fixtureRefs, String name) throws Exception {
        return object(Conformance.json(string(fixtureRefs.get(name))));
    }

    private static Map<String, Object> vector(Map<String, Object> document, String vectorId) {
        for (Object item : array(document.get("vectors"))) {
            if (vectorId.equals(object(item).get("vectorId"))) return object(item);
        }
        throw new AssertionError("VECTOR_NOT_FOUND:" + vectorId);
    }

    private static Map<String, Object> cell(Map<String, Object> graph, String cellId) {
        for (Object item : array(graph.get("cells"))) {
            if (cellId.equals(object(item).get("cellId"))) return object(item);
        }
        throw new AssertionError("CELL_NOT_FOUND:" + cellId);
    }

    private static List<Object> ids(Object entries, String member) {
        List<Object> ids = new ArrayList<>();
        for (Object item : array(entries)) ids.add(object(item).get(member));
        return ids;
    }

    /** The capability-shaped fixture with the python suite's declared input contract and CLI interface. */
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
        Map<String, Object> declared = object(copy(object(object(
            CommandCarrierConformanceSuite.declaredGraphSource(true).get("contractAuthorities")).get("contracts"))
            .get("hello-world-request.v1")));
        Map<String, Object> contracts = new LinkedHashMap<>();
        contracts.put("hello-world-request.v1", declared);
        sources.put("contractAuthorities", Map.of("contracts", contracts));
        return fixture;
    }
}
