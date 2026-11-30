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
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.MechanicRegistry;
import scenario.kernel.platform.RequestNamedCapabilityInvocationProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * The request-named capability invocation corpora
 * (conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json
 * and identities.v1.json) and the nested capability observation corpus
 * (conformance/corpus/nested-capability-observation/nested-invocation.v1.json)
 * through the Java provider (python
 * tests/conformance/test_request_named_capability_invocation.py).
 *
 * <p>Where python feeds rows through a fake data access, the Java kernel takes
 * the same rows from a provider bound to the declared-read port (D17), carried
 * on the provider's context as {@code declaredReads}. Where python
 * monkeypatches the carrier's mechanic resolution, the test mechanic is bound
 * by a host provider authority. The child boot python reaches through a carrier
 * holding the parent's pinned session is reached here through the boot's
 * {@link InvocationBoot.DeliveryInvocation}: the conforming form of the branch
 * KV-001 records, with the child's authority read through the parent delivery's
 * own reads.
 */
public final class RequestNamedCapabilityInvocationConformanceSuite {
    static final String CORPUS = "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json";
    static final String IDENTITIES = "conformance/corpus/request-named-capability-invocation/identities.v1.json";
    static final String OBSERVATION_CORPUS = "conformance/corpus/nested-capability-observation/nested-invocation.v1.json";
    private static final Pattern RFC3339_UTC = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$");
    private static final Map<String, Object> CHILD_SOURCE = CommandCarrierConformanceSuite.json("""
        {"executionAuthorities": [{"owningScenarioId": "child", "operations": []}],
         "interfaceAuthority": {"portBindings": []}}
        """);
    private static final Map<String, Object> CHILD_BOOT_SOURCE = CommandCarrierConformanceSuite.json("""
        {"executionAuthorities": [{"owningScenarioId": "child",
           "operations": [{"kind": "invoke-port", "portId": "compile"}]}],
         "interfaceAuthority": {"portBindings": [
           {"portId": "compile", "platformCapabilityId": "test-compile", "configuration": {}}]}}
        """);

    private RequestNamedCapabilityInvocationConformanceSuite() {}

    /** The child boot's compile mechanic python monkeypatches into the carrier: the child's fixed graph. */
    public static final class ChildMechanics {
        private ChildMechanics() {}

