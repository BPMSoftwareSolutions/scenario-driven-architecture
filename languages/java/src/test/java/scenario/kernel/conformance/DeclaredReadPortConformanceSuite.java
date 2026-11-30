package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.json;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.root;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.platform.SemanticExecutionGraphExecutionProvider;

/**
 * The declared-read port at the port and resolver level (ADR-0020; rules D1-D4,
 * D11, D12, D15 and D17 of
 * kernel/semantic-authority/execution/declared-read-port.semantic-authority.json;
 * python tests/conformance/test_declared_read_port.py). A host provider authority
 * binds the port to a host module compiled outside the kernel's class path; the
 * Java kernel has no built-in reads, so nothing bound is a named refusal (D17).
 * The delivery-level cases of D1-D6, D10, D11 and D15 are
 * {@link DeclaredReadDeliveryConformanceSuite}'s; D13's configured
 * capability-invocation form is {@link NestedInvocationConformanceSuite}'s; D9,
 * D14 and D16's built-in scope do not apply to java (D17).
 */
public final class DeclaredReadPortConformanceSuite {
    private static final String HOST_MODULE =
        "package host.fixture;\n"
        + "import java.util.ArrayList;\nimport java.util.LinkedHashMap;\nimport java.util.List;\nimport java.util.Map;\n"
        + "public final class DeclaredReadFixture {\n"
        + "  public static int calls;\n"
        + "  public static final List<Object> requests = new ArrayList<>();\n"
        + "  public static Object configuration;\n"
        + "  public static Object context;\n"
        + "  public static String mode = \"answer\";\n"
        + "  public static Object read(Map<String, Object> configuration, Map<String, Object> request, Map<String, Object> context) {\n"
        + "    calls++;\n"
        + "    requests.add(request);\n"
        + "    DeclaredReadFixture.configuration = configuration;\n"
        + "    DeclaredReadFixture.context = new LinkedHashMap<>(context);\n"
        + "    if (\"fail\".equals(mode)) throw new IllegalStateException(\"HOST_READ_FAILED\");\n"
        + "    if (\"invalid\".equals(mode)) return Map.of(\"snapshotId\", \"sha256:pin\");\n"
        + "    Map<String, Object> result = new LinkedHashMap<>();\n"
        + "    result.put(\"recordsets\", List.of(List.of(Map.of(\"readId\", request.get(\"readId\"), \"call\", calls))));\n"
        + "    result.put(\"snapshotId\", \"snapshot:java-host\");\n"
        + "    return result;\n"
        + "  }\n"
        + "}\n";

    private DeclaredReadPortConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARED READ PORT");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Path sdaRoot = root();
        Path classes = HostModules.compile("host.fixture.DeclaredReadFixture", HOST_MODULE);
        Class<?> fixture = Class.forName("host.fixture.DeclaredReadFixture", true,
            scenario.kernel.adapters.ProviderModules.assembly(classes.toString(), null));
        Map<String, Object> declaredConfiguration = Map.of("declared", Map.of("by", "the host binding"));
        Path bound = authority(classes, declaredConfiguration, "bound");
        Path boundWithout = authority(classes, null, "bound-without-configuration");

        suite.run("the authority names java a producer and declares D17", () -> {
            Map<String, Object> authority = object(json("kernel/semantic-authority/execution/declared-read-port.semantic-authority.json"));
            check(array(object(authority.get("appliesTo")).get("producers")).contains("java"), "java is a producer");
            boolean declared = false;
            for (Object rule : array(object(authority.get("rule")).get("rules"))) {
                if ("D17.no-built-in-reads".equals(object(rule).get("ruleId"))) {
                    declared = string(object(rule).get("statement")).contains("DECLARED_READ_PORT_NOT_BOUND:<readId>");
                }
            }
            check(declared, "D17 declares DECLARED_READ_PORT_NOT_BOUND:<readId>");
        });

