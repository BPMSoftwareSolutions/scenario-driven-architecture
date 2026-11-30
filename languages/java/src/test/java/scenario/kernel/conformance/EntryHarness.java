package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.object;

import java.io.StringReader;
import java.io.StringWriter;
import java.io.Writer;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Deque;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CliInvocationContract;
import scenario.kernel.kernel.bootstrap.CommandDelivery;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;

/**
 * The entry suites' carrier and streams. Where the python suites monkeypatch
 * {@code execute_kernel_command}, {@code execute_database_command} or the read
 * functions, these suites hand the entry a stub {@link CommandDelivery}: the
 * entry's own grammar, observation wiring, timeouts and lines run unchanged
 * around it. Where the python suites replace the resident session, they hand
 * the resident delivery a slot (the Java kernel holds no session, KV-001).
 */
final class EntryHarness {
    static final String CONTRACT = "kernel/contracts/cli/cli-invocation-contract.v1.json";
    static final String OPERATIONS = "conformance/corpus/kernel/cli-invocation-contract.v1.json";

    private EntryHarness() {}

    /** The declared CLI invocation contract, admitted. */
    static Map<String, Object> contract() throws Exception {
        return CliInvocationContract.contractDocument(Conformance.json(CONTRACT));
    }

    /** The shared corpus's declared operation vocabulary. */
    static Map<String, Object> corpusOperations() throws Exception {
        return object(object(object(Conformance.json(OPERATIONS)).get("authorities")).get("operations"));
    }

    /**
     * A declared telemetry authority that lets the fixture records and the
     * redaction probe's testimony through: the filter is the real one.
     */
    static Map<String, Object> telemetryAuthority() {
        Map<String, Object> objectFields = new LinkedHashMap<>();
        objectFields.put("display", List.of("entry"));
        objectFields.put("providerEvidence", List.of());
        objectFields.put("shapes", Map.of("outcomeShape", List.of("payload")));
        Map<String, Object> authority = new LinkedHashMap<>();
        authority.put("observationFields", List.of("observationType", "testimonyType", "index", "rootExecutionId"));
        authority.put("entryFields", List.of("status", "text"));
        authority.put("objectFields", objectFields);
        return authority;
    }

    /** A failure that carries its own code, as a fixture execution or a slot refuses. */
    public static final class FixtureFailure extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;

        FixtureFailure(String code, String message) {
            super(message);
            this.code = code;
        }