        public static Object compileChild(Map<String, Object> configuration, Object state, Map<String, Object> context) {
            Map<String, Object> next = state instanceof Map<?, ?> map ? object(copy(map)) : new LinkedHashMap<>();
            next.put("canonicalGraph", CommandCarrierConformanceSuite.json(
                "{\"graphId\": \"graph:child-capability\", \"cells\": [], \"edges\": []}"));
            next.put("canonicalGraphDigest", "sha256:" + "a".repeat(64));
            return next;
        }
    }

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("REQUEST-NAMED CAPABILITY INVOCATION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = object(Conformance.json(CORPUS));
        Map<String, Object> identities = object(Conformance.json(IDENTITIES));
        Map<String, Object> observation = object(Conformance.json(OBSERVATION_CORPUS));
        Map<String, Object> configuration = object(corpus.get("configuration"));
        List<Map<String, Object>> refusals = family(corpus, "refuse");
        List<Map<String, Object>> outputs = family(corpus, "scenario-output");
        Path providers = InvocationProviders.hostAuthority("request-named", Map.of());
        Path childBoot = InvocationProviders.hostAuthority("request-named-child-boot", Map.of("eventPorts", List.of(
            CarrierHarness.eventPort("test-compile", ChildMechanics.class, "compileChild"))));

        suite.run("corpus counts match the declared vectors", () -> {
            Map<String, Object> counts = object(corpus.get("counts"));
            assertJson(counts.get("total"), array(corpus.get("vectors")).size(), "total");
            assertJson(counts.get("refuse"), refusals.size(), "refuse");
            assertJson(counts.get("scenario-output"), outputs.size(), "scenario-output");
            assertJson(observation.get("counts"), Map.of("total", array(observation.get("vectors")).size()), "observation total");
        });

        for (Map<String, Object> vector : refusals) {
            suite.run("refusal vector raises the declared code: " + vector.get("vectorId"), () -> {
                IllegalStateException refused = expectThrows(IllegalStateException.class,
                    () -> RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(
                        object(vector.get("configuration")), copy(vector.get("input")), chainHost(vector)), "refusal");
                assertEquals(vector.get("expectedCode"), refused.getMessage(), "code");
            });
        }

        for (Map<String, Object> vector : outputs) {
            suite.run("scenario-output vector resolves the declared output: " + vector.get("vectorId"), () ->
                assertJson(vector.get("expectedOutput"),
                    RequestNamedCapabilityInvocationProvider.scenarioOutput(copy(vector.get("outcome"))), "output"));
        }

        suite.run("the direct entry binds the declared envelope and threads the selection", () -> {
            CarrierHarness.DeclaredEstate estate = childEstate();
            Object envelope = RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(configuration,
                CommandCarrierConformanceSuite.json(
                    "{\"capabilityId\": \"child\", \"input\": {\"greeting\": \"hello\"}, \"namespace\": \"ns\", \"scenario\": \"sc\"}"),
                readsHost(estate));
            assertJson(CommandCarrierConformanceSuite.json(
                "{\"capabilityId\": \"child\", \"disposition\": \"terminated\", \"result\": {\"greeting\": \"hello\"}}"),
                envelope, "envelope");
            Map<String, Object> selection = selections(estate).get(0);
            assertEquals("child", selection.get("capabilityId"), "capabilityId");
            assertEquals("sc", selection.get("scenarioId"), "scenarioId");
            assertEquals("ns", selection.get("namespaceId"), "namespaceId");
        });

        suite.run("the direct entry binds the envelope at the declared dotted paths", () -> {
            Map<String, Object> dotted = object(copy(configuration));
            dotted.put("capabilityIdPath", "envelope.capabilityId");
            dotted.put("resultPath", "envelope.result");
            Object envelope = RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(dotted,
                CommandCarrierConformanceSuite.json(
                    "{\"envelope\": {\"capabilityId\": \"child\"}, \"input\": {\"greeting\": \"hello\"}}"),
                readsHost(childEstate()));
            assertJson(CommandCarrierConformanceSuite.json(
                "{\"envelope\": {\"capabilityId\": \"child\", \"result\": {\"greeting\": \"hello\"}}, \"disposition\": \"terminated\"}"),
                envelope, "envelope");
        });

        suite.run("the scheduler factory returns the outcome value shape and leaves the carrier unchanged", () -> {
            SemanticExecutionGraphScheduler.Provider provider =
                RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(readsHost(childEstate()));
            Map<String, Object> carrier = CommandCarrierConformanceSuite.json(
                "{\"capabilityId\": \"child\", \"input\": {\"greeting\": \"hello\"}}");
            Map<String, Object> binding = new LinkedHashMap<>();
            binding.put("portId", "sda-cli-invoke-port");
            binding.put("platformCapabilityId", "sda-node-consumer-runtime.v1");
            binding.put("configuration", configuration);
            SemanticExecutionGraphScheduler.ProviderOutcome outcome = provider.execute(carrier,
                cell(null, null, null, Map.of("binding", binding), null));
            assertJson(CommandCarrierConformanceSuite.json(
                "{\"capabilityId\": \"child\", \"disposition\": \"terminated\", \"result\": {\"greeting\": \"hello\"}}"),
                outcome.outcomeValue(), "outcomeValue");
            assertJson(CommandCarrierConformanceSuite.json("{\"capabilityId\": \"child\", \"input\": {\"greeting\": \"hello\"}}"),
                carrier, "the carrier is unchanged");
        });

        suite.run("the nested admission publishes the declared child identity and mints its root", () -> {
            Map<String, Object> vector = vector(observation, "admission-carries-child-identity-and-parent-cell-linkage");
            Map<String, Object> nested = object(vector.get("nested"));
            Map<String, Object> invoking = object(vector.get("invoking"));
            List<Map<String, Object>> observed = new ArrayList<>();
            Map<String, Object> host = readsHost(childEstate());
            host.put("onObservation", (java.util.function.Consumer<Map<String, Object>>) observed::add);
            Map<String, Object> carrier = new LinkedHashMap<>();
            carrier.put("capabilityId", nested.get("capabilityId"));
            carrier.put("namespace", nested.get("namespaceId"));
            carrier.put("scenario", nested.get("scenarioId"));
            carrier.put("input", Map.of("greeting", "hello"));
            RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(host)
                .execute(carrier, invokingCell(invoking, configuration));
            assertEquals(1, observed.size(), "one admission");
            Map<String, Object> admission = observed.get(0);
            for (Object member : array(observation.get("requiredAdmissionEventFields"))) {
                check(admission.containsKey(string(member)), "required member " + member);
            }
            Map<String, Object> expected = object(vector.get("expected"));
            for (String member : List.of("observationType", "capabilityId", "namespaceId", "scenarioId", "rootExecutionId",
                "parentRootExecutionId", "invokingCellId", "invokingCellExecutionId")) {
                assertEquals(expected.get(member), admission.get(member), member);
            }
            check(admission.get("observedAt") instanceof String text && !text.isEmpty(), "observedAt");
            assertEquals("nested:" + invoking.get("cellExecutionId"), admission.get("rootExecutionId"),
                observation.get("childRootExecutionIdConvention") + "");
        });

        suite.run("repeated invocations of one graph mint distinct child roots", () -> {
            Map<String, Object> vector = vector(observation, "repeated-invocations-mint-distinct-child-roots");
            List<Object> roots = new ArrayList<>();
            for (Object invoking : array(vector.get("invoking"))) {
                List<Map<String, Object>> observed = new ArrayList<>();
                Map<String, Object> host = readsHost(childEstate());
                host.put("onObservation", (java.util.function.Consumer<Map<String, Object>>) observed::add);
                Map<String, Object> carrier = new LinkedHashMap<>();
                carrier.put("capabilityId", object(vector.get("nested")).get("capabilityId"));
                carrier.put("input", new LinkedHashMap<>());
                RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(host)
                    .execute(carrier, invokingCell(object(invoking), configuration));
                roots.add(observed.get(0).get("rootExecutionId"));
            }
            assertJson(vector.get("expectedRoots"), roots, "roots");
        });

        // The nested child boot runs through the boot it re-enters, on the parent
        // delivery's reads: the child's declared outcome resolution emits its
        // return fact at the child root, never the parent root, and a no-cell
        // child carries its own captured run default root.

        suite.run("a nested child boot emits its own return fact under the nested root", () -> {
            List<Map<String, Object>> observed = new ArrayList<>();
            Object envelope = RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(
                    childBootHost(childBoot, observed))
                .execute(CommandCarrierConformanceSuite.json("{\"capabilityId\": \"child-capability\", \"input\": {}}"),
                    cell("graph:nested-ingress-parent", "cell:nested-ingress", "execution:cell:nested-ingress",
                        Map.of("binding", Map.of("configuration", configuration)), "execution:root:nested-ingress"))
                .outcomeValue();
            assertEquals("terminated", object(envelope).get("disposition"), "disposition");
            List<Object> types = new ArrayList<>();
            for (Map<String, Object> event : observed) types.add(event.get("observationType"));
            check(types.contains("nested-capability-invocation.v1"), "the nested admission rides the channel");
            check(types.contains("execution-graph-captured.v1"), "the child's plan capture happened");
            check(!types.contains("execution-ingress-capture.v1"), "a nested child never carries the process-ingress admission");
            List<Map<String, Object>> returns = ofType(observed, "execution-outcome-returned.v1");
            assertEquals(1, returns.size(), "the child boot emits exactly one return fact for its instance");
            assertEquals("return", returns.get(0).get("kind"), "kind");
            assertEquals("nested:execution:cell:nested-ingress", returns.get(0).get("rootExecutionId"),
                "the child return carries its own nested root");
            for (String member : List.of("runId", "recordedAt", "eventId", "admissionRef", "authorityRevision")) {
                check(!returns.get(0).containsKey(member), member);
            }
        });

        suite.run("the no-cell child boot emits its return fact under its own default root", () -> {
            List<Map<String, Object>> observed = new ArrayList<>();
            Object envelope = RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(configuration,
                CommandCarrierConformanceSuite.json("{\"capabilityId\": \"child-capability\", \"input\": {}}"),
                childBootHost(childBoot, observed));
            assertEquals("terminated", object(envelope).get("disposition"), "disposition");
            List<Map<String, Object>> returns = ofType(observed, "execution-outcome-returned.v1");
            assertEquals(1, returns.size(), "the child boot emits exactly one return fact for its instance");
            assertEquals("return", returns.get(0).get("kind"), "kind");
            assertEquals("execution:graph:child-capability", returns.get(0).get("rootExecutionId"),
                "the no-cell child return carries the child's own captured run default root");
        });

        // ---------------------------------------------------------- the registry identities

        suite.run("the registry declares the request-named profiles and direct event ports", () -> {
            Map<String, Object> registry = InvocationProviders.registry(providers);
            Map<String, List<Object>> declared = InvocationProviders.registryEntries();
            for (Object entry : declared.get("schedulerProviders")) {
                assertJson(entry, entry(registry, "schedulerProviders", "providerProfileId", object(entry).get("providerProfileId")),
                    "scheduler provider " + object(entry).get("providerProfileId"));
            }
            for (Object entry : declared.get("eventPorts")) {
                if (!InvocationProviders.REQUEST_NAMED_MODULE.equals(object(entry).get("providerModule"))) continue;
                assertJson(entry, entry(registry, "eventPorts", "platformCapabilityId", object(entry).get("platformCapabilityId")),
                    "event port " + object(entry).get("platformCapabilityId"));
            }
            check(MechanicRegistry.unresolvedEntries(registry, Conformance.root()).isEmpty(),
                "every entry resolves to a public java export: " + MechanicRegistry.unresolvedEntries(registry, Conformance.root()));
        });

        suite.run("every identity of the request-named body is the same registry entry", () -> {
            Map<String, Object> registry = InvocationProviders.registry(providers);
            List<Object> profiles = new ArrayList<>();
            for (Object identity : array(identities.get("schedulerProfiles"))) {
                Map<String, Object> entry = entry(registry, "schedulerProviders", "providerProfileId",
                    object(identity).get("providerProfileId"));
                Map<String, Object> shape = new LinkedHashMap<>();
                for (String member : List.of("providerModule", "providerExport", "factory", "effectClassification")) {
                    shape.put(member, entry.get(member));
                }
                profiles.add(shape);
            }
            for (Object profile : profiles) assertJson(profiles.get(0), profile, "one scheduler body");
            List<Object> ports = new ArrayList<>();
            for (Object identity : array(identities.get("directPorts"))) {
                Map<String, Object> entry = entry(registry, "eventPorts", "platformCapabilityId",
                    object(identity).get("platformCapabilityId"));
                Map<String, Object> shape = new LinkedHashMap<>();
                for (String member : List.of("kind", "providerModule", "providerExport", "invocation")) shape.put(member, entry.get(member));
                ports.add(shape);
            }
            for (Object port : ports) assertJson(ports.get(0), port, "one direct port body");
        });

        for (Map<String, Object> vector : refusals) {
            suite.run("every scheduler profile raises the refusal from a bound cell and a for-each body: " + vector.get("vectorId"), () -> {
                Map<String, SemanticExecutionGraphScheduler.Provider> resolved = MechanicRegistry.resolveSchedulerProviders(
                    InvocationProviders.registry(providers), chainHost(vector), Conformance.root());
                for (Object identity : array(identities.get("schedulerProfiles"))) {
                    String profileId = string(object(identity).get("providerProfileId"));
                    SemanticExecutionGraphScheduler.Provider provider = resolved.get(profileId);
                    check(provider != null, "the registry resolves " + profileId);
                    for (Object invoking : array(identities.get("invokingContexts"))) {
                        String contextId = string(object(invoking).get("contextId"));
                        // A bound cell carries its port binding's configuration; a for-each
                        // body carries only the fold cell's own configuration.
                        SemanticExecutionGraphScheduler.ExecutionContext context = "fold-body".equals(contextId)
                            ? new SemanticExecutionGraphScheduler.ExecutionContext(null, null, null, null, profileId,
                                object(copy(vector.get("configuration"))), null, null, 0)
                            : cell(null, null, null, Map.of("binding", Map.of("configuration", copy(vector.get("configuration")))), null);
                        IllegalStateException refused = expectThrows(IllegalStateException.class,
                            () -> provider.execute(copy(vector.get("input")), context), profileId + " " + contextId);
                        assertEquals(vector.get("expectedCode"), refused.getMessage(), profileId + " " + contextId);
                    }
                }
            });
        }

        for (Map<String, Object> vector : refusals) {
            suite.run("every direct port raises the refusal: " + vector.get("vectorId"), () -> {
                for (Object identity : array(identities.get("directPorts"))) {
                    Object capabilityId = object(identity).get("platformCapabilityId");
                    MechanicRegistry.Binding mechanic = MechanicRegistry.resolvePlatformBinding(
                        Map.of("platformCapabilityId", capabilityId), InvocationProviders.registry(providers),
                        "configuration", Conformance.root());
                    check(mechanic != null, "the registry resolves " + capabilityId);
                    IllegalStateException refused = expectThrows(IllegalStateException.class, () -> mechanic.invoke(
                        object(copy(vector.get("configuration"))), copy(vector.get("input")), chainHost(vector)), capabilityId + "");
                    assertEquals(vector.get("expectedCode"), refused.getMessage(), capabilityId + "");
                }
            });
        }
    }

