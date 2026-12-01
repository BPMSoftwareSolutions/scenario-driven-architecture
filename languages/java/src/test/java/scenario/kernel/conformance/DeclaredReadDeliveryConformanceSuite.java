package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.AuthorityRead;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.InvocationBoot;

/**
 * The declared-read port in a delivery (ADR-0020; the delivery-level rules of
 * kernel/semantic-authority/execution/declared-read-port.semantic-authority.json
 * as java holds them under D17; python test_declared_read_port.py and
 * test_host_provider_bindings_in_delivery.py).
 *
 * <p>A delivery's every read reaches the provider the host binds (D1, D2, D5),
 * its result's identity is the identity of the capability authority it
 * assembles and the delivery reports (D6, D10), one capability's reads are
 * coherent or the delivery is refused (D10), a warm envelope reads nothing the
 * declaration cache could serve (D11), and a delivered capability that binds a
 * host's mechanic runs from the host's overlay rules and declared providers
 * beside the estate runner's (D15, host-provider-bindings-in-delivery.v1.json).
 *
 * <p>Not applicable to java (D17: no built-in reads, KV-001): the cases whose
 * provider sends a read through {@code builtInRead} (python: passes every read
 * through, routes each read, the pass-through serves only declared reads), the
 * built-in read step (D14), the built-in comparisons of the warm-envelope and
 * port-read cases (D16's built-in scope), and the two host-provider-bindings
 * cases and the at-the-port fixture case whose port capability reaches the
 * session through {@code sda-kernel-built-in-read.v1}. The request-named dispatch
 * from its own source and the configured capability (D13), including the one
 * that carries its runner and answers a read from a pinned document with no read
 * of its own (pinned-document-at-the-port.v1.json), are
 * {@link NestedInvocationConformanceSuite}'s; the other cases that bind the
 * configured capability at the port run it on the delivery's session and its
 * built-in read step, which a java provider bound at the port does not have
 * (D17), so they are not applicable. The resident cases (warm resident
 * envelopes, concurrent tagged envelopes) belong to the resident delivery suite.
 */
public final class DeclaredReadDeliveryConformanceSuite {
    private static final String PIN = "sha256:" + "2".repeat(64);
    private static final String ESTATE_SNAPSHOT = "snapshot:declared-read-port";
    private static final String FIXTURE = "conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json";
    private static final String HOST_PROGRAM =
        "package host.program;\n"
        + "import java.util.LinkedHashMap;\nimport java.util.Map;\n"
        + "public final class HostProgram {\n"
        + "  public static Map<String, Object> answer(Object value) {\n"
        + "    Map<String, Object> answered = new LinkedHashMap<>();\n"
        + "    answered.put(\"from\", value);\n"
        + "    return answered;\n"
        + "  }\n"
        + "}\n";

    private DeclaredReadDeliveryConformanceSuite() {}

    /** The conformance host's declared-read provider module: it answers through the estate the case installs. */
    public static final class BoundRead {
        public static volatile DeclaredReadPort.Provider delegate;
        public static final List<Object> configurations = new ArrayList<>();

        private BoundRead() {}

        public static Object read(Map<String, Object> configuration, Map<String, Object> request, Map<String, Object> context)
            throws Exception {
            synchronized (configurations) {
                configurations.add(configuration);
            }
            return delegate.read(request, context);
        }
    }

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARED READ DELIVERY");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> contract = CarrierHarness.contract();
        Map<String, Object> sources = object(object(Conformance.json(
            "conformance/execution-graph/fixtures/graph-compilation.sources.json")).get("sources"));
        String capability = CarrierHarness.capabilityId(sources);
        Map<String, Object> port = CarrierHarness.eventPort(DeclaredReadPort.DECLARED_READ_PORT_ID, BoundRead.class, "read");
        Path bound = CarrierHarness.hostAuthority("declared-read-delivery", Map.of("eventPorts", List.of(port)));

