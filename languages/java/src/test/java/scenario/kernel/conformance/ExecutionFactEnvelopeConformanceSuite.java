package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Consumer;
import java.util.function.UnaryOperator;
import java.util.regex.Pattern;
import scenario.kernel.kernel.bootstrap.ExecutionFactEnvelope;
import scenario.kernel.kernel.bootstrap.KernelObservation;

/**
 * The declared execution-fact envelope producer seam (R1/R2, R3, R4, R8 record
 * shapes). {@code conformance/corpus/runtime-facts/execution-fact-kinds.v1.json}
 * is the one shared record-type to kind mapping; the Java runtime consumes it at
 * emission and keeps no second copy. Every mapped fact carries the mapping's
 * {@code kind} beside its own declared record type, {@code occurredAt} from the
 * fact's own observed-at instant (or the emission instant), and the root
 * execution identity it was given. Host stamps never originate here.
 *
 * <p>The stamp and the return fact as pure functions are the conformance suites
 * execution-fact-stamp.v1 and execution-outcome-returned-fact.v1; these cases
 * hold the emitters, the clock fallback and the observation allowlist.
 *
 * <p>The boot-path cases of the Python and C# suites (graph capture,
 * ingress/correlation ordering at root admission, and the return fact at outcome
 * resolution) are replayed at the invocation boot by
 * {@link InvocationBootConformanceSuite}; nested admission through the
 * request-named provider is {@link NestedInvocationConformanceSuite}'s.
 */
public final class ExecutionFactEnvelopeConformanceSuite {
    static final String KIND_MAPPING = "conformance/corpus/runtime-facts/execution-fact-kinds.v1.json";

    private static final Pattern RFC3339_UTC = Pattern.compile("^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z$");
    private static final List<String> HOST_STAMPED = List.of("runId", "recordedAt", "eventId");
    private static final List<String> NEVER_SYNTHESIZED = List.of("admissionRef", "authorityRevision");
    private static final List<String> INGRESS_MEMBERS = List.of(
        "surface", "receiptRef", "authenticatedClientRef", "classification", "classificationBasis", "callerSuppliedLabel");
    private static final String PROCESS_SURFACE = "cli:process-delivery";
    private static final String PROCESS_CLASSIFICATION_BASIS =
        "direct process delivery: no authenticated client and no caller-supplied label "
            + "are captured at this surface";
    private static final String TRUSTED_SESSION = "session:runtime-facts:alpha";
    private static final String ROOT = "execution:graph:say-hello-world";

    private ExecutionFactEnvelopeConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("EXECUTION FACT ENVELOPE");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> mapping = Conformance.corpus(KIND_MAPPING, ExecutionFactEnvelope.KINDS_CONFORMANCE_TYPE);

        // The stamp and the return fact as pure functions are the conformance
        // suites execution-fact-stamp.v1 and execution-outcome-returned-fact.v1.
        suite.run("execution facts: a document that is not the declared mapping resolves to no kinds", () -> {
            Map<String, Object> other = new LinkedHashMap<>(mapping);
            other.put("conformanceType", "some-other-conformance.v1");
            check(ExecutionFactEnvelope.kindsFrom(other).isEmpty(), "an undeclared document maps nothing");
            check(ExecutionFactEnvelope.kindsFrom(List.of()).isEmpty(), "a non-object maps nothing");
        });

        // The emission instant is a clock reading, not a declared value.
        suite.run("execution facts: an empty observedAt stamps the emission instant", () -> {
            Map<String, Object> unobserved = new LinkedHashMap<>();
            unobserved.put("observationType", "execution-graph-captured.v1");
            unobserved.put("observedAt", "");
            String emitted = String.valueOf(ExecutionFactEnvelope.stamp(unobserved).get("occurredAt"));
            check(RFC3339_UTC.matcher(emitted).matches(), "an empty observedAt stamps the emission instant: " + emitted);
        });

        suite.run("execution facts: emitted testimony carries the declared envelope", () -> {
            List<Map<String, Object>> observed = new ArrayList<>();
            Consumer<Map<String, Object>> sink = KernelObservation.createTestimonySink(
                Set.of("scenario"), Map.of("cell:scenario", "scenario"), () -> false, observed::add);
            sink.accept(record("testimonyType", "cell-execution-testimony.v1", "cellId", "cell:scenario",
                "cellAltitude", "scenario", "rootExecutionId", "execution:graph:parent-capability"));
            sink.accept(record("testimonyType", "edge-execution-testimony.v1", "edgeId", "edge:scenario",
                "destinationCellId", "cell:scenario", "rootExecutionId", "execution:graph:parent-capability"));
            assertEquals(2, observed.size(), "two testimonies admitted");
            List<String> types = List.of("cell-execution-testimony.v1", "edge-execution-testimony.v1");
            for (int index = 0; index < 2; index++) {
                Map<String, Object> testimony = observed.get(index);
                assertEquals(declaredKind(mapping, types.get(index)), testimony.get("kind"), types.get(index));
                assertEquals("testimony", testimony.get("kind"), types.get(index));
                check(RFC3339_UTC.matcher(String.valueOf(testimony.get("occurredAt"))).matches(), "occurredAt form");
                assertEquals(testimony.get("observedAt"), testimony.get("occurredAt"), "occurredAt is observedAt");
                assertEquals("execution:graph:parent-capability", testimony.get("rootExecutionId"), "root");
                noHostStamps(testimony);
            }
        });

