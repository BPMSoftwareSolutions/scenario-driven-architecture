package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;

import java.nio.file.Path;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.ExecutionFactEnvelope;
import scenario.kernel.kernel.bootstrap.InvocationBoot;
import scenario.kernel.kernel.bootstrap.KernelObservation;
import scenario.kernel.kernel.bootstrap.TrustedInvocationAuthority;

/**
 * The invocation boot's seams: the execution facts it emits at root admission,
 * plan capture and outcome resolution (the boot cases of python
 * test_execution_fact_envelope.py, R3, R4 and R8 of the runtime-facts registry),
 * and the trusted-context gate (the boot cases of python
 * test_trusted_invocation_authority.py, mirroring C#'s TrustedInvocationCarrierTests).
 *
 * <p>The boot reads through a provider bound to the declared-read port (D17);
 * the test mechanics python monkeypatches into the carrier are bound by a host
 * provider authority. The trusted channel's verification material is supplied by
 * the host (KV-005): where python sets {@code SDA_TRUSTED_INVOCATION_CHANNEL_KEY},
 * java hands the boot the same material, and the carrier takes it from
 * {@link CommandCarrier.Host#trustedChannel()}.
 *
 * <p>Python's nested-admission cases (the provider-seam
 * nested-capability-invocation fact and repeated nested invocations' distinct
 * roots) and the three trusted-carrier cases that drive the request-named
 * provider (no context to the child, narrowing into the child's inheritance
 * wrapper, an out-of-grant child refused) are {@link NestedInvocationConformanceSuite}'s.
 * The nested-root cases here run the boot with the carried root a nested child
 * receives.
 */
public final class InvocationBootConformanceSuite {
    private static final Pattern RFC3339_UTC = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$");
    private static final List<String> HOST_STAMPED = List.of("runId", "recordedAt", "eventId");
    private static final List<String> NEVER_SYNTHESIZED = List.of("admissionRef", "authorityRevision");
    private static final List<String> INGRESS_MEMBERS = List.of(
        "surface", "receiptRef", "authenticatedClientRef", "classification", "classificationBasis", "callerSuppliedLabel");
    private static final String PROCESS_SURFACE = "cli:process-delivery";
    private static final String PROCESS_CLASSIFICATION_BASIS =
        "direct process delivery: no authenticated client and no caller-supplied label are captured at this surface";
    private static final String ROOT = "execution:graph:say-hello-world";
    private static final String NESTED_ROOT =
        "nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1";
    private static final String FACTS_CHANNEL_KEY = "conformance-runtime-facts-channel-0001";
    private static final String FACTS_KEY_ID = "conformance-runtime-facts";
    private static final String TRUSTED_SESSION = "session:runtime-facts:alpha";
    private static final String CHANNEL_KEY = "conformance-channel-key-0001";
    private static final String KEY_ID = "conformance-channel";
    private static final Map<String, Object> GRAPH_SOURCE = CommandCarrierConformanceSuite.json("""
        {"executionAuthorities": [{"owningScenarioId": "say-hello-world",
           "operations": [{"kind": "invoke-port", "portId": "compile"}]}],
         "interfaceAuthority": {"portBindings": [
           {"portId": "compile", "platformCapabilityId": "test-compile", "configuration": {}}]}}
        """);
    private static final Map<String, Object> DECLARED_OUTCOME = CommandCarrierConformanceSuite.json("""
        {"disposition": "completed",
         "outcome": {"contractId": "hello-world-greeting.v1", "payload": {"message": "Hello, World!"}},
         "outcomeVariant": "TERMINAL", "cellTestimony": [], "edgeTestimony": []}
        """);

    private InvocationBootConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("INVOCATION BOOT");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, String> kinds = ExecutionFactEnvelope.kinds();
        Path host = CarrierHarness.hostAuthority("invocation-boot", Map.of("eventPorts", List.of(
            CarrierHarness.eventPort("test-compile", CarrierHarness.Mechanics.class, "compileFixed"))));

        // ---------------------------------------------------------- R3/R4: root admission at plan capture