        suite.run("D1/D2/D5: every declared read of a delivery reaches the bound provider", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.vocabulary = CarrierHarness.compileOperations(true);
            estate.contract = contract;
            BoundRead.delegate = estate;
            DeclaredReadPort.Provider provider = DeclaredReadPort.resolve(Conformance.root(), bound);
            check(provider != null, "the host's provider authority binds the port");
            Map<String, Object> served = CarrierHarness.deliver(CommandCarrier.Host.NONE, provider, null,
                CarrierHarness.compileEnvelope(capability, null), null, null);
            assertEquals("terminated", served.get("disposition"), "disposition");
            check(!estate.requests.isEmpty(), "the provider served the delivery");
            for (Map<String, Object> request : estate.requests) {
                check(Set.of("readId", "input", "options").containsAll(request.keySet()), "request members " + request.keySet());
                if (request.get("options") instanceof Map<?, ?> options) {
                    check(Set.of("rowLimit", "retainObjects").containsAll(options.keySet()), "options " + options.keySet());
                }
            }
            check(estate.readIds().contains("capability-authority"), "the capability authority is a port read");
            check(estate.requests.stream().anyMatch(request -> "execution-delivery".equals(request.get("readId"))
                && !request.containsKey("input")), "the execution delivery is a port read without input");
            for (Map<String, Object> context : estate.contexts) {
                check(!context.containsKey("builtInRead") && !context.containsKey("dataAccess"),
                    "D17: the provider's context carries no built-in read: " + context.keySet());
            }
            Map<String, Object> alone = CarrierHarness.deliver(CommandCarrier.Host.NONE, served(sources, contract), null,
                CarrierHarness.compileEnvelope(capability, null), null, null);
            assertJson(CommandCarrierConformanceSuite.semantic(alone), CommandCarrierConformanceSuite.semantic(served),
                "the bound provider's delivery answers as the same estate served in process");
        });

        suite.run("D17: with nothing bound, a delivery's first declared read is refused by name", () -> {
            DeclaredReadPort.DeclaredReads unbound = new DeclaredReadPort.DeclaredReads(null, null);
            IllegalStateException vocabulary = expectThrows(IllegalStateException.class, () -> CommandCarrier.DELIVERY.execute(
                CarrierHarness.compileEnvelope(capability, null),
                new scenario.kernel.kernel.bootstrap.CommandDelivery.Request(Conformance.root(), unbound, null, null, null, null)),
                "vocabulary read");
            assertEquals("DECLARED_READ_PORT_NOT_BOUND:provider-authority", vocabulary.getMessage(), "refusal");
            IllegalStateException delivery = expectThrows(IllegalStateException.class, () -> CarrierHarness.deliver(
                CommandCarrier.Host.NONE, null, null, CarrierHarness.compileEnvelope(capability, null),
                CarrierHarness.compileOperations(true), contract), "delivery read");
            assertEquals("DECLARED_READ_PORT_NOT_BOUND:execution-delivery", delivery.getMessage(), "refusal");
        });

        suite.run("D3: a result without recordsets fails the delivery by name", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.override = request -> "execution-delivery".equals(request.get("readId")) ? Map.of("snapshotId", PIN) : null;
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> CarrierHarness.deliver(
                CommandCarrier.Host.NONE, estate, null, CarrierHarness.compileEnvelope(capability, null),
                CarrierHarness.compileOperations(true), contract), "invalid result");
            assertEquals("DECLARED_READ_RESULT_INVALID:execution-delivery", refused.getMessage(), "refusal");
        });

        suite.run("D4: a provider failure fails the delivery as itself", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.override = request -> {
                if ("capability-authority".equals(request.get("readId"))) throw new IllegalStateException("HOST_READ_FAILED");
                return null;
            };
            IllegalStateException refused = expectThrows(IllegalStateException.class, () -> CarrierHarness.deliver(
                CommandCarrier.Host.NONE, estate, null, CarrierHarness.compileEnvelope(capability, null),
                CarrierHarness.compileOperations(true), contract), "failure");
            assertEquals("HOST_READ_FAILED", refused.getMessage(), "refusal");
        });

        suite.run("D6: the provider's identity is the capability authority's identity", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.identity = CarrierHarness.pinned(PIN);
            AuthorityRead.Bundle bundle = AuthorityRead.readAuthority(new DeclaredReadPort.DeclaredReads(estate, null),
                Map.of("capabilityId", capability));
            assertEquals(PIN, bundle.authority().get("snapshotId"), "snapshotId");
            assertEquals(PIN, bundle.authority().get("projectionDigest"), "projectionDigest");
        });

        suite.run("D6: a delivery that runs the capability reports its identity; a compile-only stop reports none", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.identity = CarrierHarness.pinned(PIN);
            Map<String, Object> ran = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate, null,
                CarrierHarness.compileEnvelope(capability, null), CarrierHarness.compileOperations(false), contract);
            Map<String, Object> evidence = object(object(ran.get("outcome")).get("evidence"));
            assertEquals(PIN, evidence.get("snapshotId"), "snapshotId");
            assertEquals(PIN, evidence.get("projectionDigest"), "projectionDigest");
            assertEquals(estate.identity.get("viewDefinitionDigest"), evidence.get("viewDefinitionDigest"), "viewDefinitionDigest");
            Map<String, Object> stopped = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate, null,
                CarrierHarness.compileEnvelope(capability, null), CarrierHarness.compileOperations(true), contract);
            assertJson(Map.of(), object(stopped.get("outcome")).get("evidence"), "no evidence at a compile-only stop");
        });

        suite.run("D10: one delivery runs capabilities from two sources", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.pins.put(capability, CarrierHarness.pinned(PIN));
            Map<String, Object> served = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate, null,
                CarrierHarness.compileEnvelope(capability, null), CarrierHarness.compileOperations(false), contract);
            Map<String, Object> single = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate(sources), null,
                CarrierHarness.compileEnvelope(capability, null), CarrierHarness.compileOperations(false), contract);
            assertEquals("terminated", served.get("disposition"), "disposition");
            assertJson(CommandCarrierConformanceSuite.semantic(single), CommandCarrierConformanceSuite.semantic(served),
                "the answer is the single source's");
            Map<String, Object> evidence = object(object(served.get("outcome")).get("evidence"));
            assertEquals(PIN, evidence.get("snapshotId"), "the delivered capability's identity");
            List<Object> authorities = array(evidence.get("authorities"));
            List<Object> capabilities = new ArrayList<>();
            for (Object identity : authorities) capabilities.add(object(identity).get("capabilityId"));
            assertJson(List.of(capability, CarrierHarness.RUN_DECLARED_GRAPH), capabilities, "every authority read, once, in read order");
            assertEquals(PIN, object(authorities.get(0)).get("snapshotId"), "the pinned capability");
            assertEquals(ESTATE_SNAPSHOT, object(authorities.get(1)).get("snapshotId"), "the estate's runner");
        });

        suite.run("D10: the reads that assemble one capability share one identity, or the delivery is refused", () -> {
            CarrierHarness.DeclaredEstate divergent = estate(sources);
            divergent.override = request -> "capability-closure".equals(request.get("readId"))
                ? answer(CarrierHarness.identity("snapshot:another")) : null;
            IllegalStateException closure = expectThrows(IllegalStateException.class, () -> AuthorityRead.readAuthority(
                new DeclaredReadPort.DeclaredReads(divergent, null), Map.of("capabilityId", capability)), "divergent closure");
            assertEquals("DATABASE_AUTHORITY_NOT_COHERENT", closure.getMessage(), "closure");
            CarrierHarness.DeclaredEstate truncated = estate(sources);
            truncated.override = request -> {
                if (!"mechanic-definitions".equals(request.get("readId"))) return null;
                Map<String, Object> answer = answer(truncated.identity);
                answer.put("truncated", true);
                return answer;
            };
            IllegalStateException mechanics = expectThrows(IllegalStateException.class, () -> CarrierHarness.deliver(
                CommandCarrier.Host.NONE, truncated, null, CarrierHarness.compileEnvelope(capability, null),
                CarrierHarness.compileOperations(true), contract), "truncated mechanics");
            assertEquals("DATABASE_AUTHORITY_NOT_COHERENT", mechanics.getMessage(), "mechanics");
        });

        suite.run("D10: mechanics stand in only for a capability of the same source", () -> {
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.pins.put(capability, CarrierHarness.pinned(PIN));
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(estate, null);
            AuthorityRead.Bundle pinned = AuthorityRead.readAuthority(reads, Map.of("capabilityId", capability));
            estate.requests.clear();
            AuthorityRead.Bundle runner = AuthorityRead.readAuthority(reads,
                Map.of("capabilityId", CarrierHarness.RUN_DECLARED_GRAPH), true, "closure", true, pinned.mechanics(), null);
            check(mechanicReads(estate).contains(CarrierHarness.RUN_DECLARED_GRAPH), "another source reads its own mechanics");
            assertEquals(ESTATE_SNAPSHOT, runner.mechanics().get("snapshotId"), "the runner's own mechanics");
            estate.requests.clear();
            AuthorityRead.Bundle again = AuthorityRead.readAuthority(reads,
                Map.of("capabilityId", capability), true, "closure", true, pinned.mechanics(), null);
            check(!mechanicReads(estate).contains(capability), "the same source's mechanics save the read");
            check(again.mechanics() == pinned.mechanics(), "the supplied mechanics stand in as supplied");
        });

        suite.run("D11/D16: a warm envelope makes no port read the declaration cache could serve", () -> {
            DeclarationCache cache = new DeclarationCache();
            CarrierHarness.DeclaredEstate estate = estate(sources);
            estate.vocabulary = CarrierHarness.compileOperations(true);
            estate.contract = contract;
            List<Integer> reads = new ArrayList<>();
            List<Object> answers = new ArrayList<>();
            List<Object> evidence = new ArrayList<>();
            for (int envelope = 0; envelope < 3; envelope++) {
                int before = estate.requests.size();
                Map<String, Object> generation = new LinkedHashMap<>();
                generation.put("declarationGeneration", "g1");
                generation.put("snapshotId", PIN);
                DeclarationCache.Envelope declarations = cache.begin(generation);
                Map<String, Object> answer = CarrierHarness.deliver(CommandCarrier.Host.NONE, estate, declarations,
                    CarrierHarness.compileEnvelope(capability, null), null, null);
                reads.add(estate.requests.size() - before);
                answers.add(CommandCarrierConformanceSuite.semantic(answer));
                evidence.add(declarations.evidence().get("read"));
            }
            check(reads.get(0) > 0, "a cold envelope reads");
            assertJson(List.of(0, 0), reads.subList(1, 3), "warm envelopes read nothing through the port");
            assertJson(List.of(0L, 0L), evidence.subList(1, 3), "warm envelopes report no declaration read");
            assertJson(List.of(answers.get(0), answers.get(0)), answers.subList(1, 3), "a warm answer is the cold one");
        });

        // ---------------------------------------------------------- host provider bindings in a delivery

        Map<String, Object> fixture = object(Conformance.json(FIXTURE));
        Path program = HostModules.compile("host.program.HostProgram", HOST_PROGRAM);

        suite.run("D15: a delivered capability that binds a host-declared mechanic runs", () -> {
            Path authority = hostBindings(fixture, program, array(fixture.get("hostOverlayBindings")), hostProviders(program));
            Map<String, Object> delivery = invoke(fixture, object(fixture.get("deliveredHostMechanic")), runner(fixture, program),
                "conformance-host-echo", authority);
            terminatedWith(delivery, fixture.get("hostOutput"));
        });

        suite.run("D15: a host identity runs beside the estate runner's copy of its provider", () -> {
            Path authority = hostBindings(fixture, program, array(fixture.get("hostOverlayBindings")), hostProviders(program));
            Map<String, Object> runner = runner(fixture, program);
            terminatedWith(invoke(fixture, object(fixture.get("deliveredSharedV1")), runner, "conformance-shared-v1", authority),
                fixture.get("estateOutput"));
            terminatedWith(invoke(fixture, object(fixture.get("deliveredSharedV2")), runner, "conformance-shared-v2", authority),
                fixture.get("hostOutput"));
        });

        suite.run("D15: a host rule or provider for what the estate runner binds is refused by name", () -> {
            Map<String, Object> runner = runner(fixture, program);
            Map<String, Object> delivered = object(fixture.get("deliveredSharedV1"));
            List<Object> rules = new ArrayList<>(array(copy(fixture.get("hostOverlayBindings"))));
            rules.add(copy(fixture.get("hostRuleForTheEstateCopy")));
            IllegalStateException rule = expectThrows(IllegalStateException.class, () -> invoke(fixture, delivered, runner,
                "conformance-shared-v1", hostBindings(fixture, program, rules, hostProviders(program))), "host rule");
            assertEquals("SEMANTIC_EXECUTION_GRAPH_OVERLAY_BINDING_DUPLICATE:conformance-shared-port.v1", rule.getMessage(), "rule");
            List<Object> providers = new ArrayList<>(hostProviders(program));
            providers.add(answering(program, "conformance-shared", "host"));
            IllegalStateException provider = expectThrows(IllegalStateException.class, () -> invoke(fixture, delivered, runner,
                "conformance-shared-v1", hostBindings(fixture, program, array(fixture.get("hostOverlayBindings")), providers)),
                "host provider");
            assertEquals("PROVIDER_AUTHORITY_DUPLICATE:conformance-shared", provider.getMessage(), "provider");
        });
    }

    // ---------------------------------------------------------- harness

    /** python's estate for the compile delivery: the delivered sources and a compile-only runner, one session identity. */
    private static CarrierHarness.DeclaredEstate estate(Map<String, Object> sources) {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
            .source(CarrierHarness.capabilityId(sources), sources)
            .source(CarrierHarness.RUN_DECLARED_GRAPH, runnerSource(CarrierHarness.rootScenarioId(sources)));
        estate.identity = CarrierHarness.identity(ESTATE_SNAPSHOT);
        return estate;
    }

    private static CarrierHarness.DeclaredEstate served(Map<String, Object> sources, Map<String, Object> contract) {
        CarrierHarness.DeclaredEstate estate = estate(sources);
        estate.vocabulary = CarrierHarness.compileOperations(true);
        estate.contract = contract;
        return estate;
    }

    /** python's run-declared-graph for the compile delivery: one port, the kernel's compilation port. */
    private static Map<String, Object> runnerSource(String rootScenarioId) {
        Map<String, Object> runner = CarrierHarness.runDeclaredGraph(CarrierHarness.COMPILATION_PORT);
        runner.remove("capabilityId");
        runner.put("rootScenarioId", rootScenarioId);
        object(array(runner.get("executionAuthorities")).get(0)).put("owningScenarioId", rootScenarioId);
        return runner;
    }

    private static Map<String, Object> answer(Map<String, Object> identity) {
        Map<String, Object> answer = new LinkedHashMap<>();
        answer.put("recordsets", List.of(new ArrayList<>()));
        answer.putAll(identity);
        return answer;
    }

    private static Set<String> mechanicReads(CarrierHarness.DeclaredEstate estate) {
        Set<String> capabilities = new LinkedHashSet<>();
        for (Map<String, Object> request : estate.requests) {
            if ("mechanic-definitions".equals(request.get("readId"))) {
                capabilities.add(string(object(request.get("input")).get("capabilityId")));
            }
        }
        return capabilities;
    }

    /** A provider declared as a host declares one: a declared program answering {"from": <answer>}. */
    private static Map<String, Object> answering(Path program, String profileId, String answer) {
        Map<String, Object> provider = object(JsonDocuments.parse("""
            {"language": "java", "module": "host.program.HostProgram", "export": "answer",
             "effectClassification": "observation",
             "operations": [{"operationId": "answer", "parameters": [], "result": {"from": "value"},
                             "program": [{"bind": "value", "invocation": "answer",
                                          "arguments": [{"op": "literal", "value": "%s"}]}]}]}
            """.formatted(answer)));
        provider.put("providerProfileId", profileId);
        provider.put("assembly", program.toString());
        return provider;
    }

    /** A declared program that answers its input unchanged. */
    private static Map<String, Object> passing(Path program, String profileId) {
        Map<String, Object> provider = object(JsonDocuments.parse("""
            {"language": "java", "module": "host.program.HostProgram", "export": "answer",
             "effectClassification": "observation",
             "operations": [{"operationId": "pass", "parameters": [{"name": "request", "source": "input", "path": ""}],
                             "result": {"from": "request"}, "program": []}]}
            """));
        provider.put("providerProfileId", profileId);
        provider.put("assembly", program.toString());
        return provider;
    }

    private static List<Object> hostProviders(Path program) {
        return List.of(answering(program, "conformance-host-echo", "host"), answering(program, "conformance-shared.v2", "host"),
            passing(program, "conformance-host-pass"));
    }

    /** The estate's runner, with its own copy of the shared provider among its providers. */
    private static Map<String, Object> runner(Map<String, Object> fixture, Path program) {
        Map<String, Object> runner = object(copy(fixture.get("runDeclaredGraph")));
        for (Object binding : array(object(runner.get("interfaceAuthority")).get("portBindings"))) {
            if ("execute".equals(object(binding).get("portId"))) {
                array(object(object(binding).get("configuration")).get("providers")).add(answering(program, "conformance-shared", "estate"));
            }
        }
        return runner;
    }

    /** The host's provider authority: its overlay rules and declared providers (D15). */
    private static Path hostBindings(Map<String, Object> fixture, Path program, List<Object> rules, List<Object> providers)
        throws Exception {
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("overlayBindings", rules);
        authority.put("declaredProviders", providers);
        return CarrierHarness.hostAuthority("host-provider-bindings", authority);
    }

    /** A full invocation of the delivered capability, executed to its end. */
    private static Map<String, Object> invoke(Map<String, Object> fixture, Map<String, Object> delivered,
        Map<String, Object> runner, String capabilityId, Path authority) throws Exception {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
            .source(CarrierHarness.capabilityId(delivered), delivered)
            .source(CarrierHarness.RUN_DECLARED_GRAPH, runner);
        estate.identity = CarrierHarness.identity("snapshot:host-provider-bindings");
        estate.executionDelivery = object(fixture.get("executionDelivery"));
        Map<String, Object> request = CommandCarrierConformanceSuite.json(
            "{\"object\": \"capability\", \"verb\": \"invoke\", \"input\": {}}");
        request.put("subject", capabilityId);
        return InvocationBoot.invokeDeclaredCapability(new InvocationBoot.Invocation(request,
            new DeclaredReadPort.DeclaredReads(estate, null), Conformance.root()).providerAuthorityPath(authority));
    }

    /**
     * The delivered capability terminated with the expected output, and the graph
     * identity the delivery reports is the graph the run realized: one overlay,
     * from the runner's rules and the host's alike.
     */
    private static void terminatedWith(Map<String, Object> delivery, Object expected) {
        String text = Conformance.render(delivery);
        assertEquals("terminated", delivery.get("disposition"), text);
        Map<String, Object> result = object(object(delivery.get("outcome")).get("result"));
        assertJson(expected, result.get("outcome"), "the delivered output");
        Set<Object> realized = new LinkedHashSet<>();
        for (Object testimony : array(result.get("cellTestimony"))) realized.add(object(testimony).get("realizedGraphDigest"));
        Map<String, Object> graph = object(object(object(delivery.get("outcome")).get("evidence")).get("graph"));
        assertEquals(1, realized.size(), "one realized graph");
        check(realized.iterator().next() instanceof String, "a realized digest");
        assertEquals(realized.iterator().next(), graph.get("realizedGraphDigest"), "the evidence names the realized graph");
    }
}
