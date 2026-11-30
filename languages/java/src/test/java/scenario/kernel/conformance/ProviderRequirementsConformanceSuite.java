package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.file.Path;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.platform.ProviderRequirementsProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Provider requirements Q1, as every kernel replays it
 * (conformance/corpus/provider-requirements/provider-requirements.v1.json; python
 * tests/conformance/test_provider_requirements.py): the kernel's own
 * sda-kernel-provider-requirements.v1 provider compiles a capability as a
 * delivery does, stops at the compiled plan, realizes its overlay with the
 * runner's execution configuration and the registry's rules, and answers each
 * provider binding and each bound profile's declared languages. Where python's
 * carrier holds the compile harness's data access, the Java carrier's declared
 * reads are served by a provider bound to the declared-read port (D17) that
 * answers the fixture's sources for every capability but run-declared-graph.
 */
public final class ProviderRequirementsConformanceSuite {
    private static final String CORPUS = "conformance/corpus/provider-requirements/provider-requirements.v1.json";
    private static final String FIXTURE = "conformance/execution-graph/fixtures/graph-compilation.sources.json";
    private static final String PORT = "sda-kernel-provider-requirements.v1";

    private ProviderRequirementsConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("PROVIDER REQUIREMENTS");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, "kernel-provider-requirements-conformance.v1");
        Map<String, Object> sources = object(object(Conformance.json(FIXTURE)).get("sources"));
        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(item);
            suite.run("provider requirements: " + vector.get("vectorId"), () -> replay(vector, sources));
        }

        suite.run("provider requirements: outside a delivery's carrier the port refuses", () -> {
            SemanticExecutionGraphScheduler.Provider provider = ResidentHarness.providers().get(PORT);
            IllegalStateException refused = Conformance.expectThrows(IllegalStateException.class,
                () -> provider.execute(Map.of("capabilityId", "graph-compilation-fixture"), null), "refusal");
            assertEquals("PROVIDER_REQUIREMENTS_NOT_BOUND", refused.getMessage(), "refusal");
        });

        suite.run("provider requirements: the built-in registry binds the port by its overlay rule", () -> {
            boolean bound = false;
            for (Object rule : array(MechanicRegistry.read(Conformance.root(), null).get("overlayBindings"))) {
                bound |= PORT.equals(object(rule).get("mechanicId")) && PORT.equals(object(rule).get("providerProfileId"));
            }
            check(bound, PORT);
        });

        suite.run("provider requirements: the authority names java a producer", () -> {
            Map<String, Object> authority = object(Conformance.json(
                "kernel/semantic-authority/execution/provider-requirements.semantic-authority.json"));
            check(array(object(authority.get("appliesTo")).get("producers")).contains("java"), "java is a producer");
        });
    }

    /** The declared graph runner: compile, then run with the vector's overlay rules and providers. */
    private static Map<String, Object> runner(Map<String, Object> vector) {
        Map<String, Object> runner = object(JsonDocuments.parse("""
            {"capabilityId": "run-declared-graph", "rootScenarioId": "run-declared-graph",
             "executionAuthorities": [{"owningScenarioId": "run-declared-graph", "operations": [
               {"kind": "invoke-port", "portId": "compile"}, {"kind": "invoke-port", "portId": "run"}]}],
             "interfaceAuthority": {"portBindings": [
               {"portId": "compile", "platformCapabilityId": "sda-semantic-execution-graph-compilation-port.v1",
                "configuration": {}},
               {"portId": "run", "platformCapabilityId": "sda-semantic-execution-graph-execution-port.v1",
                "configuration": {}}]}}
            """));
        Map<String, Object> run = object(array(object(runner.get("interfaceAuthority")).get("portBindings")).get(1));
        Map<String, Object> configuration = new LinkedHashMap<>();
        configuration.put("overlayBindings", copy(vector.get("runOverlayBindings")));
        configuration.put("providers", copy(vector.get("runProviders")));
        run.put("configuration", configuration);
        return runner;
    }

    private static void replay(Map<String, Object> vector, Map<String, Object> sources) throws Exception {
        Path authority = CarrierHarness.hostAuthority("provider-requirements",
            Map.of("declaredProviders", copy(vector.get("hostDeclaredProviders"))));
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate();
        estate.defaultGraphSource = sources;
        estate.source(CarrierHarness.RUN_DECLARED_GRAPH, runner(vector));
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("declaredReads", new DeclaredReadPort.DeclaredReads(estate, DeclarationCache.uncachedDeclarations()));
        host.put("sdaRoot", Conformance.root().toString());
        host.put("providerAuthorityPath", authority.toString());
        SemanticExecutionGraphScheduler.Provider provider = ProviderRequirementsProvider.createProviderRequirementsProvider(host);
        Map<String, Object> expect = object(vector.get("expect"));
        if (expect.containsKey("errorCode")) {
            Exception refused = Conformance.expectThrows(Exception.class,
                () -> provider.execute(copy(vector.get("request")), null), "refusal");
            assertEquals(expect.get("errorCode"), KernelEntry.errorCode(refused), "errorCode " + refused.getMessage());
            return;
        }
        Object answer = provider.execute(copy(vector.get("request")), null).outcomeValue();
        assertJson(expect.get("answer"), answer, "answer");
        List<String> reads = estate.authorityReads();
        check(reads.contains(CarrierHarness.RUN_DECLARED_GRAPH), "the runner's authority was read: " + reads);
    }
}
