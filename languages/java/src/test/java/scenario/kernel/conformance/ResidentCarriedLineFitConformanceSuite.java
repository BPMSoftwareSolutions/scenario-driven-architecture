package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.io.StringReader;
import java.io.StringWriter;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.CarriedLineFit;
import scenario.kernel.kernel.bootstrap.KernelEntry;
import scenario.kernel.kernel.bootstrap.ObservationChannel;
import scenario.kernel.kernel.bootstrap.ResidentDelivery;
import scenario.kernel.platform.SemanticExecutionGraphScheduler;

/**
 * Resident delivery R7, as every kernel replays it
 * (conformance/corpus/resident-delivery/carried-line-fit.v1.json; csharp
 * ResidentCarriedLineFitConformanceTests): an answer over the carried line is
 * written without its execution record, an observation record over it as its
 * identifying members, and either keeps what it would have written as
 * byteLength. The resident output and the observation channel write through
 * the same functions; parts and frames are written as they are.
 */
public final class ResidentCarriedLineFitConformanceSuite {
    private static final String CORPUS = "conformance/corpus/resident-delivery/carried-line-fit.v1.json";

    private ResidentCarriedLineFitConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("RESIDENT CARRIED LINE FIT");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, "kernel-resident-delivery-conformance.v1");

        suite.run("carried line fit: the carried line is half the resident line", () -> {
            assertEquals(((Number) corpus.get("carriedLineBytes")).longValue(), (long) CarriedLineFit.CARRIED_LINE_BYTES,
                "corpus carriedLineBytes");
            assertEquals(KernelEntry.MAXIMUM_STANDARD_INPUT_BYTES / 2, CarriedLineFit.CARRIED_LINE_BYTES,
                "half the resident line");
        });

        for (Object item : array(corpus.get("answers"))) {
            Map<String, Object> vector = object(item);
            suite.run("carried line fit: answer " + vector.get("vectorId"),
                () -> replay(vector, CarriedLineFit::answer));
        }
        for (Object item : array(corpus.get("observations"))) {
            Map<String, Object> vector = object(item);
            suite.run("carried line fit: observation " + vector.get("vectorId"),
                () -> replay(vector, CarriedLineFit::observation));
        }

        suite.run("carried line fit: the resident output writes an oversized answer without its execution record,"
            + " and its part as it is", ResidentCarriedLineFitConformanceSuite::residentOutput);

        suite.run("carried line fit: the channel writes an oversized record as its identifying members,"
            + " and a frame as it is", ResidentCarriedLineFitConformanceSuite::observationChannel);
    }

    // The value's size is the corpus's; under the vector's bound it is written as
    // expected, member by member and in order, and the value itself is untouched.
    private static void replay(Map<String, Object> vector,
        BiFunction<Map<String, Object>, Long, Map<String, Object>> fit) {
        Map<String, Object> value = object(vector.get("value"));
        Object before = copy(value);
        assertEquals(((Number) vector.get("size")).longValue(), CarriedLineFit.size(value), "size");
        Map<String, Object> written = fit.apply(value, ((Number) vector.get("bound")).longValue());
        assertJson(vector.get("expect"), written, "written");
        assertEquals(JsonDocuments.compact(vector.get("expect")), JsonDocuments.compact(written), "member order");
        assertJson(before, value, "the value is not changed");
    }

    private static String filler(int characters) {
        return "x".repeat(characters);
    }

    private static void residentOutput() throws Exception {
        SemanticExecutionGraphScheduler.Provider part = ResidentHarness.providers().get("sda-kernel-delivery-part.v1");
        String filler = filler(CarriedLineFit.CARRIED_LINE_BYTES);
        ResidentDelivery.Executor executor = (envelope, reads, observation, setup, startedNanos) -> {
            ResidentHarness.provide(part, filler);
            Map<String, Object> status = new LinkedHashMap<>();
            status.put("status", "VERIFIED");
            Map<String, Object> result = new LinkedHashMap<>();
            result.put("disposition", "completed");
            result.put("outcome", status);
            result.put("cellTestimony", List.of(filler));
            Map<String, Object> outcome = new LinkedHashMap<>();
            outcome.put("result", result);
            return EntryHarness.terminated(outcome);
        };
        StringWriter output = new StringWriter();
        String input = ResidentHarness.line(ResidentHarness.inputEnvelope(Map.of("name", "big", "id", "env-1")));
        int exit = ResidentHarness.run(new StringReader(input), output, 60000, 1, 0, executor);
        assertEquals(0, exit, "exit");

        String text = output.toString();
        check(text.endsWith("\n"), "the answer ends its line");
        String[] lines = text.substring(0, text.length() - 1).split("\n", -1);
        assertEquals(2, lines.length, "a part and an answer");

        Map<String, Object> written = object(JsonDocuments.parse(lines[0]));
        assertEquals("env-1", written.get("envelopeId"), "part envelope id");
        assertEquals(filler, written.get("part"), "the part is written as it is");

        check(CarriedLineFit.bytes(lines[1]) < 1024, "the answer is " + lines[1].length() + " characters");
        Map<String, Object> answer = object(JsonDocuments.parse(lines[1]));
        assertEquals("env-1", answer.get("envelopeId"), "answer envelope id");
        assertEquals("terminated", answer.get("disposition"), "disposition");
        assertEquals(Boolean.TRUE, answer.get("truncated"), "truncated");
        check(((Number) answer.get("byteLength")).longValue() > CarriedLineFit.CARRIED_LINE_BYTES,
            "byteLength " + answer.get("byteLength"));
        Map<String, Object> result = object(object(answer.get("outcome")).get("result"));
        assertEquals("VERIFIED", object(result.get("outcome")).get("status"), "result outcome");
        assertEquals("completed", result.get("disposition"), "result disposition");
        check(!result.containsKey("cellTestimony"), "cellTestimony is not written");
        assertJson(List.of("envelopeId", "disposition", "outcome", "truncated", "byteLength"),
            List.copyOf(answer.keySet()), "member order");
    }

    private static void observationChannel() throws Exception {
        StringBuilder written = new StringBuilder();
        ObservationChannel channel = new ObservationChannel(written::append);
        String filler = filler(CarriedLineFit.CARRIED_LINE_BYTES);
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("observationType", "cell.completed");
        record.put("cellId", "c1");
        record.put("payload", filler);
        check(channel.record(record), "the record is admitted within the queue's bounds as written");
        Map<String, Object> frame = new LinkedHashMap<>();
        frame.put("observationType", "stream.closed");
        frame.put("payload", filler);
        channel.frame(ObservationChannel.machineLine(frame));
        check(channel.drain(), "drained");

        String text = written.toString();
        check(text.endsWith("\n"), "the frame ends its line");
        String[] lines = text.substring(0, text.length() - 1).split("\n", -1);
        assertEquals(2, lines.length, "a record and a frame");
        String prefix = "SFX_OBSERVATION ";
        check(lines[0].startsWith(prefix) && lines[1].startsWith(prefix), "machine lines");

        Map<String, Object> shortened = object(JsonDocuments.parse(lines[0].substring(prefix.length())));
        Map<String, Object> expected = new LinkedHashMap<>();
        expected.put("observationType", "cell.completed");
        expected.put("cellId", "c1");
        expected.put("truncated", true);
        expected.put("byteLength", CarriedLineFit.size(record));
        assertEquals(JsonDocuments.compact(expected), JsonDocuments.compact(shortened), "the record as R7 writes it");
        check(CarriedLineFit.size(record) > CarriedLineFit.CARRIED_LINE_BYTES, "the record was over the bound");

        assertEquals(JsonDocuments.compact(frame), lines[1].substring(prefix.length()), "the frame is written as it is");
    }
}
