package scenario.kernel.kernel.bootstrap;

import java.net.URISyntaxException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.CodeSource;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;

/**
 * The producer side of the declared execution-fact envelope
 * ({@code kernel/semantic-authority/execution/execution-fact-envelope.semantic-authority.json}).
 *
 * <p>The one shared kind mapping
 * ({@code conformance/corpus/runtime-facts/execution-fact-kinds.v1.json}) is
 * consumed at emission and no second copy is kept. Every mapped fact carries the
 * mapping's {@code kind} beside its own declared record type
 * ({@code observationType} or {@code testimonyType}) and {@code occurredAt}: the
 * fact's own observed-at instant where it stamps one, otherwise the emission
 * instant. The admitting host's stamps ({@code runId}, {@code recordedAt},
 * {@code eventId}) never originate here; a member the producer does not
 * genuinely hold stays absent, never synthesized.
 */
public final class ExecutionFactEnvelope {
    public static final String KINDS_CONFORMANCE_TYPE = "kernel-execution-fact-kinds-conformance.v1";
    public static final String KINDS_REFERENCE = "conformance/corpus/runtime-facts/execution-fact-kinds.v1.json";

    public static final String INGRESS_CAPTURE_TYPE = "execution-ingress-capture.v1";
    public static final String CORRELATION_CAPTURE_TYPE = "execution-correlation-capture.v1";
    public static final String OUTCOME_RETURNED_TYPE = "execution-outcome-returned.v1";

    private static final String PROCESS_INGRESS_SURFACE = "cli:process-delivery";
    private static final String PROCESS_INGRESS_CLASSIFICATION_BASIS =
        "direct process delivery: no authenticated client and no caller-supplied label "
            + "are captured at this surface";

    public static final String FAILURE_TESTIMONY_TYPE = "execution-failure-testimony.v1";
    public static final int FAILURE_MESSAGE_CHARACTER_BOUND = 512;
    private static final java.util.regex.Pattern FAILURE_CODE = java.util.regex.Pattern.compile("\\b[A-Z][A-Z0-9_]{2,}\\b");

    private static volatile Map<String, String> kinds;

    private ExecutionFactEnvelope() {}

    /**
     * The failure testimony a failed delivery phase publishes on the observation
     * channel ({@code execution-failure-testimony.v1}, the shared mapping's
     * failure kind): the phase, the failure code (the first upper-case code token
     * of the message, or {@code SIDEFX_FAILURE} where it names none), the message
     * bounded to 512 characters and the failed disposition, at the instant it was
     * observed. Every kernel's boot publishes it when a measured phase fails, so
     * a lane-only consumer can explain the failure.
     */
    public static Map<String, Object> failureTestimonyRecord(String phase, String failureMessage) {
        return failureTestimonyRecord(phase, failureMessage, null);
    }

    /** The same record observed at the host clock's reading ({@code null}: the process's own wall clock, KV-006 debt). */
    public static Map<String, Object> failureTestimonyRecord(String phase, String failureMessage, java.time.Clock clock) {
        String message = failureMessage == null ? "" : failureMessage;
        java.util.regex.Matcher code = FAILURE_CODE.matcher(message);
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("observationType", FAILURE_TESTIMONY_TYPE);
        record.put("phase", phase);
        record.put("failureCode", code.find() ? code.group() : "SIDEFX_FAILURE");
        record.put("failureMessage", message.length() > FAILURE_MESSAGE_CHARACTER_BOUND
            ? message.substring(0, FAILURE_MESSAGE_CHARACTER_BOUND - 1) + "…" : message);
        record.put("disposition", "failed");
        record.put("observedAt", KernelObservation.timestamp(clock));
        return record;
    }

    /**
     * The declared record-type to execution-fact kind mapping, read once from the
     * kernel root. A mapping that cannot be read, or is not the declared
     * conformance document, resolves to no kinds: the fact keeps its gap and no
     * kind is guessed.
     */
    public static Map<String, String> kinds() {
        Map<String, String> resolved = kinds;
        if (resolved == null) {
            synchronized (ExecutionFactEnvelope.class) {
                resolved = kinds;
                if (resolved == null) {
                    Path root = kernelRoot();
                    resolved = root == null ? Map.of() : kinds(root);
                    kinds = resolved;
                }
            }
        }
        return resolved;
    }

    /** The declared mapping read from one kernel root. */
    public static Map<String, String> kinds(Path kernelRoot) {
        try {
            return kindsFrom(JsonDocuments.read(kernelRoot.resolve(KINDS_REFERENCE)));
        } catch (Exception unreadable) {
            return Map.of();
        }
    }

