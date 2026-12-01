package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.io.StringReader;
import java.io.StringWriter;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collections;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.DeliveryLifetime;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.platform.RequestNamedCapabilityInvocationProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Declared-read port rule D18, the delivery lifetime
 * (conformance/declared-read-port/delivery-lifetime.v1.json): the port provider's
 * context and every provider the configured capability's graph realizes carry
 * one lifetime per delivery, and its releases run once when the delivery ends.
 * Beyond the shared cases, java proves the seams it owns: the resident
 * generation read is sent within the envelope's lifetime, and the resident loop
 * ends each envelope's lifetime, also when its work fails.
 */
public final class DeliveryLifetimeConformanceSuite {
    private static final String FIXTURE = "conformance/declared-read-port/delivery-lifetime.v1.json";

    private DeliveryLifetimeConformanceSuite() {}

    /** The probe host provider of the shared fixture: a factory that numbers the lifetimes it meets. */
    public static final class LifetimeProbe {
        public static final List<String> EVENTS = Collections.synchronizedList(new ArrayList<>());
        private static final Map<Object, Integer> NUMBERS = new IdentityHashMap<>();
        private static volatile Object answer;

        private LifetimeProbe() {}

        static synchronized void reset(Object document) {
            EVENTS.clear();
            NUMBERS.clear();
            answer = document;
        }

        @SuppressWarnings("unchecked")
        public static SemanticExecutionGraphScheduler.Provider create(Map<String, Object> context) {
            Object lifetime = context.get(DeliveryLifetime.CONTEXT_MEMBER);
            int number;
            synchronized (LifetimeProbe.class) {
                Integer known = NUMBERS.get(lifetime);
                if (known == null) {
                    number = NUMBERS.size() + 1;
                    NUMBERS.put(lifetime, number);
                    int released = number;
                    ((Consumer<AutoCloseable>) lifetime).accept(() -> EVENTS.add("release:" + released));
                } else {
                    number = known;
                }
            }
            int reading = number;
            return (input, graph) -> {
                EVENTS.add("read:" + reading);
                return new SemanticExecutionGraphScheduler.ProviderOutcome(copy(answer));
            };
        }
    }

    /** The child capability's port: it records the lifetime its context carries. */
    public static final class LifetimeChild {
        static final String PORT = "conformance-lifetime-child-probe.v1";
        static final List<Object> SEEN = Collections.synchronizedList(new ArrayList<>());

        private LifetimeChild() {}

        public static Object probe(Map<String, Object> configuration, Object input, Map<String, Object> context) {
            SEEN.add(context == null ? null : context.get(DeliveryLifetime.CONTEXT_MEMBER));
            return input;
        }
    }

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DELIVERY LIFETIME");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> fixture = object(Conformance.json(FIXTURE));
        Map<String, Object> atThePort = object(Conformance.json(string(fixture.get("atThePort"))));
        Object document = JsonDocuments.parse(string(object(atThePort.get("document")).get("text")));

        for (Object raw : array(fixture.get("deliveries"))) {
            Map<String, Object> declared = object(raw);
            suite.run("D18 deliveries: " + declared.get("caseId"), () -> {
                LifetimeProbe.reset(document);
                DeclaredReadPort.Provider provider = DeclaredReadPort.resolve(Conformance.root(), probedAtThePort(atThePort));
                for (Object reads : array(declared.get("reads"))) {
                    DeclaredReadPort.DeclaredReads delivery = new DeclaredReadPort.DeclaredReads(provider, null);
                    check(delivery.lifetime() != null, "the delivery has a lifetime");
                    for (int index = 0; index < ((Number) reads).intValue(); index++) {
                        assertJson(document, delivery.read("execution-delivery", null, null), "the probe answers");
                    }
                    delivery.end();
                }
                assertJson(declared.get("events"), new ArrayList<>(LifetimeProbe.EVENTS), "events");
            });
        }

        for (Object raw : array(fixture.get("lifetime"))) {
            Map<String, Object> declared = object(raw);
            suite.run("D18 lifetime: " + declared.get("caseId"), () -> {
                List<String> released = new ArrayList<>();
                DeliveryLifetime lifetime = new DeliveryLifetime();
                for (Object name : array(declared.get("register"))) lifetime.accept(release(String.valueOf(name), released));
                lifetime.end();
                if (Boolean.TRUE.equals(declared.get("endTwice"))) lifetime.end();
                for (Object name : declared.get("registerAfterEnd") == null ? List.of() : array(declared.get("registerAfterEnd"))) lifetime.accept(release(String.valueOf(name), released));
                assertJson(declared.get("released"), released, "released");
            });
        }

        suite.run("D18: the port provider's context carries the delivery's lifetime, and each delivery has its own", () -> {
            List<Object> seen = new ArrayList<>();
            DeclaredReadPort.Provider provider = (request, context) -> {
                seen.add(context.get(DeliveryLifetime.CONTEXT_MEMBER));
                return Map.of("recordsets", List.of());
            };
            DeclaredReadPort.DeclaredReads first = new DeclaredReadPort.DeclaredReads(provider, null);
            first.read("execution-delivery", null, null);
            first.read("capability-authority", Map.of("capabilityId", "c"), null);
            DeclaredReadPort.DeclaredReads second = new DeclaredReadPort.DeclaredReads(provider, null);
            second.read("execution-delivery", null, null);
            check(seen.get(0) == first.lifetime() && seen.get(1) == first.lifetime(), "one lifetime for one delivery");
            check(seen.get(2) == second.lifetime() && second.lifetime() != first.lifetime(), "another for the next");
        });