    // ---------------------------------------------------------- harness

    private static List<Map<String, Object>> family(Map<String, Object> corpus, String family) {
        List<Map<String, Object>> vectors = new ArrayList<>();
        for (Object vector : array(corpus.get("vectors"))) if (family.equals(object(vector).get("family"))) vectors.add(object(vector));
        return vectors;
    }

    static Map<String, Object> vector(Map<String, Object> corpus, String vectorId) {
        for (Object vector : array(corpus.get("vectors"))) if (vectorId.equals(object(vector).get("vectorId"))) return object(vector);
        throw new AssertionError("no vector " + vectorId);
    }

    private static Map<String, Object> chainHost(Map<String, Object> vector) {
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("invocationChain", vector.get("invocationChain") instanceof List<?> chain ? new ArrayList<>(chain) : new ArrayList<>());
        return host;
    }

    /** python's fake data access: the child capability's authority, an empty answer for every other read. */
    static CarrierHarness.DeclaredEstate childEstate() {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate();
        estate.defaultGraphSource = object(copy(CHILD_SOURCE));
        estate.defaultScenarioId = "child";
        return estate;
    }

    /** A carrier that holds the delivery's declared reads and no boot: the declared-operations route. */
    static Map<String, Object> readsHost(DeclaredReadPort.Provider estate) {
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("sdaRoot", Conformance.root().toString());
        host.put("declaredReads", new DeclaredReadPort.DeclaredReads(estate, null));
        host.put("invocationChain", new ArrayList<>());
        return host;
    }