        suite.run("boot facts: the emitted captured graph carries the declared envelope", () -> {
            List<Map<String, Object>> records = ofType(bootFacts(host, null, null, null), "execution-graph-captured.v1");
            assertEquals(1, records.size(), "one captured graph");
            Map<String, Object> record = records.get(0);
            assertEquals("graph:say-hello-world", record.get("graphId"), "graphId");
            assertEquals(kinds.get("execution-graph-captured.v1"), record.get("kind"), "kind");
            check(RFC3339_UTC.matcher(String.valueOf(record.get("occurredAt"))).matches(), "occurredAt");
            assertEquals(ROOT, record.get("rootExecutionId"), "the run default root");
            noStamps(record);
        });

        suite.run("boot facts: a nested captured graph keeps its distinct root identity", () -> {
            List<Map<String, Object>> records = ofType(bootFacts(host, NESTED_ROOT, null, null), "execution-graph-captured.v1");
            assertEquals(1, records.size(), "one captured graph");
            assertEquals(kinds.get("execution-graph-captured.v1"), records.get(0).get("kind"), "kind");
            assertEquals(NESTED_ROOT, records.get(0).get("rootExecutionId"), "the carried nested root");
        });

        suite.run("boot facts: root ingress admission precedes the graph capture with the declared members and kind", () -> {
            List<Map<String, Object>> observed = bootFacts(host, null, null, null);
            List<Object> types = types(observed);
            assertEquals(1L, count(types, "execution-ingress-capture.v1"), "one ingress capture");
            assertEquals(1L, count(types, "execution-graph-captured.v1"), "one graph capture");
            assertEquals(0L, count(types, "execution-correlation-capture.v1"), "no correlation without a verified context");
            assertEquals(types.indexOf("execution-ingress-capture.v1") + 1, types.indexOf("execution-graph-captured.v1"),
                "the ingress capture rides immediately before the graph capture");
            Map<String, Object> admission = observed.get(types.indexOf("execution-ingress-capture.v1"));
            Set<String> members = new LinkedHashSet<>(List.of("observationType", "rootExecutionId", "kind", "occurredAt"));
            members.addAll(INGRESS_MEMBERS);
            assertJson(new ArrayList<>(members).stream().sorted().toList(), admission.keySet().stream().sorted().toList(), "members");
            assertEquals("admission", admission.get("kind"), "kind");
            assertEquals(kinds.get("execution-ingress-capture.v1"), admission.get("kind"), "declared kind");
            assertEquals(ROOT, admission.get("rootExecutionId"), "root");
            assertEquals(PROCESS_SURFACE, admission.get("surface"), "surface");
            check(admission.get("receiptRef") == null && admission.get("authenticatedClientRef") == null
                && admission.get("callerSuppliedLabel") == null, "nulls are explicit");
            assertEquals("UNKNOWN", admission.get("classification"), "classification");
            assertEquals(PROCESS_CLASSIFICATION_BASIS, admission.get("classificationBasis"), "basis");
            check(RFC3339_UTC.matcher(String.valueOf(admission.get("occurredAt"))).matches(), "occurredAt");
            noStamps(admission);
        });

        suite.run("boot facts: nested children emit no process ingress or correlation capture", () -> {
            List<Object> types = types(bootFacts(host, NESTED_ROOT, null, null));
            check(!types.contains("execution-ingress-capture.v1"), "no ingress");
            check(!types.contains("execution-correlation-capture.v1"), "no correlation");
            assertEquals(1L, count(types, "execution-graph-captured.v1"), "one graph capture");
        });

        suite.run("boot facts: a verified trusted context emits the session correlation capture", () -> {
            List<Map<String, Object>> observed = bootFacts(host, null, sealedGraphRequest(), factsChannel());
            List<Object> types = types(observed);
            assertEquals(1L, count(types, "execution-ingress-capture.v1"), "one ingress capture");
            assertEquals(1L, count(types, "execution-correlation-capture.v1"), "one correlation capture");
            assertEquals(types.indexOf("execution-ingress-capture.v1") + 1, types.indexOf("execution-correlation-capture.v1"),
                "ingress, then correlation");
            assertEquals(types.indexOf("execution-correlation-capture.v1") + 1, types.indexOf("execution-graph-captured.v1"),
                "correlation, then the graph capture");
            Map<String, Object> correlation = observed.get(types.indexOf("execution-correlation-capture.v1"));
            assertJson(List.of("correlationRef", "kind", "observationType", "occurredAt", "rootExecutionId"),
                correlation.keySet().stream().sorted().toList(), "members");
            assertEquals("correlation", correlation.get("kind"), "kind");
            assertEquals(kinds.get("execution-correlation-capture.v1"), correlation.get("kind"), "declared kind");
            assertEquals(ROOT, correlation.get("rootExecutionId"), "root");
            assertEquals(TRUSTED_SESSION, correlation.get("correlationRef"), "correlationRef");
            check(RFC3339_UTC.matcher(String.valueOf(correlation.get("occurredAt"))).matches(), "occurredAt");
            noStamps(correlation);
        });