        suite.run("D1/D17: nothing bound resolves no provider, and a read is refused by name", () -> {
            check(DeclaredReadPort.resolve(sdaRoot, null) == null, "nothing bound resolves no provider");
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> DeclaredReadPort.read(null, "execution-delivery", null, null, null), "unbound");
            assertEquals("DECLARED_READ_PORT_NOT_BOUND:execution-delivery", refused.getMessage(), "refusal");
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(null, null);
            IllegalStateException again = expectThrows(IllegalStateException.class,
                () -> reads.read("capability-authority", Map.of("capabilityId", "c"), null), "unbound reads");
            assertEquals("DECLARED_READ_PORT_NOT_BOUND:capability-authority", again.getMessage(), "delivery refusal");
        });

        suite.run("D1/D2: a bound provider serves the read as declared-read-request.v1 with only rowLimit and retainObjects", () -> {
            reset(fixture, "answer");
            DeclaredReadPort.Provider provider = DeclaredReadPort.resolve(sdaRoot, bound);
            check(provider != null, "the bound provider resolves");
            Map<String, Object> options = new LinkedHashMap<>();
            options.put("rowLimit", 5L);
            options.put("retainObjects", true);
            options.put("statement", "SELECT 1");
            Map<String, Object> result = DeclaredReadPort.read(provider, "capability-authority",
                Map.of("capabilityId", "cap"), options, new LinkedHashMap<>());
            assertJson(List.of(List.of(Map.of("readId", "capability-authority", "call", 1L))), result.get("recordsets"), "recordsets");
            Map<String, Object> expected = new LinkedHashMap<>();
            expected.put("readId", "capability-authority");
            expected.put("input", Map.of("capabilityId", "cap"));
            expected.put("options", Map.of("rowLimit", 5L, "retainObjects", true));
            assertJson(List.of(expected), field(fixture, "requests"), "the request carries no statement, source or session");
        });

        suite.run("D12: the binding's declared configuration reaches the provider unchanged, {} when none", () -> {
            reset(fixture, "answer");
            DeclaredReadPort.read(DeclaredReadPort.resolve(sdaRoot, bound), "execution-delivery", null, null, new LinkedHashMap<>());
            assertJson(declaredConfiguration, field(fixture, "configuration"), "declared configuration");
            DeclaredReadPort.read(DeclaredReadPort.resolve(sdaRoot, boundWithout), "execution-delivery", null, null, new LinkedHashMap<>());
            assertJson(Map.of(), field(fixture, "configuration"), "no configuration is {}");
        });

        suite.run("D17: the provider's context carries no builtInRead", () -> {
            reset(fixture, "answer");
            DeclaredReadPort.read(DeclaredReadPort.resolve(sdaRoot, bound), "execution-delivery", null, null, new LinkedHashMap<>());
            Map<String, Object> context = object(field(fixture, "context"));
            check(!context.containsKey("builtInRead"), "no builtInRead: " + context.keySet());
            check(!context.containsKey("dataAccess"), "no data access: " + context.keySet());
        });

        suite.run("D3: a result without recordsets is refused", () -> {
            reset(fixture, "invalid");
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> DeclaredReadPort.read(
                DeclaredReadPort.resolve(sdaRoot, bound), "execution-delivery", null, null, new LinkedHashMap<>()), "invalid");
            assertEquals("DECLARED_READ_RESULT_INVALID:execution-delivery", refused.getMessage(), "refusal");
        });

        suite.run("D4: a provider failure fails the read as itself", () -> {
            reset(fixture, "fail");
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> DeclaredReadPort.read(
                DeclaredReadPort.resolve(sdaRoot, bound), "capability-authority", Map.of("capabilityId", "c"), null,
                new LinkedHashMap<>()), "failure");
            assertEquals("HOST_READ_FAILED", refused.getMessage(), "refusal");
        });

        suite.run("R1: a provider module's state lives as long as the process", () -> {
            reset(fixture, "answer");
            for (int expected = 1; expected <= 2; expected++) {
                MechanicRegistry.Binding binding = MechanicRegistry.resolvePlatformBinding(
                    Map.of("platformCapabilityId", DeclaredReadPort.DECLARED_READ_PORT_ID),
                    MechanicRegistry.merge(MechanicRegistry.read(sdaRoot, null), object(json(bound.toString()))),
                    "configuration", sdaRoot);
                check(binding != null, "resolution " + expected);
                binding.invoke(Map.of(), Map.of("readId", "execution-delivery"), new LinkedHashMap<>());
                assertEquals(expected, fixture.getField("calls").get(null), "calls after resolution " + expected);
            }
        });

        suite.run("D11: an envelope serves the port's earlier answer under the same generation and pin", () -> {
            reset(fixture, "answer");
            DeclaredReadPort.Provider provider = DeclaredReadPort.resolve(sdaRoot, bound);
            DeclarationCache cache = new DeclarationCache();
            Map<String, Object> generation = Map.of("declarationGeneration", 7L, "snapshotId", "snapshot:java-host");
            Map<String, Object> first = new DeclaredReadPort.DeclaredReads(provider, cache.begin(generation))
                .cachedRead("capability-authority", Map.of("capabilityId", "cap"), null);
            Map<String, Object> second = new DeclaredReadPort.DeclaredReads(provider, cache.begin(generation))
                .cachedRead("capability-authority", Map.of("capabilityId", "cap"), null);
            assertJson(first, second, "the same answer");
            assertEquals(1, fixture.getField("calls").get(null), "one provider call for one key");
            new DeclaredReadPort.DeclaredReads(provider, cache.begin(Map.of("declarationGeneration", 8L, "snapshotId", "snapshot:java-host")))
                .cachedRead("capability-authority", Map.of("capabilityId", "cap"), null);
            assertEquals(2, fixture.getField("calls").get(null), "a changed generation reads again");
            new DeclaredReadPort.DeclaredReads(provider, DeclarationCache.uncachedDeclarations())
                .cachedRead("capability-authority", Map.of("capabilityId", "cap"), null);
            assertEquals(3, fixture.getField("calls").get(null), "an uncached envelope reads every resolution");
        });

        Map<String, Object> atThePort = object(json("conformance/declared-read-port/declared-capability-at-the-port.v1.json"));
        suite.run("D15: a mechanic the runner and the registry both bind is refused", () -> {
            Map<String, Object> rule = object(array(atThePort.get("hostOverlayBindings")).get(0));
            Map<String, Object> configuration = new LinkedHashMap<>();
            configuration.put("overlayBindings", List.of(copy(rule)));
            Map<String, Object> context = new LinkedHashMap<>();
            context.put("declaredOverlayBindings", List.of(copy(rule)));
            context.put("providers", Map.of());
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                    configuration, Map.of("canonicalGraph", compiledHostGraph(atThePort)), context), "duplicate rule");
            assertEquals("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:" + rule.get("mechanicId"), refused.getMessage(), "refusal");
        });

        suite.run("D15: a provider the runner and the registry both declare is refused", () -> {
            String profileId = string(atThePort.get("hostProviderProfileId"));
            Map<String, Object> provider = new LinkedHashMap<>();
            provider.put("providerProfileId", profileId);
            provider.put("language", "java");
            provider.put("providerModule", "host.fixture.DeclaredReadFixture");
            provider.put("providerAssembly", classes.toString());
            provider.put("providerExport", "read");
            // The provider set is the graph's concern only through its bindings: the
            // shared for-each plan, bound to the host's profile, carries its overlay.
            Map<String, Object> forEach = object(json("conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"));
            Map<String, Object> plan = object(copy(forEach.get("plan")));
            for (Object binding : array(object(plan.get("realizationOverlay")).get("providerBindings"))) {
                object(binding).put("providerProfileId", profileId);
            }
            Map<String, Object> configuration = new LinkedHashMap<>();
            configuration.put("providers", List.of(copy(provider)));
            Map<String, Object> context = new LinkedHashMap<>();
            context.put("declaredProviders", List.of(copy(provider)));
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> SemanticExecutionGraphExecutionProvider.executeSemanticExecutionGraph(
                    configuration, Map.of("plan", plan, "input", copy(forEach.get("input"))), context), "duplicate provider");
            assertEquals("PROVIDER_AUTHORITY_DUPLICATE:" + profileId, refused.getMessage(), "refusal");
        });

        suite.run("D15: the registry merges a host's overlay rules and declared providers, refusing a duplicate", () -> {
            Map<String, Object> rule = object(array(atThePort.get("hostOverlayBindings")).get(0));
            Map<String, Object> host = new LinkedHashMap<>();
            host.put("overlayBindings", List.of(copy(rule)));
            host.put("declaredProviders", List.of(Map.of("providerProfileId", atThePort.get("hostProviderProfileId"))));
            Map<String, Object> builtIn = MechanicRegistry.read(sdaRoot, null);
            Map<String, Object> merged = MechanicRegistry.merge(builtIn, host);
            int builtInRules = builtIn.get("overlayBindings") instanceof List<?> rules ? rules.size() : 0;
            check(array(merged.get("overlayBindings")).size() == builtInRules + 1, "the host rule joins the registry");
            check(array(merged.get("overlayBindings")).contains(rule), "the registry holds the host rule");
            check(array(merged.get("declaredProviders")).size() == 1, "the host provider joins the registry");
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> MechanicRegistry.merge(merged, host), "duplicate");
            assertEquals("PROVIDER_AUTHORITY_DUPLICATE:" + rule.get("mechanicId"), refused.getMessage(), "refusal");
        });
    }

    /** The at-the-port fixture's host capability compiled by the Java compiler, as the graph runner compiles it. */
    private static Map<String, Object> compiledHostGraph(Map<String, Object> atThePort) throws Exception {
        Map<String, Object> compiled = scenario.kernel.platform.SemanticExecutionGraphCompilationProvider
            .compileSemanticExecutionGraph(Map.of(), copy(atThePort.get("hostCapability")));
        Object graph = compiled.get("canonicalGraph") != null ? compiled.get("canonicalGraph")
            : object(compiled.get("plan")).get("canonicalGraph");
        return object(graph);
    }

    private static Path authority(Path classes, Map<String, Object> configuration, String name) throws Exception {
        Map<String, Object> port = new LinkedHashMap<>();
        port.put("platformCapabilityId", DeclaredReadPort.DECLARED_READ_PORT_ID);
        port.put("kind", "direct");
        port.put("invocation", "configuration");
        port.put("providerModule", "host.fixture.DeclaredReadFixture");
        port.put("providerAssembly", classes.toString());
        port.put("providerExport", "read");
        if (configuration != null) port.put("configuration", configuration);
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("registryType", "host-provider-authority.v1");
        authority.put("eventPorts", List.of(port));
        Path file = classes.getParent().resolve(name + ".providers.json");
        Files.writeString(file, JsonDocuments.canonicalize(authority), StandardCharsets.UTF_8);
        return file;
    }

    private static void reset(Class<?> fixture, String mode) throws Exception {
        fixture.getField("calls").set(null, 0);
        ((List<?>) fixture.getField("requests").get(null)).clear();
        fixture.getField("configuration").set(null, null);
        fixture.getField("context").set(null, null);
        fixture.getField("mode").set(null, mode);
    }

    private static Object field(Class<?> fixture, String name) throws Exception {
        Object value = fixture.getField(name).get(null);
        return value instanceof List<?> list ? new ArrayList<>(list) : value;
    }
}
