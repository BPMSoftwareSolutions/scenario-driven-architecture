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
import java.util.function.Consumer;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.AuthorityRead;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.ExecutionFactEnvelope;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority;
import scenario.kernel.platform.RequestNamedCapabilityInvocationProvider;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Nested invocation as the resolver's recursion (ADR-0019 section 7): the cases
 * earlier waves deferred to the generic capability-invocation provider, and the
 * nested invocation run end to end through the boot a delivery runs.
 *
 * <ul>
 *   <li>python test_trusted_invocation_authority.py, the three carrier cases that
 *   drive the provider (csharp TrustedInvocationCarrierTests): the child request
 *   is observed at the boot seam the child re-enters, where python monkeypatches
 *   {@code invoke_declared_capability_in_session} and csharp binds its
 *   {@code SessionInvocation} delegate;</li>
 *   <li>python test_execution_fact_envelope.py, the nested admission envelope and
 *   repeated nested invocations' distinct roots;</li>
 *   <li>python test_declared_read_port.py, the request-named dispatch that
 *   assembles its capability from its own source (D10) and the configured
 *   capability without a graph source (D13), plus the D17 form of D13 java holds:
 *   a configured capability bound at the port has no reads of its own, and run on
 *   a delivery's reads it runs through the declared graph runner;</li>
 *   <li>conformance/declared-read-port/pinned-document-at-the-port.v1.json, as
 *   every producer replays it: a configured capability bound at the port with
 *   its runner carried (D13 runnerGraphSource) answers a read from a pinned
 *   document through the host's java program, with no read of its own; a
 *   document under another pin answers no result (D3), a carried runner composes
 *   no other scenario, and a runner that is not an object is refused;</li>
 *   <li>a capability whose graph cell invokes another capability through
 *   {@code generic-capability-invocation-provider.v1}, run through the boot on one
 *   delivery's reads: the nested admission, the child's own root, the return fact
 *   per root, testimony forwarding, a trusted context narrowed into the child and
 *   re-verified by the child's boot, a child outside the grant refused before any
 *   child read, and a composition cycle refused.</li>
 * </ul>
 */
public final class NestedInvocationConformanceSuite {
    private static final Pattern RFC3339_UTC = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$");
    private static final List<String> HOST_STAMPED = List.of("runId", "recordedAt", "eventId");
    private static final List<String> NEVER_SYNTHESIZED = List.of("admissionRef", "authorityRevision");
    private static final String CHANNEL_KEY = "conformance-channel-key-0001";
    private static final String KEY_ID = "conformance-channel";
    private static final String NOW = "2026-10-14T00:30:00.000Z";
    private static final String PIN = "sha256:" + "2".repeat(64);
    private static final String ESTATE_SNAPSHOT = "snapshot:declared-read-port";
    private static final String FIXTURE = "conformance/declared-read-port/host-provider-bindings-in-delivery.v1.json";
    private static final String AT_THE_PORT = "conformance/declared-read-port/declared-capability-at-the-port.v1.json";
    private static final String PINNED_AT_THE_PORT = "conformance/declared-read-port/pinned-document-at-the-port.v1.json";
    private static final String PARENT = "conformance-nested-parent";
    private static final String CHILD = "conformance-host-echo";
    private static final String NESTED_PORT = "conformance-nested-invocation-port.v1";
    private static final String GENERIC_PROVIDER = "generic-capability-invocation-provider.v1";
    private static final String HOST_PROGRAM =
        "package host.nested;\n"
        + "import java.util.LinkedHashMap;\nimport java.util.Map;\n"
        + "public final class HostProgram {\n"
        + "  public static Map<String, Object> answer(Object value) {\n"
        + "    Map<String, Object> answered = new LinkedHashMap<>();\n"
        + "    answered.put(\"from\", value);\n"
        + "    return answered;\n"
        + "  }\n"
        + "}\n";