        suite.run("D18: a request-named child on the parent's reads gives the parent's lifetime to its ports", () -> {
            LifetimeChild.SEEN.clear();
            Map<String, Object> child = new LinkedHashMap<>();
            child.put("capabilityId", "lifetime-child");
            child.put("rootScenarioId", "lifetime-child");
            child.put("executionAuthorities", List.of(Map.of("owningScenarioId", "lifetime-child",
                "operations", List.of(Map.of("kind", "invoke-port", "portId", "probe")))));
            child.put("interfaceAuthority", Map.of("portBindings", List.of(Map.of("portId", "probe",
                "platformCapabilityId", LifetimeChild.PORT, "configuration", Map.of()))));
            CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate().source("lifetime-child", child);
            estate.identity = CarrierHarness.identity("snapshot:delivery-lifetime");
            Path authority = CarrierHarness.hostAuthority("lifetime-child",
                Map.of("eventPorts", List.of(CarrierHarness.eventPort(LifetimeChild.PORT, LifetimeChild.class, "probe"))));
            DeliveryLifetime parent = new DeliveryLifetime();
            Map<String, Object> host = new LinkedHashMap<>();
            host.put("sdaRoot", Conformance.root().toString());
            host.put("declaredReads", new DeclaredReadPort.DeclaredReads(estate, null));
            host.put("invocationChain", new ArrayList<>());
            host.put("providerAuthorityPath", authority.toString());
            host.put(DeliveryLifetime.CONTEXT_MEMBER, parent);
            Map<String, Object> configuration = new LinkedHashMap<>();
            configuration.put("capabilityIdPath", "capabilityId");
            configuration.put("requestPath", "input");
            configuration.put("resultPath", "result");
            configuration.put("authoritySource", "DATABASE");
            configuration.put("lineageMode", "retain-nested-execution");
            RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(configuration,
                Map.of("capabilityId", "lifetime-child", "input", Map.of()), host);
            check(LifetimeChild.SEEN.size() == 1 && LifetimeChild.SEEN.get(0) == parent,
                "the child's port carried the parent's lifetime: " + LifetimeChild.SEEN);
        });

        suite.run("D18/D11: the resident generation read is sent within the envelope's lifetime", () -> {
            List<Object> seen = new ArrayList<>();
            DeclaredReadPort.Provider provider = (request, context) -> {
                seen.add(context.get(DeliveryLifetime.CONTEXT_MEMBER));
                Map<String, Object> row = new LinkedHashMap<>();
                row.put("reuse_key", "k");
                row.put("declaration_generation", 7);
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("recordsets", List.of(List.of(row)));
                result.put("snapshotId", "s");
                return result;
            };
            DeliveryLifetime lifetime = new DeliveryLifetime();
            Map<String, Object> generation = KernelEntry.declarationGeneration(provider, lifetime);
            assertEquals(7, generation.get("declarationGeneration"), "generation");
            check(seen.size() == 1 && seen.get(0) == lifetime, "the envelope's own lifetime");
        });

        suite.run("D18: the resident loop ends each envelope's lifetime after its work, also when the work fails", () -> {
            List<String> released = Collections.synchronizedList(new ArrayList<>());
            ResidentDelivery.Executor executor = (envelope, reads, delivery, setup, started) -> {
                String name = String.valueOf(object(object(envelope).get("request")).get("subject"));
                reads.lifetime().accept(() -> released.add(name));
                if ("failing".equals(name)) throw new IllegalStateException("WORK_FAILED");
                return Map.of("disposition", "terminated");
            };
            String input = ResidentHarness.line(ResidentHarness.inputEnvelope(Map.<String, Object>of("name", "first")))
                + ResidentHarness.line(ResidentHarness.inputEnvelope(Map.<String, Object>of("name", "failing")));
            StringWriter output = new StringWriter();
            int exit = ResidentDelivery.run(new ResidentDelivery.Request(new StringReader(input), output, 10000, 1, 1,
                KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES, Conformance.root(), EntryHarness::emptySlot, executor, false, null, null));
            assertEquals(0, exit, "exit: " + output);
            assertJson(List.of("first", "failing"), new ArrayList<>(released), "each envelope's release ran once");
            check(output.toString().contains("WORK_FAILED"), "the failure is the envelope's own: " + output);
        });
    }

    /** A release that records its name, or fails when the name starts with '!'. */
    private static AutoCloseable release(String name, List<String> released) {
        return () -> {
            if (name.startsWith("!")) throw new IllegalStateException("RELEASE_FAILED:" + name);
            released.add(name);
        };
    }

    /** The pinned-document host authority with its runner carried and its document provider replaced by the probe. */
    private static Path probedAtThePort(Map<String, Object> atThePort) throws Exception {
        Map<String, Object> configured = new LinkedHashMap<>();
        configured.put("graphSource", copy(atThePort.get("hostCapability")));
        configured.put("runnerGraphSource", copy(atThePort.get("runnerGraphSource")));
        Map<String, Object> port = CarrierHarness.eventPort(DeclaredReadPort.DECLARED_READ_PORT_ID,
            RequestNamedCapabilityInvocationProvider.class, "invokeConfiguredCapability");
        port.put("configuration", configured);
        Map<String, Object> probe = new LinkedHashMap<>();
        probe.put("providerProfileId", atThePort.get("hostProviderProfileId"));
        probe.put("language", "java");
        probe.put("providerModule", LifetimeProbe.class.getName());
        probe.put("providerExport", "create");
        probe.put("factory", true);
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("eventPorts", List.of(port));
        authority.put("overlayBindings", copy(atThePort.get("hostOverlayBindings")));
        authority.put("declaredProviders", List.of(probe));
        return CarrierHarness.hostAuthority("delivery-lifetime", authority);
    }
}