        public String code() {
            return code;
        }
    }

    @FunctionalInterface
    interface Execution {
        Map<String, Object> execute(Map<String, Object> envelope, CommandDelivery.Request request) throws Exception;
    }

    /**
     * The stub carrier. The vocabulary and the contract are the declared ones; the
     * telemetry envelope (the contract's declared observationTelemetry delivery)
     * answers the declared telemetry authority and is counted; every other
     * envelope runs the case's execution.
     */
    static final class StubDelivery implements CommandDelivery {
        Map<String, Object> vocabulary;
        Map<String, Object> contract;
        Map<String, Object> telemetry = telemetryAuthority();
        Execution execution = (envelope, request) -> terminated(Map.of());
        final List<Map<String, Object>> executed = Collections.synchronizedList(new ArrayList<>());
        final List<String> telemetryReads = Collections.synchronizedList(new ArrayList<>());
        int vocabularyReads;

        StubDelivery() throws Exception {
            this.contract = contract();
            this.vocabulary = corpusOperations();
        }

        @Override
        public synchronized Map<String, Object> readCommandOperations(DeclaredReadPort.DeclaredReads reads) {
            vocabularyReads++;
            return Conformance.object(Conformance.copy(vocabulary));
        }

        @Override
        public Map<String, Object> readCliInvocationContract(DeclaredReadPort.DeclaredReads reads) {
            return Conformance.object(Conformance.copy(contract));
        }

        @Override
        public Map<String, Object> execute(Map<String, Object> envelope, Request request) throws Exception {
            if (Conformance.jsonEquals(CliInvocationContract.telemetryEnvelope(contract), envelope)) {
                telemetryReads.add(String.valueOf(envelope.get("operation")));
                Map<String, Object> result = new LinkedHashMap<>();
                result.put("outcome", Conformance.copy(telemetry));
                Map<String, Object> outcome = new LinkedHashMap<>();
                outcome.put("result", result);
                return terminated(outcome);
            }
            executed.add(Conformance.object(Conformance.copy(envelope)));
            return execution.execute(envelope, request);
        }
    }

    static Map<String, Object> terminated(Map<String, Object> outcome) {
        Map<String, Object> result = new LinkedHashMap<>();
        result.put("disposition", "terminated");
        result.put("outcome", new LinkedHashMap<>(outcome));
        return result;
    }

    static String subject(Map<String, Object> envelope) {
        return String.valueOf(object(envelope.get("request")).get("subject"));
    }

    /** A slot whose reads answer nothing: the stub carrier never reads through them. */
    static ResidentDelivery.Slot emptySlot() {
        return () -> new DeclaredReadPort.DeclaredReads(null, DeclarationCache.uncachedDeclarations());
    }

    /** A slot that records whether the resident delivery closed it. */
    static final class RecordingSlot implements ResidentDelivery.Slot {
        volatile boolean closed;
        int begun;

        @Override
        public synchronized DeclaredReadPort.DeclaredReads begin() {
            begun++;
            return new DeclaredReadPort.DeclaredReads(null, DeclarationCache.uncachedDeclarations());
        }

        @Override
        public void close() {
            closed = true;
        }
    }

    /**
     * Begins each envelope as the vector plans: a slot that cannot begin it
     * (non-fatal, LOCK_TIMEOUT), one that meets a fatal condition, or one that
     * begins it for execution.
     */
    static final class PlannedSlot implements ResidentDelivery.Slot {
        private final Deque<Map<String, Object>> steps;

        PlannedSlot(List<Object> steps) {
            this.steps = new ArrayDeque<>();
            for (Object step : steps) this.steps.add(object(step));
        }

        @Override
        public synchronized DeclaredReadPort.DeclaredReads begin() {
            Map<String, Object> step = steps.removeFirst();
            Object behavior = step.get("behavior");
            if ("begin-failure".equals(behavior)) {
                throw new FixtureFailure("LOCK_TIMEOUT", "LOCK_TIMEOUT: the model-write applock was not granted.");
            }
            if ("fatal".equals(behavior)) {
                throw new ResidentDelivery.ResidentFatal("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
                    "The resident session could not revert the declared impersonation.", 4);
            }
            return new DeclaredReadPort.DeclaredReads(null, DeclarationCache.uncachedDeclarations());
        }
    }

    /**
     * The planned executor's carrier: each executed envelope takes the next
     * complete or execution-failure step, writes its records through the
     * delivery's sink and answers or fails.
     */
    static Execution planned(List<Object> steps) {
        Deque<Map<String, Object>> plan = new ArrayDeque<>();
        for (Object item : steps) {
            Map<String, Object> step = object(item);
            if ("complete".equals(step.get("behavior")) || "execution-failure".equals(step.get("behavior"))) plan.add(step);
        }
        return (envelope, request) -> {
            Map<String, Object> step;
            synchronized (plan) {
                step = plan.removeFirst();
            }
            List<?> roots = step.get("roots") instanceof List<?> list ? list : List.of();
            long records = step.get("records") instanceof Number count ? count.longValue() : 0;
            for (long index = 0; index < records; index++) {
                Map<String, Object> record = new LinkedHashMap<>();
                record.put("observationType", "fixture-record.v1");
                record.put("index", index);
                if (!roots.isEmpty()) record.put("rootExecutionId", roots.get((int) (index % roots.size())));
                if (request.onObservation() != null) request.onObservation().accept(record);
            }
            if ("execution-failure".equals(step.get("behavior"))) {
                throw new FixtureFailure("DELIVERY_FIXTURE_FAILED", "DELIVERY_FIXTURE_FAILED: the fixture execution failed.");
            }
            return terminated(Map.of("subject", subject(envelope)));
        };
    }

    /** The streams of one entry run and its exit code. */
    record Run(int exit, String stdout, String stderr) {
        List<Map<String, Object>> lines() {
            List<Map<String, Object>> lines = new ArrayList<>();
            for (String line : stdout.split("\n")) {
                if (!line.isEmpty()) lines.add(object(JsonDocuments.parse(line)));
            }
            return lines;
        }

        /** The machine observation stream written on standard error. */
        List<Map<String, Object>> observations() {
            List<Map<String, Object>> lines = new ArrayList<>();
            for (String line : stderr.split("\n")) {
                if (line.startsWith("SFX_OBSERVATION ")) {
                    lines.add(object(JsonDocuments.parse(line.substring("SFX_OBSERVATION ".length()))));
                }
            }
            return lines;
        }

        /** The SFX_TIMING records written on standard error. */
        List<Map<String, Object>> timings() {
            List<Map<String, Object>> lines = new ArrayList<>();
            for (String line : stderr.split("\n")) {
                if (line.startsWith("SFX_TIMING ")) lines.add(object(JsonDocuments.parse(line.substring(11))));
            }
            return lines;
        }
    }

    static Run run(KernelEntry entry, String stdin, String... argv) {
        StringWriter stdout = new StringWriter();
        StringWriter stderr = new StringWriter();
        int exit = entry.run(List.of(argv), new StringReader(stdin), stdout, stderr);
        return new Run(exit, stdout.toString(), stderr.toString());
    }

    static Map<String, String> environment(String... pairs) {
        Map<String, String> environment = new HashMap<>();
        for (int index = 0; index + 1 < pairs.length; index += 2) environment.put(pairs[index], pairs[index + 1]);
        return environment;
    }

    /** Standard output written line by line, signalling each tagged answer as it is written. */
    static final class ObservedOutput extends Writer {
        final List<Map<String, Object>> lines = Collections.synchronizedList(new ArrayList<>());
        private final StringBuilder pending = new StringBuilder();
        private final Map<String, CountDownLatch> written = new HashMap<>();

        synchronized CountDownLatch written(String envelopeId) {
            return written.computeIfAbsent(envelopeId, ignored -> new CountDownLatch(1));
        }

        @Override
        public synchronized void write(char[] buffer, int offset, int length) {
            pending.append(buffer, offset, length);
            int newline;
            while ((newline = pending.indexOf("\n")) >= 0) {
                String line = pending.substring(0, newline);
                pending.delete(0, newline + 1);
                Map<String, Object> record = object(JsonDocuments.parse(line));
                lines.add(record);
                if (record.get("envelopeId") instanceof String id) written(id).countDown();
            }
        }

        @Override
        public void flush() {}

        @Override
        public void close() {}
    }

    /** A channel writer that blocks every write until it is released. */
    static final class GatedWriter {
        private final CountDownLatch open = new CountDownLatch(1);
        private final List<String> written = new ArrayList<>();

        GatedWriter(boolean opened) {
            if (opened) open.countDown();
        }

        void write(String line) {
            try {
                open.await();
            } catch (InterruptedException interrupted) {
                Thread.currentThread().interrupt();
                return;
            }
            synchronized (written) {
                written.add(line);
            }
        }

        void release() {
            open.countDown();
        }

        List<Map<String, Object>> channel() {
            List<Map<String, Object>> lines = new ArrayList<>();
            synchronized (written) {
                for (String line : String.join("", written).split("\n")) {
                    if (!line.isEmpty()) lines.add(object(JsonDocuments.parse(line.substring("SFX_OBSERVATION ".length()))));
                }
            }
            return lines;
        }
    }
}