        suite.run("execution facts: the testimony sink admits only the declared altitudes and kinds", () -> {
            List<Map<String, Object>> observed = new ArrayList<>();
            Consumer<Map<String, Object>> sink = KernelObservation.createTestimonySink(
                Set.of("scenario"), Map.of("cell:operation", "operation"), () -> false, observed::add);
            sink.accept(record("testimonyType", "cell-execution-testimony.v1", "cellAltitude", "operation"));
            sink.accept(record("testimonyType", "edge-execution-testimony.v1", "destinationCellId", "cell:operation"));
            sink.accept(record("testimonyType", "edge-execution-testimony.v1"));
            sink.accept(record("testimonyType", "some-other-testimony.v1", "cellAltitude", "scenario"));
            check(observed.isEmpty(), "unselected altitudes and undeclared testimony are not admitted");
            Consumer<Map<String, Object>> all = KernelObservation.createTestimonySink(
                Set.of("scenario"), Map.of("cell:operation", "operation"), () -> true, observed::add);
            all.accept(record("testimonyType", "edge-execution-testimony.v1", "destinationCellId", "cell:operation"));
            assertEquals(1, observed.size(), "an edge is admitted when every planned altitude is selected");
            Consumer<Map<String, Object>> failing = KernelObservation.createTestimonySink(
                Set.of("scenario"), Map.of(), () -> false, ignored -> {
                    throw new IllegalStateException("observer failed");
                });
            failing.accept(record("testimonyType", "cell-execution-testimony.v1", "cellAltitude", "scenario"));
        });

        suite.run("execution facts: the envelope members survive the declared observation allowlist", () -> {
            UnaryOperator<Map<String, Object>> filter = KernelObservation.createObservationFilter(allowlist(
                List.of("observationType", "kind", "observedAt", "occurredAt", "rootExecutionId")));
            Map<String, Object> fact = ExecutionFactEnvelope.stamp(record(
                "observationType", "nested-capability-invocation.v1",
                "observedAt", "2026-10-14T00:00:00.000Z",
                "rootExecutionId", "nested:execution:cell:1"));
            assertEquals("admission", fact.get("kind"), "nested admission kind");
            assertJson(fact, filter.apply(fact), "the stamped fact survives the allowlist");
        });

        suite.run("execution facts: the process ingress capture carries the declared members", () -> {
            Map<String, Object> admission = ExecutionFactEnvelope.stamp(ExecutionFactEnvelope.ingressCaptureRecord(ROOT));
            Set<String> members = new LinkedHashSet<>(List.of("observationType", "rootExecutionId"));
            members.addAll(INGRESS_MEMBERS);
            members.addAll(List.of("kind", "occurredAt"));
            assertJson(new ArrayList<>(members).stream().sorted().toList(),
                admission.keySet().stream().sorted().toList(), "ingress members");
            assertEquals(declaredKind(mapping, "execution-ingress-capture.v1"), admission.get("kind"), "ingress kind");
            assertEquals("admission", admission.get("kind"), "ingress kind");
            assertEquals(ROOT, admission.get("rootExecutionId"), "root");
            assertEquals(PROCESS_SURFACE, admission.get("surface"), "surface");
            check(admission.containsKey("receiptRef") && admission.get("receiptRef") == null, "receiptRef is null");
            check(admission.containsKey("authenticatedClientRef") && admission.get("authenticatedClientRef") == null,
                "authenticatedClientRef is null");
            assertEquals("UNKNOWN", admission.get("classification"), "classification");
            assertEquals(PROCESS_CLASSIFICATION_BASIS, admission.get("classificationBasis"), "classification basis");
            check(admission.containsKey("callerSuppliedLabel") && admission.get("callerSuppliedLabel") == null,
                "callerSuppliedLabel is null");
            check(RFC3339_UTC.matcher(String.valueOf(admission.get("occurredAt"))).matches(), "occurredAt form");
            noHostStamps(admission);
        });

