package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.io.StringReader;
import java.io.StringWriter;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.kernel.bootstrap.DeclarationCache;
import scenario.kernel.kernel.bootstrap.DeclaredReadPort;
import scenario.kernel.kernel.bootstrap.DeliveryObservation;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.ObservationChannel;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.kernel.bootstrap.RuntimeConfiguration;
import scenario.kernel.kernel.bootstrap.ObservationChannel.ObservationBounds;
import scenario.kernel.kernel.bootstrap.ObservationChannel.ObservationSinks;

/**
 * The shared delivery observation sampling corpus.
 *
 * <p>conformance/corpus/delivery-observation-sampling/vectors.v1.json: the
 * admission decision and the envelope member check (S1, S10) are replayed in
 * full. The channel's asynchronous emission with a stalled writer (S11, S12) is
 * replayed for the single-delivery channel vectors through the real delivery
 * observation and the real channel, and for every channel vector through the
 * resident delivery. The delivery vectors' frames, counts, result lines and
 * exits (S2-S8) run through the real resident delivery, the entry's real
 * envelope path and the real channel, with a planned slot and a planned carrier
 * (python test_delivery_observation.py). The unsampled telemetry resolution (S3)
 * and the one-shot envelope's frames run through the real entry with a stub
 * carrier.
 */
public final class DeliveryObservationConformanceSuite {
    private static final String CORPUS = "conformance/corpus/delivery-observation-sampling/vectors.v1.json";
    private static final String CONTRACT = "kernel/contracts/cli/cli-invocation-contract.v1.json";
    private static final String OPERATIONS = "conformance/corpus/kernel/cli-invocation-contract.v1.json";
    private static final ObservationSinks TAKE_EVERYTHING = new ObservationSinks(value -> true, value -> {});