    /** The declared mapping of one parsed conformance document. */
    public static Map<String, String> kindsFrom(Object document) {
        if (!(document instanceof Map<?, ?> declared) || !KINDS_CONFORMANCE_TYPE.equals(declared.get("conformanceType"))) {
            return Map.of();
        }
        Map<String, String> mapping = new LinkedHashMap<>();
        if (declared.get("recordTypes") instanceof List<?> recordTypes) {
            for (Object item : recordTypes) {
                if (item instanceof Map<?, ?> record
                    && record.get("recordType") instanceof String recordType
                    && record.get("kind") instanceof String kind) {
                    mapping.put(recordType, kind);
                }
            }
        }
        return Map.copyOf(mapping);
    }

    /**
     * The shared mapping's kind for one emitted record type; {@code null} means
     * the record type is not mapped: a mapping finding, never a guess.
     */
    public static String kindOf(Object recordType) {
        return recordType instanceof String type ? kinds().get(type) : null;
    }

    /**
     * Stamps the declared execution-fact envelope members the producer holds on
     * a copy of the fact: {@code kind} where the shared mapping declares one, and
     * {@code occurredAt}.
     */
    public static Map<String, Object> stamp(Map<String, Object> fact) {
        return stamp(fact, null);
    }

    /** The same stamp reading the host clock where the fact holds no instant ({@code null}: the process's own wall clock, KV-006 debt). */
    public static Map<String, Object> stamp(Map<String, Object> fact, java.time.Clock clock) {
        Map<String, Object> stamped = new LinkedHashMap<>(fact);
        String kind = kindOf(recordType(stamped));
        if (kind != null) stamped.put("kind", kind);
        if (stamped.get("occurredAt") == null) {
            Object observedAt = stamped.get("observedAt");
            stamped.put("occurredAt", observedAt instanceof String instant && !instant.isEmpty()
                ? instant
                : KernelObservation.timestamp(clock));
        }
        return stamped;
    }

    private static Object recordType(Map<String, Object> fact) {
        // Observation records carry observationType; testimony records carry testimonyType.
        if (fact.get("observationType") instanceof String observed) return observed;
        return fact.get("testimonyType") instanceof String testified ? testified : null;
    }