        suite.run("boot facts: a nested child holding a verified context emits no correlation capture", () -> {
            List<Object> types = types(bootFacts(host, NESTED_ROOT, sealedGraphRequest(), factsChannel()));
            check(!types.contains("execution-ingress-capture.v1"), "no ingress");
            check(!types.contains("execution-correlation-capture.v1"), "no correlation");
        });

        // ---------------------------------------------------------- R8: the return fact at outcome resolution

        suite.run("boot facts: the declared outcome resolution emits exactly one return fact for the root instance", () -> {
            List<Map<String, Object>> returns = ofType(invocationFacts(host, null, DECLARED_OUTCOME, false, new ArrayList<>()),
                "execution-outcome-returned.v1");
            assertEquals(1, returns.size(), "a resolved instance emits exactly one return fact");
            Map<String, Object> fact = returns.get(0);
            assertEquals("return", fact.get("kind"), "kind");
            assertEquals(kinds.get("execution-outcome-returned.v1"), fact.get("kind"), "declared kind");
            assertEquals(ROOT, fact.get("rootExecutionId"), "root");
            assertEquals("hello-world-greeting.v1", fact.get("outcomeContractId"), "the resolved outcome's own contract");
            assertEquals("completed", fact.get("disposition"), "disposition");
            assertEquals("TERMINAL", fact.get("outcomeVariant"), "outcomeVariant");
            check(RFC3339_UTC.matcher(String.valueOf(fact.get("occurredAt"))).matches(), "occurredAt");
            assertJson(List.of("disposition", "kind", "observationType", "occurredAt", "outcomeContractId", "outcomeVariant",
                "rootExecutionId"), fact.keySet().stream().sorted().toList(), "exactly the members it holds");
            noStamps(fact);
        });

        suite.run("boot facts: a nested child instance emits its own return fact under its nested root", () -> {
            List<Map<String, Object>> returns = ofType(invocationFacts(host, NESTED_ROOT, DECLARED_OUTCOME, false, new ArrayList<>()),
                "execution-outcome-returned.v1");
            assertEquals(1, returns.size(), "one return fact");
            assertEquals("return", returns.get(0).get("kind"), "kind");
            assertEquals(NESTED_ROOT, returns.get(0).get("rootExecutionId"), "the child's own nested root");
            assertEquals("hello-world-greeting.v1", returns.get(0).get("outcomeContractId"), "outcomeContractId");
        });

        suite.run("boot facts: members the resolved outcome does not hold are omitted, never synthesized", () -> {
            List<Map<String, Object>> returns = ofType(invocationFacts(host, null, Map.of(), false, new ArrayList<>()),
                "execution-outcome-returned.v1");
            assertEquals(1, returns.size(), "one return fact");
            assertJson(List.of("kind", "observationType", "occurredAt", "rootExecutionId"),
                returns.get(0).keySet().stream().sorted().toList(), "no contract, disposition or variant is synthesized");
        });

        suite.run("boot facts: an invocation that never resolves its outcome emits no return fact", () -> {
            List<Map<String, Object>> facts = new ArrayList<>();
            IllegalStateException failure = expectThrows(IllegalStateException.class,
                () -> invocationFacts(host, null, DECLARED_OUTCOME, true, facts), "failure");
            assertEquals("DECLARED_GRAPH_EXECUTION_FAILED", failure.getMessage(), "the failure");
            assertEquals(0, ofType(facts, "execution-outcome-returned.v1").size(), "a failure path emits no return fact");
        });

        suite.run("boot facts: a compile-only stop emits no return fact", () -> {
            List<Map<String, Object>> facts = bootFacts(host, null, null, null);
            assertEquals(1, ofType(facts, "execution-graph-captured.v1").size(), "the graph was captured");
            assertEquals(0, ofType(facts, "execution-outcome-returned.v1").size(), "no outcome was resolved");
        });

