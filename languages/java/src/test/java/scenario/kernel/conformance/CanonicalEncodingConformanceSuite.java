package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;
import static scenario.kernel.conformance.Conformance.string;

import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.CanonicalRecord;
import scenario.kernel.adapters.CanonicalRecord.CanonicalRecordException;
import scenario.kernel.adapters.CanonicalRecord.Declarations;
import scenario.kernel.adapters.Ce1;
import scenario.kernel.adapters.Ce1.Ce1Exception;

/**
 * Drives the canonical semantic record and CE1 vector corpus
 * {@code conformance/corpus/kernel/canonical-encoding.v1.json} through
 * {@link CanonicalRecord} and {@link Ce1}: one case per vector, covering the
 * normalize, roundtrip, decode and refuse families byte for byte under the
 * corpus's test-local declarations, plus the corpus count check. The laws are
 * L1 (decode of encode), L2 (encode of decode), L3 (equal records, equal
 * bytes) and L6 (an undeclared enum id fails closed). Siblings:
 * {@code languages/python/tests/conformance/test_canonical_encoding_vectors.py},
 * {@code languages/csharp/tests/ScenarioKernel.ConformanceTests/CanonicalEncodingConformanceTests.cs}.
 */
public final class CanonicalEncodingConformanceSuite {
    private static final String CORPUS_PATH = "conformance/corpus/kernel/canonical-encoding.v1.json";
    private static final String CONFORMANCE_TYPE = "kernel-canonical-encoding-conformance.v1";
    private static final HexFormat HEX = HexFormat.of();