    private NestedInvocationConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("NESTED INVOCATION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> configuration = InvocationProviders.configuration();
        Map<String, Object> observation = object(Conformance.json(RequestNamedCapabilityInvocationConformanceSuite.OBSERVATION_CORPUS));
        Map<String, String> kinds = ExecutionFactEnvelope.kinds();

        // ---------------------------------------------------------- trusted carrier (python test_trusted_invocation_authority.py)

        suite.run("trusted carrier: a carrier without a verified context passes no trusted context to the child", () -> {
            List<Map<String, Object>> children = new ArrayList<>();
            Object outcome = RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(
                    capturingHost(children, null, null))
                .execute(carrier("child-capability", "sidefx:capabilities"), bound(configuration)).outcomeValue();
            assertEquals(1, children.size(), "the child was invoked");
            check(!children.get(0).containsKey("trustedContext"), "no trusted context");
            assertEquals("child-capability", children.get(0).get("subject"), "subject");
            assertEquals("terminated", object(outcome).get("disposition"), "disposition");
            assertJson(7, object(outcome).get("result"), "result");
        });

        suite.run("trusted carrier: a verified carrier narrows the parent context into a child inheritance wrapper", () -> {
            Map<String, Object> sealed = sealedParent();
            Map<String, Object> allow = parentDecision(sealed);
            assertEquals("allow", allow.get("disposition"), "the parent is allowed");
            List<Map<String, Object>> children = new ArrayList<>();
            RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(
                    capturingHost(children, sealed, allow))
                .execute(carrier("apply-declared-change", "sidefx:capabilities"), bound(configuration));
            Map<String, Object> child = children.get(0);
            Map<String, Object> wrapper = object(child.get("trustedContext"));
            assertJson(List.of("authority", "budgets", "delegationType", "inheritedFrom", "parent", "scope"),
                wrapper.keySet().stream().sorted().toList(), "wrapper members");
            assertEquals(TrustedInvocationAuthority.TRUSTED_INVOCATION_INHERITANCE_VERSION, wrapper.get("delegationType"), "delegationType");
            assertEquals("context:subject-alpha:session-1", wrapper.get("inheritedFrom"), "inheritedFrom");
            assertJson(framing("apply-declared-change"), wrapper.get("scope"), "the child's exact framing");
            assertJson(budgets(1, 5, 30000), wrapper.get("budgets"), "the granted budgets");
            assertEquals("generation:7", object(wrapper.get("authority")).get("generation"), "generation");
            assertEquals(TrustedInvocationAuthority.trustedInvocationRequestDigest(child),
                object(wrapper.get("authority")).get("requestDigest"), "the child request digest");
            check(!wrapper.containsKey("seal") && !wrapper.containsKey("contextRef"), "never the raw parent context");
            assertJson(sealed, wrapper.get("parent"), "the parent reference");
            // The child boot re-verifies the inherited wrapper against the child framing.
            Map<String, Object> childDecision = TrustedInvocationAuthority.verifyTrustedInvocation(wrapper,
                framing("apply-declared-change"),
                authority("generation:7", TrustedInvocationAuthority.trustedInvocationRequestDigest(child)), channel());
            assertEquals("allow", childDecision.get("disposition"), "the child is allowed");
            assertEquals("context:subject-alpha:session-1", childDecision.get("inheritedFrom"), "inheritedFrom");
            assertEquals("apply-declared-change", childDecision.get("capabilityId"), "capabilityId");
        });

        suite.run("trusted carrier: a child framing outside the parent grant refuses before any child execution", () -> {
            Map<String, Object> sealed = sealedParent();
            Map<String, Object> allow = parentDecision(sealed);
            List<Map<String, Object>> children = new ArrayList<>();
            SemanticExecutionGraphScheduler.Provider provider =
                RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(capturingHost(children, sealed, allow));
            RuntimeException notGranted = expectThrows(RuntimeException.class,
                () -> provider.execute(carrier("not-granted-capability", "sidefx:capabilities"), bound(configuration)), "not granted");
            assertEquals(TrustedInvocationAuthority.TRUSTED_CONTEXT_SCOPE_MISMATCH, notGranted.getMessage(), "not granted");
            RuntimeException outside = expectThrows(RuntimeException.class,
                () -> provider.execute(carrier("apply-declared-change", "other:capabilities"), bound(configuration)), "namespace");
            assertEquals(TrustedInvocationAuthority.TRUSTED_CONTEXT_SCOPE_MISMATCH, outside.getMessage(), "namespace outside");
            check(children.isEmpty(), "no child was invoked");
        });

        // ---------------------------------------------------------- nested admission (python test_execution_fact_envelope.py)

        suite.run("execution facts: the emitted nested admission carries the declared envelope", () -> {
            Map<String, Object> vector = RequestNamedCapabilityInvocationConformanceSuite.vector(observation,
                "admission-carries-child-identity-and-parent-cell-linkage");
            Map<String, Object> nested = object(vector.get("nested"));
            Map<String, Object> invoking = object(vector.get("invoking"));
            List<Map<String, Object>> observed = new ArrayList<>();
            Map<String, Object> carrier = new LinkedHashMap<>();
            carrier.put("capabilityId", nested.get("capabilityId"));
            carrier.put("namespace", nested.get("namespaceId"));
            carrier.put("scenario", nested.get("scenarioId"));
            carrier.put("input", Map.of("greeting", "hello"));
            RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(observingHost(observed))
                .execute(carrier, RequestNamedCapabilityInvocationConformanceSuite.invokingCell(invoking, configuration));
            assertEquals(1, observed.size(), "one admission");
            Map<String, Object> admission = observed.get(0);
            assertEquals("nested-capability-invocation.v1", admission.get("observationType"), "observationType");
            assertEquals(kinds.get("nested-capability-invocation.v1"), admission.get("kind"), "declared kind");
            check(RFC3339_UTC.matcher(String.valueOf(admission.get("occurredAt"))).matches(), "occurredAt");
            assertEquals(admission.get("observedAt"), admission.get("occurredAt"), "occurredAt is the observed instant");
            assertEquals("nested:" + invoking.get("cellExecutionId"), admission.get("rootExecutionId"), "the child root");
            check(!admission.get("rootExecutionId").equals(invoking.get("rootExecutionId")), "never the parent root");
            noStamps(admission);
        });

        suite.run("execution facts: repeated nested invocations keep distinct root identities", () -> {
            Map<String, Object> vector = RequestNamedCapabilityInvocationConformanceSuite.vector(observation,
                "repeated-invocations-mint-distinct-child-roots");
            List<Object> roots = new ArrayList<>();
            for (Object invoking : array(vector.get("invoking"))) {
                List<Map<String, Object>> observed = new ArrayList<>();
                Map<String, Object> carrier = new LinkedHashMap<>();
                carrier.put("capabilityId", object(vector.get("nested")).get("capabilityId"));
                carrier.put("input", new LinkedHashMap<>());
                RequestNamedCapabilityInvocationProvider.createRequestNamedCapabilityInvocationProvider(observingHost(observed))
                    .execute(carrier, RequestNamedCapabilityInvocationConformanceSuite.invokingCell(object(invoking), configuration));
                assertEquals(1, observed.size(), "one admission");
                assertEquals(kinds.get("nested-capability-invocation.v1"), observed.get(0).get("kind"), "declared kind");
                roots.add(observed.get(0).get("rootExecutionId"));
            }
            assertJson(vector.get("expectedRoots"), roots, "roots");
            assertEquals(roots.size(), (int) roots.stream().distinct().count(), "distinct");
        });

        // ---------------------------------------------------------- the declared-read port (python test_declared_read_port.py)

        Map<String, Object> sources = object(object(Conformance.json(
            "conformance/execution-graph/fixtures/graph-compilation.sources.json")).get("sources"));
        String capability = CarrierHarness.capabilityId(sources);

        suite.run("D10: a request-named dispatch assembles its capability from its own source", () -> {
            CarrierHarness.DeclaredEstate estate = compileEstate(sources);
            estate.pins.put(capability, CarrierHarness.pinned(PIN));
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(estate, null);
            AuthorityRead.Bundle pinned = AuthorityRead.readAuthority(reads, Map.of("capabilityId", capability),
                false, "closure", false, null, null);
            Map<String, Object> carrier = new LinkedHashMap<>();
            carrier.put("sdaRoot", Conformance.root().toString());
            carrier.put("declaredReads", reads);
            carrier.put("invocationChain", new ArrayList<>(List.of(capability)));
            Map<String, Object> input = new LinkedHashMap<>();
            input.put("capabilityId", CarrierHarness.RUN_DECLARED_GRAPH);
            input.put("input", copy(pinned.graphSource()));
            Map<String, Object> envelope = object(RequestNamedCapabilityInvocationProvider.invokeRequestNamedCapability(
                configuration, input, carrier));
            assertEquals("terminated", envelope.get("disposition"), "disposition");
            check(object(envelope.get("result")).get("canonicalGraph") != null, "the dispatched runner compiled the graph");
            List<Map<String, Object>> dispatched = new ArrayList<>();
            for (Map<String, Object> identity : AuthorityRead.authoritiesSince(reads, 0)) {
                if (CarrierHarness.RUN_DECLARED_GRAPH.equals(identity.get("capabilityId"))) dispatched.add(identity);
            }
            assertEquals(1, dispatched.size(), "one dispatched authority");
            assertEquals(ESTATE_SNAPSHOT, dispatched.get(0).get("snapshotId"), "assembled from its own source");
            assertEquals(PIN, AuthorityRead.authoritiesSince(reads, 0).get(0).get("snapshotId"), "the carrier's own pinned source");
        });

        Map<String, Object> atThePort = object(Conformance.json(AT_THE_PORT));

        suite.run("D13: a configured capability without a graph source is refused", () -> {
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(
                DeclaredReadPort.resolve(Conformance.root(), configuredAtThePort(null)), null);
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> reads.read("execution-delivery", null, null), "no graph source");
            assertEquals("CONFIGURED_CAPABILITY_GRAPH_SOURCE_NOT_DECLARED", refused.getMessage(), "refusal");
        });