        suite.run("execution facts: a verified session emits the correlation capture, nothing else does", () -> {
            Map<String, Object> correlation = ExecutionFactEnvelope.correlationCaptureRecord(
                ROOT, record("disposition", "allow", "session", TRUSTED_SESSION));
            check(correlation != null, "a verified session emits a correlation capture");
            Map<String, Object> fact = ExecutionFactEnvelope.stamp(correlation);
            assertJson(List.of("correlationRef", "kind", "observationType", "occurredAt", "rootExecutionId"),
                fact.keySet().stream().sorted().toList(), "correlation members");
            assertEquals(declaredKind(mapping, "execution-correlation-capture.v1"), fact.get("kind"), "kind");
            assertEquals("correlation", fact.get("kind"), "kind");
            assertEquals(ROOT, fact.get("rootExecutionId"), "root");
            assertEquals(TRUSTED_SESSION, fact.get("correlationRef"), "correlationRef");
            noHostStamps(fact);
            assertEquals(null, ExecutionFactEnvelope.correlationCaptureRecord(ROOT, null), "no decision");
            assertEquals(null, ExecutionFactEnvelope.correlationCaptureRecord(ROOT, record("disposition", "allow")),
                "a decision without a session");
            assertEquals(null, ExecutionFactEnvelope.correlationCaptureRecord(ROOT, record("session", "")),
                "a decision with an empty session");
        });

        suite.run("execution facts: the ingress and correlation captures survive the declared allowlist", () -> {
            List<String> fields = new ArrayList<>(List.of("observationType", "kind", "occurredAt", "rootExecutionId"));
            fields.addAll(INGRESS_MEMBERS);
            fields.add("correlationRef");
            UnaryOperator<Map<String, Object>> filter = KernelObservation.createObservationFilter(allowlist(fields));
            Map<String, Object> ingress = ExecutionFactEnvelope.stamp(ExecutionFactEnvelope.ingressCaptureRecord(ROOT));
            assertJson(ingress, filter.apply(ingress), "ingress survives");
            Map<String, Object> correlation = ExecutionFactEnvelope.stamp(ExecutionFactEnvelope.correlationCaptureRecord(
                ROOT, record("disposition", "allow", "session", TRUSTED_SESSION)));
            assertJson(correlation, filter.apply(correlation), "correlation survives");
        });

        suite.run("execution facts: the return fact survives the declared observation allowlist", () -> {
            UnaryOperator<Map<String, Object>> filter = KernelObservation.createObservationFilter(allowlist(List.of(
                "observationType", "kind", "occurredAt", "rootExecutionId", "outcomeContractId", "disposition",
                "outcomeVariant")));
            Map<String, Object> fact = ExecutionFactEnvelope.stamp(
                ExecutionFactEnvelope.outcomeReturnedRecord(declaredOutcome(), ROOT));
            assertJson(fact, filter.apply(fact), "the return fact survives");
        });
    }

    private static String declaredKind(Map<String, Object> mapping, String recordType) {
        for (Object item : array(mapping.get("recordTypes"))) {
            Map<String, Object> record = object(item);
            if (recordType.equals(record.get("recordType"))) return String.valueOf(record.get("kind"));
        }
        throw new AssertionError("the mapping does not declare " + recordType);
    }

    private static void noHostStamps(Map<String, Object> fact) {
        for (String member : HOST_STAMPED) check(!fact.containsKey(member), member + " is a host stamp");
        for (String member : NEVER_SYNTHESIZED) check(!fact.containsKey(member), member + " is never synthesized");
    }

    private static Map<String, Object> allowlist(List<String> observationFields) {
        Map<String, Object> objectFields = new LinkedHashMap<>();
        objectFields.put("display", List.of("entry"));
        objectFields.put("providerEvidence", List.of());
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("observationFields", new ArrayList<>(observationFields));
        authority.put("entryFields", List.of("status"));
        authority.put("objectFields", objectFields);
        return authority;
    }

    private static Map<String, Object> declaredOutcome() {
        Map<String, Object> payload = record("message", "Hello, World!");
        Map<String, Object> outcome = record("contractId", "hello-world-greeting.v1");
        outcome.put("payload", payload);
        Map<String, Object> resolved = record("disposition", "completed");
        resolved.put("outcome", outcome);
        resolved.put("outcomeVariant", "TERMINAL");
        resolved.put("cellTestimony", new ArrayList<>());
        resolved.put("edgeTestimony", new ArrayList<>());
        return resolved;
    }

    private static Map<String, Object> record(Object... members) {
        Map<String, Object> record = new LinkedHashMap<>();
        for (int index = 0; index < members.length; index += 2) record.put(String.valueOf(members[index]), members[index + 1]);
        return record;
    }
}