        suite.run("boot facts: the return fact survives the declared observation allowlist", () -> {
            Map<String, Object> authority = CommandCarrierConformanceSuite.json("""
                {"observationFields": ["observationType", "kind", "occurredAt", "rootExecutionId",
                   "outcomeContractId", "disposition", "outcomeVariant"],
                 "entryFields": ["status"], "objectFields": {"display": ["entry"], "providerEvidence": []}}
                """);
            List<Map<String, Object>> returns = ofType(invocationFacts(host, null, DECLARED_OUTCOME, false, new ArrayList<>()),
                "execution-outcome-returned.v1");
            assertEquals(1, returns.size(), "one return fact");
            assertJson(returns.get(0), KernelObservation.createObservationFilter(authority).apply(returns.get(0)), "filtered");
        });

        suite.run("boot facts: each delivery phase is observed started and completed", () -> {
            List<Map<String, Object>> facts = invocationFacts(host, null, DECLARED_OUTCOME, false, new ArrayList<>());
            List<Object> phases = new ArrayList<>();
            for (Map<String, Object> fact : ofType(facts, "delivery-phase")) phases.add(fact.get("phase") + ":" + fact.get("status"));
            assertJson(List.of("readExecutionDelivery:started", "readExecutionDelivery:completed", "readAuthority:started",
                "readAuthority:completed", "executeDeclaredGraph:started", "executeDeclaredGraph:completed",
                "delivery-finalization:started", "delivery-finalization:completed"), phases, "phases");
        });

        // ---------------------------------------------------------- the trusted-context gate

        Map<String, Object> fixture = object(Conformance.json(
            "conformance/execution-graph/fixtures/graph-compilation-capability-shaped.sources.json"));
        Map<String, Object> sources = object(fixture.get("sources"));
        String capability = CarrierHarness.capabilityId(sources);
        String scenario = CarrierHarness.rootScenarioId(sources);

        suite.run("trusted carrier: a request without a trusted context executes the unchanged compile path", () -> {
            List<Map<String, Object>> plans = new ArrayList<>();
            Map<String, Object> result = runCompile(sources, compileRequest(capability, null), plans, null);
            check(!plans.isEmpty(), "the plan was captured");
            assertEquals("terminated", result.get("disposition"), "disposition");
            check(object(object(result.get("outcome")).get("result")).get("canonicalGraphDigest") instanceof String digest
                && !digest.isEmpty(), "canonicalGraphDigest");
        });

        suite.run("trusted carrier: a boot request with a trusted context refuses when no channel material is configured", () -> {
            List<Map<String, Object>> plans = new ArrayList<>();
            Map<String, Object> request = compileRequest(capability, null);
            request.put("trustedContext", TrustedInvocationAuthority.sealTrustedInvocationContext(
                claim(capability, scenario, request, "context:boot:session-1"), CHANNEL_KEY, KEY_ID));
            RuntimeException refused = expectThrows(RuntimeException.class,
                () -> runCompile(sources, request, plans, null), "refusal");
            assertEquals(TrustedInvocationAuthority.TRUSTED_CONTEXT_INVALID, refused.getMessage(), "fail closed");
            check(plans.isEmpty(), "no plan was compiled before the gate");
        });

        suite.run("trusted carrier: a request carrying a verified context executes when channel material is configured", () -> {
            List<Map<String, Object>> plans = new ArrayList<>();
            Map<String, Object> request = compileRequest(capability, null);
            request.put("trustedContext", TrustedInvocationAuthority.sealTrustedInvocationContext(
                claim(capability, scenario, request, "context:boot:session-1"), CHANNEL_KEY, KEY_ID));
            Map<String, Object> result = runCompile(sources, request, plans,
                TrustedInvocationAuthority.verificationFromChannel(CHANNEL_KEY, KEY_ID));
            check(!plans.isEmpty(), "the plan was captured");
            assertEquals("terminated", result.get("disposition"), "disposition");
            check(object(object(result.get("outcome")).get("result")).get("canonicalGraphDigest") instanceof String digest
                && !digest.isEmpty(), "canonicalGraphDigest");
        });