        suite.run("D13/D17: a configured capability bound at the port has no reads of its own", () -> {
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(
                DeclaredReadPort.resolve(Conformance.root(), configuredAtThePort(object(atThePort.get("hostCapability")))), null);
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> reads.read("execution-delivery", null, null), "no reads of its own");
            assertEquals("DECLARED_READ_PORT_NOT_BOUND:execution-delivery", refused.getMessage(),
                "which source answers is the bound provider's alone");
        });

        // ---------------------------------------------------------- the runner carried beside the graph source
        // (conformance/declared-read-port/pinned-document-at-the-port.v1.json): with no reads of its own (D17), the
        // configured capability runs through the runner its binding carries and answers from a pinned document.

        Map<String, Object> pinnedAtThePort = object(Conformance.json(PINNED_AT_THE_PORT));
        Path pinnedDocument = java.nio.file.Files.createTempFile("sda-pinned-document", ".json");
        java.nio.file.Files.write(pinnedDocument, string(object(pinnedAtThePort.get("document")).get("text"))
            .getBytes(java.nio.charset.StandardCharsets.UTF_8));

        suite.run("D13/D17: a configured capability that carries its runner answers a read from a pinned document", () -> {
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(DeclaredReadPort.resolve(Conformance.root(),
                carriedAtThePort(pinnedAtThePort, pinnedDocument, null, null)), null);
            Map<String, Object> answered = reads.read("conformance-pinned-read", null, null);
            assertJson(JsonDocuments.parse(string(object(pinnedAtThePort.get("document")).get("text"))), answered,
                "the pinned document is the answer");
            assertJson(List.of(), AuthorityRead.authoritiesSince(reads, 0), "no capability authority was read");
        });

        suite.run("D13/D3: a document under another pin answers no result, and the read is refused", () -> {
            Map<String, Object> wrongPin = object(copy(pinnedAtThePort.get("hostCapability")));
            object(documentBinding(wrongPin).get("configuration")).put("sha256Base64",
                object(object(pinnedAtThePort.get("document")).get("notUtf8")).get("sha256Base64"));
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(DeclaredReadPort.resolve(Conformance.root(),
                carriedAtThePort(pinnedAtThePort, pinnedDocument, wrongPin, null)), null);
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> reads.read("conformance-pinned-read", null, null), "pin");
            assertEquals("DECLARED_READ_RESULT_INVALID:conformance-pinned-read", refused.getMessage(),
                "the graph's failed document cell leaves no declared-read result");
        });

        suite.run("D13: a carried runner composes no other scenario", () -> {
            Map<String, Object> runner = object(copy(pinnedAtThePort.get("runnerGraphSource")));
            List<Object> operations = array(object(array(runner.get("executionAuthorities")).get(0)).get("operations"));
            operations.add(0, Map.of("kind", "invoke-scenario", "scenarioId", "conformance-composed"));
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(DeclaredReadPort.resolve(Conformance.root(),
                carriedAtThePort(pinnedAtThePort, pinnedDocument, null, runner)), null);
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> reads.read("conformance-pinned-read", null, null), "composition");
            assertEquals("ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:conformance-composed", refused.getMessage(), "refusal");
        });

        suite.run("D13: a runner graph source that is not an object is refused", () -> {
            DeclaredReadPort.DeclaredReads reads = new DeclaredReadPort.DeclaredReads(DeclaredReadPort.resolve(Conformance.root(),
                carriedAtThePort(pinnedAtThePort, pinnedDocument, null, "run-declared-graph")), null);
            IllegalStateException refused = expectThrows(IllegalStateException.class,
                () -> reads.read("conformance-pinned-read", null, null), "runner");
            assertEquals("CONFIGURED_CAPABILITY_RUNNER_GRAPH_SOURCE_INVALID", refused.getMessage(), "refusal");
        });

        suite.run("D13: a configured capability runs its graph source through the declared graph runner on the context's reads", () -> {
            CarrierHarness.DeclaredEstate estate = compileEstate(sources);
            estate.executionDelivery = object(copy(atThePort.get("executionDelivery")));
            Map<String, Object> context = new LinkedHashMap<>();
            context.put("sdaRoot", Conformance.root().toString());
            context.put("declaredReads", new DeclaredReadPort.DeclaredReads(estate, null));
            Map<String, Object> declared = new LinkedHashMap<>();
            declared.put("graphSource", copy(sources));
            Map<String, Object> request = CommandCarrierConformanceSuite.json("{\"readId\": \"execution-delivery\"}");
            Map<String, Object> output = object(RequestNamedCapabilityInvocationProvider.invokeConfiguredCapability(declared, request, context));
            check(output.get("canonicalGraph") instanceof Map<?, ?>, "the graph source compiled");
            assertJson(request, output.get("input"), "the read request is the target's input");
            assertJson(List.of(CarrierHarness.RUN_DECLARED_GRAPH), estate.authorityReads(),
                "the declared graph runner, never the capability the execution delivery names");
        });

        // ---------------------------------------------------------- through the boot

        Map<String, Object> fixture = object(Conformance.json(FIXTURE));
        Path program = HostModules.compile("host.nested.HostProgram", HOST_PROGRAM);
        Path authority = nestedAuthority(fixture, program, configuration);

        suite.run("boot: a graph cell invokes a capability through the generic capability-invocation provider", () -> {
            Nested run = nested(fixture, program, authority, childInput(CHILD), null, null);
            assertEquals("terminated", run.delivery().get("disposition"), Conformance.render(run.delivery()));
            Map<String, Object> result = object(object(run.delivery().get("outcome")).get("result"));
            Map<String, Object> envelope = object(result.get("outcome"));
            assertEquals(CHILD, envelope.get("capabilityId"), "the named child");
            assertEquals("terminated", envelope.get("disposition"), "the canonical disposition");
            assertJson(fixture.get("hostOutput"), envelope.get("result"), "the child's own scenario output");
            assertJson(List.of(PARENT, CarrierHarness.RUN_DECLARED_GRAPH, CHILD), distinct(run.estate().authorityReads()),
                "the child's authority is read through the parent delivery's own reads");
        });

        suite.run("boot: the nested admission, the child's own root and a return fact per root", () -> {
            Nested run = nested(fixture, program, authority, childInput(CHILD), null, null);
            List<Map<String, Object>> admissions = ofType(run.observed(), "nested-capability-invocation.v1");
            assertEquals(1, admissions.size(), "one nested admission");
            Map<String, Object> admission = admissions.get(0);
            String nestedRoot = string(admission.get("rootExecutionId"));
            assertEquals("nested:" + admission.get("invokingCellExecutionId"), nestedRoot, "the child root convention");
            assertEquals(CHILD, admission.get("capabilityId"), "the child identity");
            List<Map<String, Object>> captured = ofType(run.observed(), "execution-graph-captured.v1");
            assertEquals(2, captured.size(), "the parent's and the child's graph captures");
            String parentRoot = string(captured.get(0).get("rootExecutionId"));
            assertEquals(parentRoot, admission.get("parentRootExecutionId"), "the parent linkage");
            assertEquals(nestedRoot, captured.get(1).get("rootExecutionId"), "the child's graph runs under its own root");
            assertEquals(1, ofType(run.observed(), "execution-ingress-capture.v1").size(), "only the root carries ingress");
            List<Object> returned = new ArrayList<>();
            for (Map<String, Object> fact : ofType(run.observed(), "execution-outcome-returned.v1")) returned.add(fact.get("rootExecutionId"));
            assertJson(List.of(nestedRoot, parentRoot), returned, "one return fact per root, the child's first");
            List<Object> types = new ArrayList<>();
            for (Map<String, Object> fact : run.observed()) types.add(fact.get("observationType"));
            check(types.indexOf("nested-capability-invocation.v1") < types.lastIndexOf("execution-graph-captured.v1"),
                "the admission precedes the child's execution");
        });

        suite.run("boot: the child's testimony reaches the parent's sink under the child's root", () -> {
            Nested run = nested(fixture, program, authority, childInput(CHILD), null, null);
            String nestedRoot = string(ofType(run.observed(), "nested-capability-invocation.v1").get(0).get("rootExecutionId"));
            List<Object> roots = new ArrayList<>();
            for (Map<String, Object> testimony : run.testimony()) roots.add(testimony.get("rootExecutionId"));
            check(roots.contains(nestedRoot), "the child's testimony is forwarded: " + roots);
            check(roots.stream().anyMatch(root -> !nestedRoot.equals(root)), "beside the parent's own: " + roots);
        });

        suite.run("boot: a trusted context narrows into the child, whose boot re-verifies it on the host's channel", () -> {
            Map<String, Object> request = parentRequest(childInput(CHILD));
            request.put("trustedContext", TrustedInvocationAuthority.sealTrustedInvocationContext(
                bootClaim(request, List.of(PARENT, CHILD)), CHANNEL_KEY, KEY_ID));
            Nested run = nested(fixture, program, authority, null, request,
                TrustedInvocationAuthority.verificationFromChannel(CHANNEL_KEY, KEY_ID));
            assertEquals("terminated", run.delivery().get("disposition"), "disposition");
            Map<String, Object> envelope = object(object(object(run.delivery().get("outcome")).get("result")).get("outcome"));
            assertJson(fixture.get("hostOutput"), envelope.get("result"), "the child ran under the narrowed context");
            assertEquals(1, ofType(run.observed(), "execution-correlation-capture.v1").size(), "only the root correlates");
            Nested refused = nested(fixture, program, authority, null, request, null);
            assertEquals(null, refused.delivery(), "a host with no channel fails closed: " + refused.failure());
            assertEquals(TrustedInvocationAuthority.TRUSTED_CONTEXT_INVALID, refused.failure(), "refusal");
        });

        suite.run("boot: a child outside the parent's grant is refused before any child read", () -> {
            Map<String, Object> request = parentRequest(childInput(CHILD));
            request.put("trustedContext", TrustedInvocationAuthority.sealTrustedInvocationContext(
                bootClaim(request, List.of(PARENT)), CHANNEL_KEY, KEY_ID));
            Nested run = nested(fixture, program, authority, null, request,
                TrustedInvocationAuthority.verificationFromChannel(CHANNEL_KEY, KEY_ID));
            check(Conformance.render(run.delivery() == null ? run.failure() : run.delivery())
                .contains(TrustedInvocationAuthority.TRUSTED_CONTEXT_SCOPE_MISMATCH), "the declared scope refusal: "
                + Conformance.render(run.delivery() == null ? run.failure() : run.delivery()));
            check(!run.estate().authorityReads().contains(CHILD), "no child read: " + run.estate().authorityReads());
            assertEquals(1, ofType(run.observed(), "execution-graph-captured.v1").size(), "no child graph");
        });

        suite.run("boot: a capability that names itself is refused as a composition cycle", () -> {
            Nested run = nested(fixture, program, authority, childInput(PARENT), null, null);
            check(Conformance.render(run.delivery() == null ? run.failure() : run.delivery())
                .contains("ESTATE_COMPOSITION_CYCLE:" + PARENT), "the cycle refusal: "
                + Conformance.render(run.delivery() == null ? run.failure() : run.delivery()));
            assertEquals(0, ofType(run.observed(), "nested-capability-invocation.v1").size(), "no child is admitted");
        });
    }

    // ---------------------------------------------------------- the provider seams

    /** A carrier holding a boot that records the child request instead of executing it (csharp's delegate). */
    private static Map<String, Object> capturingHost(
        List<Map<String, Object>> children, Map<String, Object> trustedContext, Map<String, Object> trustedDecision
    ) {
        Map<String, Object> host = new LinkedHashMap<>();
        host.put("sdaRoot", Conformance.root().toString());
        host.put("invocationChain", new ArrayList<>());
        host.put(InvocationBoot.DELIVERY_INVOCATION, (InvocationBoot.DeliveryInvocation)
            (request, chain, root, onObservation, onTestimony) -> {
                children.add(object(copy(request)));
                return Map.of("outcome", Map.of("result", 7L));
            });
        if (trustedContext != null) host.put("trustedContext", trustedContext);
        if (trustedDecision != null) host.put("trustedDecision", trustedDecision);
        return host;
    }

    private static Map<String, Object> observingHost(List<Map<String, Object>> observed) {
        Map<String, Object> host = RequestNamedCapabilityInvocationConformanceSuite.readsHost(
            RequestNamedCapabilityInvocationConformanceSuite.childEstate());
        host.put("onObservation", (Consumer<Map<String, Object>>) observed::add);
        return host;
    }

    private static Map<String, Object> carrier(String capabilityId, String namespace) {
        Map<String, Object> carrier = new LinkedHashMap<>();
        carrier.put("capabilityId", capabilityId);
        carrier.put("namespace", namespace);
        carrier.put("input", Map.of("greeting", "hello"));
        return carrier;
    }

    private static SemanticExecutionGraphScheduler.ExecutionContext bound(Map<String, Object> configuration) {
        return RequestNamedCapabilityInvocationConformanceSuite.cell(null, null, null,
            Map.of("binding", Map.of("configuration", configuration)), null);
    }

    // ---------------------------------------------------------- python's trusted fixtures

    private static Map<String, Object> business() {
        return CommandCarrierConformanceSuite.json("{\"object\": \"capability\", \"verb\": \"invoke\", "
            + "\"subject\": \"read-project-tracker\", \"namespace\": \"sidefx:capabilities\", \"input\": {\"view\": \"active\"}}");
    }

    private static Map<String, Object> sealedParent() {
        Map<String, Object> claim = CommandCarrierConformanceSuite.json("""
            {"contextRef": "context:subject-alpha:session-1", "version": "sda-trusted-invocation-authority.v1",
             "subject": "subject:alpha", "session": "session:alpha:1", "issuer": "https://identity.example.test",
             "audience": "sda-public-api", "issuedAt": "2026-10-14T00:00:00.000Z", "expiresAt": "2026-10-14T01:00:00.000Z",
             "scope": {"namespace": "sidefx:capabilities", "capabilityId": "read-project-tracker", "scenarioId": null,
                       "operation": "invoke"},
             "budgets": {"effects": 2, "steps": 10, "timeMs": 60000},
             "policy": {"policyId": "policy:mcp-tooling", "revision": "1"},
             "delegation": {"scope": {"namespace": "sidefx:capabilities",
                                      "capabilityId": ["read-project-tracker", "apply-declared-change"],
                                      "scenarioId": null, "operation": "invoke"},
                            "budgets": {"effects": 1, "steps": 5, "timeMs": 30000}}}
            """);
        claim.put("authority", authority("generation:7", TrustedInvocationAuthority.trustedInvocationRequestDigest(business())));
        return TrustedInvocationAuthority.sealTrustedInvocationContext(claim, CHANNEL_KEY, KEY_ID);
    }

    private static Map<String, Object> parentDecision(Map<String, Object> sealed) {
        Map<String, Object> verification = channel();
        verification.put("keyId", KEY_ID);
        return TrustedInvocationAuthority.verifyTrustedInvocation(sealed, framing("read-project-tracker"),
            authority("generation:7", TrustedInvocationAuthority.trustedInvocationRequestDigest(business())), verification);
    }

    private static Map<String, Object> framing(String capabilityId) {
        Map<String, Object> framing = new LinkedHashMap<>();
        framing.put("namespace", "sidefx:capabilities");
        framing.put("capabilityId", capabilityId);
        framing.put("scenarioId", null);
        framing.put("operation", "invoke");
        return framing;
    }

    private static Map<String, Object> authority(String generation, String requestDigest) {
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("generation", generation);
        authority.put("requestDigest", requestDigest);
        return authority;
    }

    private static Map<String, Object> budgets(long effects, long steps, long timeMs) {
        Map<String, Object> budgets = new LinkedHashMap<>();
        budgets.put("effects", effects);
        budgets.put("steps", steps);
        budgets.put("timeMs", timeMs);
        return budgets;
    }

    private static Map<String, Object> channel() {
        Map<String, Object> verification = new LinkedHashMap<>();
        verification.put("channelKey", CHANNEL_KEY);
        verification.put("now", NOW);
        return verification;
    }

    // ---------------------------------------------------------- the declared-read port

    /** python's compile estate: the delivered sources and a compile-only runner under the estate's identity. */
    private static CarrierHarness.DeclaredEstate compileEstate(Map<String, Object> sources) {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
            .source(CarrierHarness.capabilityId(sources), sources)
            .source(CarrierHarness.RUN_DECLARED_GRAPH, CarrierHarness.runDeclaredGraph(CarrierHarness.COMPILATION_PORT));
        estate.identity = CarrierHarness.identity(ESTATE_SNAPSHOT);
        return estate;
    }

    /**
     * The host's provider authority for the pinned-document fixture: the port bound to the configured capability
     * with the host capability's graph source (its document port bound to the file this case wrote) and the runner
     * carried beside it, and the host's overlay rule and java provider program (D15).
     */
    private static Path carriedAtThePort(
        Map<String, Object> fixture, Path document, Map<String, Object> capability, Object runner
    ) throws Exception {
        Map<String, Object> graphSource = object(copy(capability == null ? fixture.get("hostCapability") : capability));
        object(documentBinding(graphSource).get("configuration")).put("path", document.toString());
        Map<String, Object> configured = new LinkedHashMap<>();
        configured.put("graphSource", graphSource);
        configured.put("runnerGraphSource", runner == null ? copy(fixture.get("runnerGraphSource")) : runner);
        Map<String, Object> port = CarrierHarness.eventPort(DeclaredReadPort.DECLARED_READ_PORT_ID,
            RequestNamedCapabilityInvocationProvider.class, "invokeConfiguredCapability");
        port.put("configuration", configured);
        Map<String, Object> java = object(object(fixture.get("programs")).get("java"));
        Map<String, Object> atThePort = object(fixture.get("atThePort"));
        Map<String, Object> operation = new LinkedHashMap<>();
        operation.put("operationId", "read-document");
        operation.put("parameters", copy(atThePort.get("parameters")));
        operation.put("program", copy(java.get("program")));
        operation.put("result", copy(atThePort.get("result")));
        Map<String, Object> provider = new LinkedHashMap<>(object(copy(java.get("entry"))));
        provider.put("providerProfileId", fixture.get("hostProviderProfileId"));
        provider.put("operations", List.of(operation));
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("eventPorts", List.of(port));
        authority.put("overlayBindings", copy(fixture.get("hostOverlayBindings")));
        authority.put("declaredProviders", List.of(provider));
        return CarrierHarness.hostAuthority("carried-runner", authority);
    }

    private static Map<String, Object> documentBinding(Map<String, Object> graphSource) {
        return object(array(object(graphSource.get("interfaceAuthority")).get("portBindings")).get(0));
    }

    /** The host's provider authority binding the port to the configured capability, with the graph source as its configuration. */
    private static Path configuredAtThePort(Map<String, Object> graphSource) throws Exception {
        Map<String, Object> port = CarrierHarness.eventPort(DeclaredReadPort.DECLARED_READ_PORT_ID,
            RequestNamedCapabilityInvocationProvider.class, "invokeConfiguredCapability");
        if (graphSource != null) port.put("configuration", Map.of("graphSource", copy(graphSource)));
        return CarrierHarness.hostAuthority("configured-capability", Map.of("eventPorts", List.of(port)));
    }

    // ---------------------------------------------------------- the nested delivery

    private record Nested(
        Map<String, Object> delivery, String failure, CarrierHarness.DeclaredEstate estate,
        List<Map<String, Object>> observed, List<Map<String, Object>> testimony) {}

    /**
     * The parent: the host-provider-bindings fixture's host-mechanic capability
     * whose one port is a mechanic the host's overlay rule realizes with the
     * generic capability-invocation provider, configured by the request-named
     * corpus's declared configuration.
     */
    private static Map<String, Object> parentSources(Map<String, Object> fixture, Map<String, Object> configuration) {
        String text = JsonDocuments.compact(fixture.get("deliveredHostMechanic")).replace(CHILD, PARENT);
        Map<String, Object> parent = object(JsonDocuments.parse(text));
        Map<String, Object> binding = object(array(object(parent.get("interfaceAuthority")).get("portBindings")).get(0));
        binding.put("platformCapabilityId", NESTED_PORT);
        binding.put("configuration", copy(configuration));
        return parent;
    }

    private static Path nestedAuthority(Map<String, Object> fixture, Path program, Map<String, Object> configuration)
        throws Exception {
        List<Object> rules = new ArrayList<>(array(copy(fixture.get("hostOverlayBindings"))));
        Map<String, Object> rule = new LinkedHashMap<>();
        rule.put("mechanicId", NESTED_PORT);
        rule.put("providerProfileId", GENERIC_PROVIDER);
        rule.put("providerProfileDigest", "sha256:" + "0".repeat(64));
        rule.put("implementationRef", "host:" + GENERIC_PROVIDER);
        rules.add(rule);
        Map<String, Object> sections = new LinkedHashMap<>();
        sections.put("overlayBindings", rules);
        sections.put("declaredProviders", List.of(answering(program, "conformance-host-echo", "host")));
        return InvocationProviders.hostAuthority("nested-delivery", sections);
    }

    /** A provider declared as a host declares one: a declared program answering {"from": <answer>}. */
    private static Map<String, Object> answering(Path program, String profileId, String answer) {
        Map<String, Object> provider = object(JsonDocuments.parse("""
            {"language": "java", "module": "host.nested.HostProgram", "export": "answer",
             "effectClassification": "observation",
             "operations": [{"operationId": "answer", "parameters": [], "result": {"from": "value"},
                             "program": [{"bind": "value", "invocation": "answer",
                                          "arguments": [{"op": "literal", "value": "%s"}]}]}]}
            """.formatted(answer)));
        provider.put("providerProfileId", profileId);
        provider.put("assembly", program.toString());
        return provider;
    }

    private static Map<String, Object> childInput(String capabilityId) {
        Map<String, Object> input = new LinkedHashMap<>();
        input.put("capabilityId", capabilityId);
        input.put("input", new LinkedHashMap<>());
        return input;
    }

    private static Map<String, Object> parentRequest(Map<String, Object> input) {
        Map<String, Object> request = CommandCarrierConformanceSuite.json("{\"object\": \"capability\", \"verb\": \"invoke\"}");
        request.put("subject", PARENT);
        request.put("input", input);
        return request;
    }

    /** The boot claim: the parent invocation under the estate's generation, delegating to the granted capabilities. */
    private static Map<String, Object> bootClaim(Map<String, Object> request, List<String> granted) {
        Map<String, Object> claim = CommandCarrierConformanceSuite.json("""
            {"contextRef": "context:nested:session-1", "version": "sda-trusted-invocation-authority.v1",
             "subject": "subject:alpha", "session": "session:nested:1", "issuer": "https://identity.example.test",
             "audience": "sda-public-api", "issuedAt": "2026-10-14T00:00:00.000Z", "expiresAt": "2099-01-01T00:00:00.000Z",
             "budgets": {"effects": 2, "steps": 10, "timeMs": 60000},
             "policy": {"policyId": "policy:conformance", "revision": "1"}}
            """);
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("namespace", null);
        scope.put("capabilityId", PARENT);
        scope.put("scenarioId", PARENT);
        scope.put("operation", "invoke");
        claim.put("scope", scope);
        claim.put("authority", authority("snapshot:nested-invocation", TrustedInvocationAuthority.trustedInvocationRequestDigest(request)));
        Map<String, Object> grantScope = new LinkedHashMap<>();
        grantScope.put("namespace", null);
        grantScope.put("capabilityId", new ArrayList<>(granted));
        grantScope.put("scenarioId", null);
        grantScope.put("operation", "invoke");
        Map<String, Object> delegation = new LinkedHashMap<>();
        delegation.put("scope", grantScope);
        delegation.put("budgets", budgets(1, 5, 30000));
        claim.put("delegation", delegation);
        return claim;
    }

    /** One delivery of the parent through the boot, on one estate's reads, under the host's provider authority. */
    private static Nested nested(
        Map<String, Object> fixture, Path program, Path authority, Map<String, Object> input, Map<String, Object> request,
        Map<String, Object> verification
    ) throws Exception {
        Map<String, Object> runner = object(copy(fixture.get("runDeclaredGraph")));
        for (Object binding : array(object(runner.get("interfaceAuthority")).get("portBindings"))) {
            if ("execute".equals(object(binding).get("portId"))) {
                array(object(object(binding).get("configuration")).get("providers")).add(answering(program, "conformance-shared", "estate"));
            }
        }
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
            .source(PARENT, parentSources(fixture, InvocationProviders.configuration()))
            .source(CHILD, object(copy(fixture.get("deliveredHostMechanic"))))
            .source(CarrierHarness.RUN_DECLARED_GRAPH, runner);
        estate.identity = CarrierHarness.identity("snapshot:nested-invocation");
        estate.executionDelivery = object(copy(fixture.get("executionDelivery")));
        List<Map<String, Object>> observed = new ArrayList<>();
        List<Map<String, Object>> testimony = new ArrayList<>();
        Map<String, Object> resolved = request != null ? request : parentRequest(input);
        try {
            Map<String, Object> delivery = InvocationBoot.invokeDeclaredCapability(new InvocationBoot.Invocation(resolved,
                    new DeclaredReadPort.DeclaredReads(estate, null), Conformance.root())
                .providerAuthorityPath(authority)
                .onObservation(observed::add)
                .onTestimony(testimony::add)
                .trustedVerification(verification));
            return new Nested(delivery, null, estate, observed, testimony);
        } catch (RuntimeException failure) {
            return new Nested(null, failure.getMessage(), estate, observed, testimony);
        }
    }

    private static List<Object> distinct(List<String> values) {
        return new ArrayList<>(new java.util.LinkedHashSet<>(values));
    }

    private static List<Map<String, Object>> ofType(List<Map<String, Object>> facts, String type) {
        return RequestNamedCapabilityInvocationConformanceSuite.ofType(facts, type);
    }

    private static void noStamps(Map<String, Object> fact) {
        for (String member : HOST_STAMPED) check(!fact.containsKey(member), "host stamp " + member + " never originates here");
        for (String member : NEVER_SYNTHESIZED) check(!fact.containsKey(member), member + " is never synthesized");
    }
}