    private CanonicalEncodingConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("CANONICAL ENCODING");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS_PATH, CONFORMANCE_TYPE);
        List<Object> vectors = array(corpus.get("vectors"));
        check(!vectors.isEmpty(), "the corpus must carry vectors");
        Declarations declarations = Declarations.fromCorpus(object(corpus.get("recordTypes")), object(corpus.get("dictionaries")));
        for (Object item : vectors) {
            Map<String, Object> vector = object(item);
            String vectorId = string(vector.get("vectorId"));
            suite.run("canonical encoding " + vectorId, () -> replay(vector, declarations));
        }
        suite.run("canonical encoding corpus counts match the vectors", () -> counts(corpus, vectors));
    }

    private static void replay(Map<String, Object> vector, Declarations declarations) {
        Map<String, Object> expected = object(vector.get("expected"));
        String family = string(vector.get("family"));
        switch (family) {
            case "normalize" -> normalizeFamily(vector, expected, declarations);
            case "roundtrip" -> roundtripFamily(vector, declarations);
            case "decode" -> decodeFamily(vector, expected, declarations);
            case "refuse" -> refuseFamily(vector, expected, declarations);
            default -> throw new AssertionError(vector.get("vectorId") + ": undeclared family " + family);
        }
    }

    private static byte[] inputBytes(Map<String, Object> vector) {
        if (vector.containsKey("inputHex")) return HEX.parseHex(string(vector.get("inputHex")));
        return string(vector.get("input")).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] utf8(Object text) {
        return string(text).getBytes(StandardCharsets.UTF_8);
    }

    private static void sameBytes(byte[] expected, byte[] actual, String message) {
        if (!Arrays.equals(expected, actual)) {
            throw new AssertionError(message + ": expected " + new String(expected, StandardCharsets.UTF_8)
                + " (" + HEX.formatHex(expected) + "), got " + new String(actual, StandardCharsets.UTF_8)
                + " (" + HEX.formatHex(actual) + ")");
        }
    }

    private static void normalizeFamily(Map<String, Object> vector, Map<String, Object> expected, Declarations declarations) {
        String id = string(vector.get("vectorId"));
        String recordType = string(vector.get("recordType"));
        byte[] data = inputBytes(vector);
        byte[] canonical = CanonicalRecord.normalize(data, recordType, declarations);
        sameBytes(utf8(expected.get("canonical")), canonical, id + ": canonical bytes differ");
        assertEquals(((Number) expected.get("byteLength")).longValue(), (long) canonical.length, id + ": byteLength differs");
        assertEquals(string(expected.get("sha256")), "sha256:" + Conformance.sha256Hex(canonical), id + ": sha256 differs");
        Object value = CanonicalRecord.read(data, recordType, declarations);
        sameBytes(canonical, CanonicalRecord.write(value), id + ": write of read differs");
        byte[] encoded = Ce1.encode(value, recordType, declarations);
        assertEquals(string(expected.get("ce1Hex")), HEX.formatHex(encoded), id + ": ce1Hex differs");
        Object decoded = Ce1.decode(HEX.parseHex(string(expected.get("ce1Hex"))), recordType, declarations);
        sameBytes(canonical, CanonicalRecord.write(decoded), id + ": write of decode differs");
        sameBytes(canonical, CanonicalRecord.normalize(canonical, recordType, declarations), id + ": normalize is not idempotent");
    }

    private static void roundtripFamily(Map<String, Object> vector, Declarations declarations) {
        String id = string(vector.get("vectorId"));
        String recordType = string(vector.get("recordType"));
        byte[] canonical = utf8(vector.get("canonical"));
        Object value = CanonicalRecord.read(canonical, recordType, declarations);
        sameBytes(canonical, CanonicalRecord.write(value), id + ": write of read differs");
        byte[] encoded = Ce1.encode(value, recordType, declarations);
        assertEquals(string(object(vector.get("expected")).get("ce1Hex")), HEX.formatHex(encoded), id + ": ce1Hex differs");
        Object decoded = Ce1.decode(encoded, recordType, declarations);
        sameBytes(canonical, CanonicalRecord.write(decoded), id + ": write of decode differs");
        sameBytes(encoded, Ce1.encode(decoded, recordType, declarations), id + ": encode of decode differs");
        sameBytes(canonical, CanonicalRecord.normalize(canonical, recordType, declarations), id + ": normalize is not idempotent");
    }

    private static void decodeFamily(Map<String, Object> vector, Map<String, Object> expected, Declarations declarations) {
        String id = string(vector.get("vectorId"));
        String recordType = string(vector.get("recordType"));
        byte[] data = HEX.parseHex(string(vector.get("ce1Hex")));
        if (expected.containsKey("failureCode")) {
            refuseDecode(id, data, recordType, string(expected.get("failureCode")), declarations);
            return;
        }
        Object decoded = Ce1.decode(data, recordType, declarations);
        sameBytes(utf8(expected.get("canonical")), CanonicalRecord.write(decoded), id + ": canonical of decode differs");
        assertEquals(string(expected.get("reencodedHex")), HEX.formatHex(Ce1.encode(decoded, recordType, declarations)),
            id + ": reencodedHex differs");
    }

    private static void refuseFamily(Map<String, Object> vector, Map<String, Object> expected, Declarations declarations) {
        String id = string(vector.get("vectorId"));
        String recordType = string(vector.get("recordType"));
        String code = string(expected.get("failureCode"));
        if ("normalize".equals(vector.get("stage"))) {
            CanonicalRecordException error = expectThrows(CanonicalRecordException.class,
                () -> CanonicalRecord.read(inputBytes(vector), recordType, declarations), id);
            assertEquals(code, error.code(), id + ": refusal code differs");
            return;
        }
        refuseDecode(id, HEX.parseHex(string(vector.get("ce1Hex"))), recordType, code, declarations);
    }

    private static void refuseDecode(String id, byte[] data, String recordType, String code, Declarations declarations) {
        Ce1Exception error = expectThrows(Ce1Exception.class, () -> Ce1.decode(data, recordType, declarations), id);
        assertEquals(code, error.code(), id + ": refusal code differs");
    }

    private static void counts(Map<String, Object> corpus, List<Object> vectors) {
        Map<String, Object> counts = object(corpus.get("counts"));
        assertEquals(((Number) counts.get("total")).longValue(), (long) vectors.size(), "counts.total");
        Map<String, Object> byFamily = new LinkedHashMap<>();
        Map<String, Object> byCategory = new LinkedHashMap<>();
        for (Object item : vectors) {
            Map<String, Object> vector = object(item);
            byFamily.merge(string(vector.get("family")), 1L, (a, b) -> (Long) a + (Long) b);
            byCategory.merge(string(vector.get("category")), 1L, (a, b) -> (Long) a + (Long) b);
        }
        Conformance.assertJson(counts.get("byFamily"), byFamily, "counts.byFamily");
        Conformance.assertJson(counts.get("byCategory"), byCategory, "counts.byCategory");
    }
}