    private DeliveryObservationConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DELIVERY OBSERVATION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, "delivery-observation-sampling-conformance.v1");
        Map<String, Object> contract = object(Conformance.json(CONTRACT));
        Map<String, Object> operations = object(object(object(Conformance.json(OPERATIONS)).get("authorities")).get("operations"));

        for (Object item : array(corpus.get("admission"))) {
            Map<String, Object> vector = object(item);
            String id = (String) vector.get("vectorId");
            suite.run("admission decides the delivery, its sink and its frames: " + id, () -> {
                Map<String, Object> envelope = envelope("admission", vector);
                DeliveryObservation decision = DeliveryObservation.admit(
                    envelope, Boolean.TRUE.equals(vector.get("processObservation")), value -> true, TAKE_EVERYTHING);
                Map<String, Object> expect = object(vector.get("expect"));
                assertEquals(expect.get("sampled"), decision.sampled(), id + " sampled");
                assertEquals(expect.get("framed"), decision.framed(), id + " framed");
                assertEquals(expect.get("ref"), decision.ref(), id + " ref");
                assertEquals(decision.sampled(), decision.observe() != null, id + " an unsampled delivery has no sink");
                if (expect.get("wellFormed") != null) {
                    assertEquals(expect.get("wellFormed"),
                        DeliveryObservation.wellFormedDeliveryObservation(envelope.get("observation")), id + " wellFormed");
                }
            });
            suite.run("envelope validation refuses exactly the malformed members: " + id, () -> {
                Map<String, Object> envelope = envelope("say-hello-world", vector);
                Object wellFormed = object(vector.get("expect")).get("wellFormed");
                if (Boolean.FALSE.equals(wellFormed)) {
                    CommandCarrier.DatabaseCommandRejected refused = Conformance.expectThrows(
                        CommandCarrier.DatabaseCommandRejected.class,
                        () -> CommandCarrier.validateDatabaseCommand(envelope, object(copy(operations)), contract), id);
                    assertEquals("DELIVERY_PROTOCOL_REJECTED", refused.code(), id);
                } else {
                    CommandCarrier.validateDatabaseCommand(envelope, object(copy(operations)), contract);
                }
            });
        }

        for (Object item : array(corpus.get("channel"))) {
            Map<String, Object> vector = object(item);
            List<Object> envelopes = array(vector.get("envelopes"));
            if (envelopes.size() != 1) continue;
            String id = (String) vector.get("vectorId");
            suite.run("a stalled channel never holds the delivery: " + id, () -> replayChannel(vector));
        }

        for (Object item : array(corpus.get("deliveries"))) {
            Map<String, Object> vector = object(item);
            suite.run("a resident delivery frames, counts and closes each sampled delivery: " + vector.get("vectorId"),
                () -> replayDeliveries(vector));
        }

        for (Object item : array(corpus.get("channel"))) {
            Map<String, Object> vector = object(item);
            suite.run("a stalled channel never holds the resident delivery: " + vector.get("vectorId"),
                () -> replayResidentChannel(vector));
        }

        suite.run("only a sampled delivery resolves the telemetry authority", () -> {
            EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
            KernelEntry entry = new KernelEntry(delivery, Map.of());
            RuntimeConfiguration.KernelBootConfiguration boot = RuntimeConfiguration.readKernelBootConfiguration();
            Map<String, Object> envelope = envelope("resident-conformance", Map.of());
            for (Object[] decision : new Object[][] {{false, true}, {true, false}}) {
                Map<String, Object> observed = new LinkedHashMap<>(envelope);
                observed.put("observation", Map.of("sample", decision[0]));
                DeliveryObservation admitted = DeliveryObservation.admit(
                    observed, (Boolean) decision[1], value -> true, TAKE_EVERYTHING);
                entry.executeInScope(envelope, boot,
                    new DeclaredReadPort.DeclaredReads(null, DeclarationCache.uncachedDeclarations()),
                    null, admitted.observe(), null, null, 0, System.nanoTime(), admitted.sampled());
                if (Boolean.FALSE.equals(decision[0])) {
                    check(delivery.telemetryReads.isEmpty(), "an unsampled delivery under the process default resolves nothing");
                }
            }
            assertEquals(1, delivery.telemetryReads.size(), "the sampled delivery resolved the telemetry authority once");
        });

        for (boolean fails : new boolean[] {false, true}) {
            suite.run("a one-shot delivery closes its stream before its " + (fails ? "failure" : "result") + " line", () -> {
                EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
                Map<String, Object> step = new LinkedHashMap<>();
                step.put("behavior", fails ? "execution-failure" : "complete");
                step.put("records", 1L);
                delivery.execution = EntryHarness.planned(List.of(step));
                Map<String, Object> envelope = envelope("one-shot", Map.of("observation", Map.of("sample", true, "ref", "run:9")));
                StringWriter stdout = new StringWriter();
                StringWriter stderr = new StringWriter();
                int exit = new KernelEntry(delivery, Map.of()).run(List.of("--stdin-envelope"),
                    new StringReader(JsonDocuments.compact(envelope)), stdout, stderr);
                List<String> tokens = new ArrayList<>();
                for (String line : stderr.toString().split("\n")) {
                    if (!line.startsWith("SFX_OBSERVATION ")) continue;
                    Map<String, Object> frame = object(JsonDocuments.parse(line.substring("SFX_OBSERVATION ".length())));
                    assertFrame(frame);
                    tokens.add(token(frame));
                }
                Conformance.assertJson(List.of("opened@run:9", "record", "closed:1@run:9"), tokens, "the stream");
                Map<String, Object> delivered = object(JsonDocuments.parse(stdout.toString().strip()));
                assertEquals(fails, "failed".equals(delivered.get("disposition")), "the line");
                assertEquals(fails, exit != 0, "the exit");
            });
        }

        suite.run("the channel bounds are host configuration with declared ranges", () -> {
            Map<String, Object> declared = new LinkedHashMap<>();
            declared.put("queueEvents", 64L);
            declared.put("queueBytes", 2048L);
            declared.put("drainDeadlineMs", 100L);
            assertEquals(new ObservationBounds(64, 2048, 100), ObservationChannel.observationBounds(declared), "declared bounds");
            assertEquals(new ObservationBounds(7, 1048576, 2000),
                ObservationChannel.observationBounds(Map.of("queueEvents", 7L)), "an absent member keeps its default");
            List<Object> refused = new ArrayList<>();
            refused.add(Map.of("queueEvents", 0L));
            refused.add(Map.of("queueBytes", 63L));
            refused.add(Map.of("drainDeadlineMs", 60001L));
            refused.add(Map.of("queueEvents", "64"));
            refused.add(Map.of("queueEvents", JsonDocuments.parse("1.5")));
            refused.add(Map.of("queueEvents", true));
            refused.add(Map.of("queue", 64L));
            refused.add(List.of());
            refused.add(null);
            for (Object configuration : refused) {
                IllegalArgumentException rejected = Conformance.expectThrows(IllegalArgumentException.class,
                    () -> ObservationChannel.observationBounds(configuration), Conformance.render(configuration));
                assertEquals("RUNTIME_CONFIGURATION_REJECTED", rejected.getMessage(), Conformance.render(configuration));
            }
        });

        suite.run("an unframed delivery writes no frame and a framed one opens and closes once", () -> {
            List<Object> frames = new ArrayList<>();
            ObservationSinks sinks = new ObservationSinks(value -> true, frames::add);
            Map<String, Object> unframed = new LinkedHashMap<>();
            unframed.put("observation", Map.of("sample", false));
            DeliveryObservation silent = DeliveryObservation.admit(unframed, true, value -> true, sinks);
            silent.open();
            silent.close();
            check(frames.isEmpty(), "an unframed delivery writes no frame");
            Map<String, Object> framed = new LinkedHashMap<>();
            framed.put("observation", Map.of("sample", true, "ref", "run:7"));
            DeliveryObservation stream = DeliveryObservation.admit(framed, false, value -> true, sinks);
            stream.close();
            check(frames.isEmpty(), "a delivery that never opened never closes");
            stream.open();
            stream.open();
            stream.observe().accept(Map.of("observationType", "fixture-record.v1"));
            stream.close();
            stream.close();
            List<String> tokens = new ArrayList<>();
            for (Object frame : frames) {
                assertFrame(object(frame));
                tokens.add(token(object(frame)));
            }
            Conformance.assertJson(List.of("opened@run:7", "closed:1@run:7"), tokens, "one frame pair");
        });
    }

    private static Map<String, Object> envelope(String subject, Map<String, Object> vector) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("object", "capability");
        request.put("verb", "observe");
        request.put("subject", subject);
        request.put("input", new LinkedHashMap<>());
        request.put("observationAltitudes", new ArrayList<>(List.of("scenario")));
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("deliveryType", "sfx-command-delivery.v1");
        envelope.put("operation", "observe");
        envelope.put("request", request);
        if (vector.containsKey("observation") && !Boolean.TRUE.equals(vector.get("observationAbsent"))) {
            envelope.put("observation", copy(vector.get("observation")));
        }
        return envelope;
    }

    /** A channel writer that blocks every write until it is released. */
    private static final class GatedWriter {
        private final CountDownLatch open = new CountDownLatch(1);
        private final List<String> written = new ArrayList<>();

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

    private static String machineLine(Object value) {
        return "SFX_OBSERVATION " + JsonDocuments.canonicalize(value) + "\n";
    }

    private static void replayChannel(Map<String, Object> vector) throws Exception {
        Map<String, Object> declared = object(vector.get("bounds"));
        Map<String, Object> step = object(array(vector.get("envelopes")).get(0));
        Map<String, Object> expect = object(vector.get("expect"));
        GatedWriter writer = new GatedWriter();
        ObservationChannel channel = new ObservationChannel(writer::write, ObservationChannel.observationBounds(declared));
        try {
            ObservationSinks sinks = new ObservationSinks(
                value -> channel.record(machineLine(value)), value -> channel.frame(machineLine(value)));
            DeliveryObservation delivery = DeliveryObservation.admit(envelope("channel", step), false, sinks.record(), sinks);
            long started = System.nanoTime();
            delivery.open();
            long records = step.get("records") instanceof Number count ? count.longValue() : 0;
            for (long index = 0; index < records; index++) {
                Map<String, Object> record = new LinkedHashMap<>();
                record.put("observationType", "fixture-record.v1");
                record.put("index", index);
                delivery.observe().accept(record);
            }
            delivery.close();
            long elapsedMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - started);
            check(elapsedMs < 1000, "recording returned while the writer was stalled (" + elapsedMs + " ms)");
            if (!Boolean.TRUE.equals(vector.get("neverReleased"))) writer.release();
            assertEquals(expect.get("drained"), channel.drain(), "drained");
            if (expect.containsKey("channel")) {
                List<String> tokens = new ArrayList<>();
                for (Map<String, Object> line : writer.channel()) {
                    assertFrame(line);
                    tokens.add(token(line));
                }
                Conformance.assertJson(expect.get("channel"), tokens, "channel tokens");
            }
        } finally {
            writer.release();
        }
    }

    // python _run_deliveries: the real resident loop and the entry's real envelope
    // path over a planned slot and carrier, recording on the given channel.
    private record Delivered(int exit, List<String> lines) {}

    private static Delivered runDeliveries(Map<String, Object> vector, ObservationChannel channel, boolean processObservation)
        throws Exception {
        List<Object> steps = array(vector.get("envelopes"));
        EntryHarness.StubDelivery delivery = new EntryHarness.StubDelivery();
        delivery.execution = EntryHarness.planned(steps);
        ObservationSinks sinks = new ObservationSinks(
            value -> channel.record(machineLine(value)), value -> channel.frame(machineLine(value)));
        StringBuilder input = new StringBuilder();
        for (int index = 0; index < steps.size(); index++) {
            Map<String, Object> step = object(steps.get(index));
            String subject = step.get("subject") instanceof String declared ? declared : "delivery-" + index;
            input.append(JsonDocuments.compact(envelope(subject, step))).append('\n');
        }
        StringWriter stdout = new StringWriter();
        EntryHarness.PlannedSlot slot = new EntryHarness.PlannedSlot(steps);
        KernelEntry entry = new KernelEntry(delivery, Map.of());
        int exit = ResidentDelivery.run(new ResidentDelivery.Request(
            new StringReader(input.toString()), stdout, 5000, 1, 0, KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES,
            Conformance.root(), () -> slot,
            entry.residentExecutor(RuntimeConfiguration.readKernelBootConfiguration(), null),
            processObservation, sinks.record(), sinks));
        List<String> lines = new ArrayList<>();
        for (String line : stdout.toString().split("\n")) if (!line.isEmpty()) lines.add(line);
        return new Delivered(exit, lines);
    }

    private static List<String> lineKinds(List<String> lines) {
        List<String> kinds = new ArrayList<>();
        for (String line : lines) {
            kinds.add("failed".equals(object(JsonDocuments.parse(line)).get("disposition")) ? "failed" : "result");
        }
        return kinds;
    }

    private static void replayDeliveries(Map<String, Object> vector) throws Exception {
        EntryHarness.GatedWriter writer = new EntryHarness.GatedWriter(true);
        ObservationChannel channel = new ObservationChannel(writer::write);
        Delivered delivered = runDeliveries(vector, channel, Boolean.TRUE.equals(vector.get("processObservation")));
        assertEquals(true, channel.drain(), "drained");
        Map<String, Object> expect = object(vector.get("expect"));
        List<String> tokens = new ArrayList<>();
        for (Map<String, Object> line : writer.channel()) {
            assertFrame(line);
            tokens.add(token(line));
        }
        Conformance.assertJson(expect.get("channel"), tokens, "channel tokens");
        Conformance.assertJson(expect.get("lines"), lineKinds(delivered.lines()), "result lines");
        if (expect.get("equalLines") instanceof List<?> equal) {
            assertEquals(delivered.lines().get(((Number) equal.get(0)).intValue()),
                delivered.lines().get(((Number) equal.get(1)).intValue()), "byte-equal result lines");
        }
        assertEquals(((Number) expect.get("exit")).intValue(), delivered.exit(), "exit");
    }

    private static void replayResidentChannel(Map<String, Object> vector) throws Exception {
        EntryHarness.GatedWriter writer = new EntryHarness.GatedWriter(false);
        ObservationChannel channel = new ObservationChannel(writer::write,
            ObservationChannel.observationBounds(object(vector.get("bounds"))));
        Map<String, Object> expect = object(vector.get("expect"));
        try {
            // Every delivery finishes and writes its result while the writer cannot
            // write a single line.
            Delivered delivered = runDeliveries(vector, channel, false);
            Conformance.assertJson(expect.get("linesWhileStalled"), lineKinds(delivered.lines()), "lines while stalled");
            assertEquals(((Number) expect.get("exit")).intValue(), delivered.exit(), "exit");
            if (!Boolean.TRUE.equals(vector.get("neverReleased"))) writer.release();
            assertEquals(expect.get("drained"), channel.drain(), "drained");
            if (expect.containsKey("channel")) {
                List<String> tokens = new ArrayList<>();
                for (Map<String, Object> line : writer.channel()) {
                    assertFrame(line);
                    tokens.add(token(line));
                }
                Conformance.assertJson(expect.get("channel"), tokens, "channel tokens");
            }
        } finally {
            writer.release();
        }
    }

    private static String token(Map<String, Object> line) {
        String reference = line.get("ref") instanceof String ref ? "@" + ref : "";
        if (DeliveryObservation.OPENED_FRAME.equals(line.get("observationType"))) return "opened" + reference;
        if (DeliveryObservation.CLOSED_FRAME.equals(line.get("observationType"))) {
            long dropped = ((Number) line.get("dropped")).longValue();
            return "closed:" + line.get("records") + (dropped > 0 ? ";dropped:" + dropped : "") + reference;
        }
        return "record";
    }

    /** observation-stream-frame.v1: a closed object with its required members. */
    private static void assertFrame(Map<String, Object> frame) {
        Object kind = frame.get("observationType");
        boolean closed = DeliveryObservation.CLOSED_FRAME.equals(kind);
        if (!closed && !DeliveryObservation.OPENED_FRAME.equals(kind)) return;
        Set<String> allowed = closed
            ? Set.of("observationType", "ref", "observedAt", "records", "dropped")
            : Set.of("observationType", "ref", "observedAt");
        check(allowed.containsAll(frame.keySet()), "frame members " + frame.keySet());
        Instant.parse((String) frame.get("observedAt"));
        if (closed) {
            check(frame.get("records") instanceof Long records && records >= 0, "records");
            check(frame.get("dropped") instanceof Long dropped && dropped >= 0, "dropped");
        }
        if (frame.containsKey("ref")) check(frame.get("ref") instanceof String, "ref");
    }
}