        suite.run("trusted carrier: the host's trusted channel reaches the gate through the carrier", () -> {
            Map<String, Object> envelope = CarrierHarness.compileEnvelope(capability, null);
            Map<String, Object> request = object(envelope.get("request"));
            request.put("trustedContext", TrustedInvocationAuthority.sealTrustedInvocationContext(
                claim(capability, scenario, request, "context:carrier:session-1"), CHANNEL_KEY, KEY_ID));
            CommandCarrier.Host channel = new CommandCarrier.Host(null,
                () -> TrustedInvocationAuthority.verificationFromChannel(CHANNEL_KEY, KEY_ID), null);
            Map<String, Object> allowed = CarrierHarness.deliver(channel, compileEstate(sources), null, envelope,
                CarrierHarness.compileOperations(true), CarrierHarness.contract());
            assertEquals("terminated", allowed.get("disposition"), "the verified context executes");
            RuntimeException refused = expectThrows(RuntimeException.class, () -> CarrierHarness.deliver(CommandCarrier.Host.NONE,
                compileEstate(sources), null, envelope, CarrierHarness.compileOperations(true), CarrierHarness.contract()), "no channel");
            assertEquals(TrustedInvocationAuthority.TRUSTED_CONTEXT_INVALID, refused.getMessage(), "a host with no channel fails closed");
        });
    }

    // ---------------------------------------------------------- harness

    /** The boot facts of a compile-only run of the say-hello-world graph source. */
    private static List<Map<String, Object>> bootFacts(
        Path host, String rootExecutionId, Map<String, Object> request, Map<String, Object> verification
    ) throws Exception {
        CarrierHarness.Mechanics.reset();
        List<Map<String, Object>> observed = new ArrayList<>();
        Map<String, Object> resolved = request != null ? request
            : CommandCarrierConformanceSuite.json("{\"object\": \"capability\", \"verb\": \"invoke\", \"subject\": \"say-hello-world\"}");
        InvocationBoot.invokeDeclaredCapability(new InvocationBoot.Invocation(resolved,
                new DeclaredReadPort.DeclaredReads(CommandCarrierConformanceSuite.estate(GRAPH_SOURCE), null), Conformance.root())
            .onObservation(observed::add)
            .stopWhenStateMember("canonicalGraph")
            .rootExecutionId(rootExecutionId)
            .outputContext(Map.of("json", true))
            .providerAuthorityPath(host)
            .trustedVerification(verification));
        return observed;
    }

    /** The facts of a full run whose one port answers the declared outcome. */
    private static List<Map<String, Object>> invocationFacts(
        Path host, String rootExecutionId, Map<String, Object> resolved, boolean fail, List<Map<String, Object>> facts
    ) throws Exception {
        CarrierHarness.Mechanics.reset();
        CarrierHarness.Mechanics.resolved = resolved;
        CarrierHarness.Mechanics.fail = fail;
        InvocationBoot.invokeDeclaredCapability(new InvocationBoot.Invocation(
                CommandCarrierConformanceSuite.json("{\"object\": \"capability\", \"verb\": \"invoke\", \"subject\": \"say-hello-world\"}"),
                new DeclaredReadPort.DeclaredReads(CommandCarrierConformanceSuite.estate(GRAPH_SOURCE), null), Conformance.root())
            .onObservation(facts::add)
            .rootExecutionId(rootExecutionId)
            .outputContext(Map.of("json", true))
            .providerAuthorityPath(host));
        return facts;
    }

    /** The compile-only boot over a fixture's sources, its runner bound to the kernel's compilation port. */
    private static Map<String, Object> runCompile(
        Map<String, Object> sources, Map<String, Object> request, List<Map<String, Object>> plans, Map<String, Object> verification
    ) throws Exception {
        return InvocationBoot.invokeDeclaredCapability(new InvocationBoot.Invocation(request,
                new DeclaredReadPort.DeclaredReads(compileEstate(sources), null), Conformance.root())
            .onPlan(plans::add)
            .stopWhenStateMember("canonicalGraph")
            .outputContext(Map.of("json", true))
            .trustedVerification(verification));
    }

    static CarrierHarness.DeclaredEstate compileEstate(Map<String, Object> sources) {
        CarrierHarness.DeclaredEstate estate = new CarrierHarness.DeclaredEstate()
            .source(CarrierHarness.RUN_DECLARED_GRAPH, CarrierHarness.runDeclaredGraph(CarrierHarness.COMPILATION_PORT));
        estate.defaultGraphSource = sources;
        return estate;
    }

    private static Map<String, Object> compileRequest(String capability, Map<String, Object> trustedContext) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", "capability");
        request.put("verb", "compile");
        request.put("subject", capability);
        if (trustedContext != null) request.put("trustedContext", trustedContext);
        return request;
    }

    /** The python boot claim: the compile framing of the fixture capability under the estate's generation. */
    private static Map<String, Object> claim(String capability, String scenario, Map<String, Object> request, String contextRef) {
        Map<String, Object> claim = CommandCarrierConformanceSuite.json("""
            {"version": "sda-trusted-invocation-authority.v1", "subject": "subject:alpha", "session": "session:alpha:1",
             "issuer": "https://identity.example.test", "audience": "sda-public-api",
             "issuedAt": "2026-10-14T00:00:00.000Z", "expiresAt": "2099-01-01T00:00:00.000Z",
             "budgets": {"effects": 2, "steps": 10, "timeMs": 60000},
             "policy": {"policyId": "policy:mcp-tooling", "revision": "1"}, "delegation": null}
            """);
        claim.put("contextRef", contextRef);
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("namespace", null);
        scope.put("capabilityId", capability);
        scope.put("scenarioId", scenario);
        scope.put("operation", "compile");
        claim.put("scope", scope);
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("generation", CarrierHarness.identity("snapshot:conformance").get("snapshotId"));
        authority.put("requestDigest", TrustedInvocationAuthority.trustedInvocationRequestDigest(request));
        claim.put("authority", authority);
        return claim;
    }

    /** The python runtime-facts sealed request: say-hello-world invoked under a verified session. */
    private static Map<String, Object> sealedGraphRequest() {
        Map<String, Object> request = CommandCarrierConformanceSuite.json(
            "{\"object\": \"capability\", \"verb\": \"invoke\", \"subject\": \"say-hello-world\"}");
        Map<String, Object> claim = CommandCarrierConformanceSuite.json("""
            {"contextRef": "context:runtime-facts:alpha", "version": "sda-trusted-invocation-authority.v1",
             "subject": "subject:alpha", "session": "session:runtime-facts:alpha",
             "issuer": "https://identity.example.test", "audience": "sda-kernel-conformance",
             "issuedAt": "2026-10-14T00:00:00.000Z", "expiresAt": "2099-01-01T00:00:00.000Z",
             "scope": {"namespace": null, "capabilityId": "say-hello-world", "scenarioId": "say-hello-world",
                       "operation": "invoke"},
             "budgets": {"effects": 1, "steps": 10, "timeMs": 60000},
             "policy": {"policyId": "policy:conformance", "revision": "1"}, "delegation": null}
            """);
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("generation", "snapshot:conformance");
        authority.put("requestDigest", TrustedInvocationAuthority.trustedInvocationRequestDigest(request));
        claim.put("authority", authority);
        request.put("trustedContext", TrustedInvocationAuthority.sealTrustedInvocationContext(claim, FACTS_CHANNEL_KEY, FACTS_KEY_ID));
        return request;
    }

    private static Map<String, Object> factsChannel() {
        return TrustedInvocationAuthority.verificationFromChannel(FACTS_CHANNEL_KEY, FACTS_KEY_ID);
    }

    private static List<Map<String, Object>> ofType(List<Map<String, Object>> facts, String type) {
        List<Map<String, Object>> matched = new ArrayList<>();
        for (Map<String, Object> fact : facts) if (type.equals(fact.get("observationType"))) matched.add(fact);
        return matched;
    }

    private static List<Object> types(List<Map<String, Object>> facts) {
        List<Object> types = new ArrayList<>();
        for (Map<String, Object> fact : facts) types.add(fact.get("observationType"));
        return types;
    }

    private static long count(List<Object> values, Object value) {
        return values.stream().filter(value::equals).count();
    }

    private static void noStamps(Map<String, Object> fact) {
        for (String member : HOST_STAMPED) check(!fact.containsKey(member), "host stamp " + member + " never originates here");
        for (String member : NEVER_SYNTHESIZED) check(!fact.containsKey(member), member + " is never synthesized");
    }

    static Object parse(String text) {
        return JsonDocuments.parse(text);
    }
}