    /** python's child-boot host: the boot a nested child re-enters, over the child estate's reads. */
    private static Map<String, Object> childBootHost(Path authority, List<Map<String, Object>> observed) {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate();
        estate.defaultGraphSource = object(copy(CHILD_BOOT_SOURCE));
        estate.defaultScenarioId = "child";
        Map<String, Object> host = readsHost(estate);
        DeclaredReadPort.DeclaredReads reads = (DeclaredReadPort.DeclaredReads) host.get("declaredReads");
        host.put(InvocationBoot.DELIVERY_INVOCATION, InvocationBoot.deliveryInvocation(
            new InvocationBoot.Invocation(null, reads, Conformance.root()).providerAuthorityPath(authority)));
        host.put("onObservation", (java.util.function.Consumer<Map<String, Object>>) observed::add);
        return host;
    }

    static List<Map<String, Object>> selections(CarrierHarness.DeclaredEstate estate) {
        List<Map<String, Object>> selections = new ArrayList<>();
        for (Map<String, Object> request : estate.requests) {
            if ("capability-authority".equals(request.get("readId"))) selections.add(object(request.get("input")));
        }
        return selections;
    }

    static SemanticExecutionGraphScheduler.ExecutionContext cell(
        String graphId, String cellId, String cellExecutionId, Map<String, Object> configuration, String rootExecutionId
    ) {
        return new SemanticExecutionGraphScheduler.ExecutionContext(graphId, cellId, cellExecutionId, rootExecutionId, null,
            configuration == null ? null : object(copy(configuration)), null, null, null);
    }

    static SemanticExecutionGraphScheduler.ExecutionContext invokingCell(Map<String, Object> invoking, Map<String, Object> configuration) {
        return cell("graph:parent-capability", string(invoking.get("cellId")), string(invoking.get("cellExecutionId")),
            Map.of("binding", Map.of("configuration", configuration)), string(invoking.get("rootExecutionId")));
    }

    static List<Map<String, Object>> ofType(List<Map<String, Object>> facts, String type) {
        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map<String, Object> fact : facts) if (type.equals(fact.get("observationType"))) matched.add(fact);
        return matched;
    }

    private static Map<String, Object> entry(Map<String, Object> registry, String section, String identity, Object id) {
        for (Object entry : array(registry.get(section))) if (id.equals(object(entry).get(identity))) return object(entry);
        throw new AssertionError(section + " declares no " + id);
    }

    static Object parse(String text) {
        return JsonDocuments.parse(text);
    }
}