    /**
     * The direct process-delivery ingress capture (R3): the process surface's own
     * capture, emitted as a flat admission fact for root invocations. No client is
     * authenticated and no caller-supplied label travels with a direct process
     * delivery, so the classification is {@code UNKNOWN} with its basis. Every
     * {@code execution-ingress.v1} member is present, nulls explicitly.
     */
    public static Map<String, Object> ingressCaptureRecord(String rootExecutionId) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("observationType", INGRESS_CAPTURE_TYPE);
        record.put("rootExecutionId", rootExecutionId);
        record.put("surface", PROCESS_INGRESS_SURFACE);
        record.put("receiptRef", null);
        record.put("authenticatedClientRef", null);
        record.put("classification", "UNKNOWN");
        record.put("classificationBasis", PROCESS_INGRESS_CLASSIFICATION_BASIS);
        record.put("callerSuppliedLabel", null);
        return record;
    }

    /**
     * The carried session's correlation capture (R4): grouping only, never a
     * causal edge. No verified decision, or a decision without a validated
     * session, emits nothing ({@code null}).
     */
    public static Map<String, Object> correlationCaptureRecord(String rootExecutionId, Object trustedDecision) {
        if (!(trustedDecision instanceof Map<?, ?> decision)) return null;
        if (!(decision.get("session") instanceof String session) || session.isEmpty()) return null;
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("observationType", CORRELATION_CAPTURE_TYPE);
        record.put("rootExecutionId", rootExecutionId);
        record.put("correlationRef", session);
        return record;
    }

    /**
     * The root invocation's admission facts, unstamped and in emission order: the
     * process-ingress capture, then the correlation capture where the trusted
     * decision carries a validated session. None for a nested child (a carried
     * root execution identity) or a graph with no identity to root the
     * invocation under: a root is never synthesized.
     */
    public static List<Map<String, Object>> rootAdmissionFacts(
        Object canonicalGraph, String rootExecutionId, Object trustedDecision) {
        List<Map<String, Object>> facts = new ArrayList<>();
        if (rootExecutionId != null) return facts;
        if (!(canonicalGraph instanceof Map<?, ?> graph)
            || !(graph.get("graphId") instanceof String graphId) || graphId.isEmpty()) return facts;
        String rootExecution = "execution:" + graphId;
        facts.add(ingressCaptureRecord(rootExecution));
        Map<String, Object> correlation = correlationCaptureRecord(rootExecution, trustedDecision);
        if (correlation != null) facts.add(correlation);
        return facts;
    }

    /**
     * The invocation's declared outcome resolved and captured (R8). The
     * instance's own root rides flat; an execution whose root the runtime does
     * not hold emits nothing rather than a synthesized root. The outcome
     * contract identity is the resolved outcome's own declared contract where it
     * holds one; disposition and outcome variant ride where the carrier holds
     * them. A member genuinely not held stays absent.
     */
    /**
     * The nested child's admission ({@code nested-capability-invocation.v1}, the
     * shared mapping's admission kind), stamped: the child invocation identity
     * minted from the invoking parent cell's execution identity
     * ({@code nested:<cellExecutionId>}) with the parent linkage beside it - the
     * parent's root, the invoking cell and its execution - and the child's
     * declared namespace and scenario where it names them, at the instant it was
     * observed. No invoking cell execution, no admission: a direct event-port
     * entry has no parent cell to link back to. The request-named provider of
     * every kernel emits this record.
     */
    public static Map<String, Object> nestedCapabilityAdmission(
        String capabilityId, String namespaceId, String scenarioId, Map<String, Object> invokingCell
    ) {
        return nestedCapabilityAdmission(capabilityId, namespaceId, scenarioId, invokingCell, null);
    }

    /** The same admission observed at the host clock's reading ({@code null}: the process's own wall clock, KV-006 debt). */
    public static Map<String, Object> nestedCapabilityAdmission(
        String capabilityId, String namespaceId, String scenarioId, Map<String, Object> invokingCell, java.time.Clock clock
    ) {
        if (invokingCell == null || !(invokingCell.get("cellExecutionId") instanceof String cellExecutionId)
            || cellExecutionId.isEmpty()) return null;
        Map<String, Object> admission = new LinkedHashMap<>();
        admission.put("observationType", "nested-capability-invocation.v1");
        admission.put("capabilityId", capabilityId);
        admission.put("rootExecutionId", "nested:" + cellExecutionId);
        admission.put("parentRootExecutionId", invokingCell.get("rootExecutionId"));
        admission.put("invokingCellId", invokingCell.get("cellId"));
        admission.put("invokingCellExecutionId", cellExecutionId);
        admission.put("observedAt", KernelObservation.timestamp(clock));
        if (namespaceId != null) admission.put("namespaceId", namespaceId);
        if (scenarioId != null) admission.put("scenarioId", scenarioId);
        return stamp(admission, clock);
    }

    public static Map<String, Object> outcomeReturnedRecord(Object result, Object rootExecutionId) {
        if (!(rootExecutionId instanceof String root) || root.isEmpty()) return null;
        Map<String, Object> fact = new LinkedHashMap<>();
        fact.put("observationType", OUTCOME_RETURNED_TYPE);
        fact.put("rootExecutionId", root);
        if (result instanceof Map<?, ?> record) {
            // The graph scheduler's record carries its terminal outcome as `outcome`;
            // any other carrier result is itself the declared outcome.
            Object outcome = record.containsKey("cellTestimony") || record.containsKey("edgeTestimony")
                ? record.get("outcome")
                : record;
            if (outcome instanceof Map<?, ?> resolved
                && resolved.get("contractId") instanceof String contractId && !contractId.isEmpty()) {
                fact.put("outcomeContractId", contractId);
            }
            if (record.get("disposition") instanceof String disposition && !disposition.isEmpty()) {
                fact.put("disposition", disposition);
            }
            if (record.get("outcomeVariant") instanceof String variant && !variant.isEmpty()) {
                fact.put("outcomeVariant", variant);
            }
        }
        return fact;
    }

    /**
     * The kernel root that holds the shared mapping: the nearest ancestor of this
     * class's code source that carries the declared mapping document.
     */
    private static Path kernelRoot() {
        try {
            CodeSource source = ExecutionFactEnvelope.class.getProtectionDomain().getCodeSource();
            if (source == null) return null;
            Path current = Path.of(source.getLocation().toURI()).toAbsolutePath();
            while (current != null) {
                if (Files.isRegularFile(current.resolve(KINDS_REFERENCE))) return current;
                current = current.getParent();
            }
        } catch (URISyntaxException | SecurityException | IllegalArgumentException unresolved) {
            return null;
        }
        return null;
    }
}
