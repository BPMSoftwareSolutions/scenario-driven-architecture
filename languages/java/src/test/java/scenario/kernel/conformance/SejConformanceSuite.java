package scenario.kernel.conformance;

import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.adapters.SemanticTransformationProgram;
import scenario.kernel.adapters.SemanticTransformationRefusalException;

/**
 * Dependency-free native runner for the shared SEJ corpus. The corpus expected
 * values are the authority; this suite consumes the pinned bundle bytes and
 * never supplies its own acceptance policy.
 */
public final class SejConformanceSuite {
    private static final String AUTHORITY_ROOT = "kernel/semantic-authority/consumer/";
    private static int tests;
    private static int passed;

    private SejConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        tests = 0;
        passed = 0;
        sharedAcceptanceCorpus();
        pureProfileCorpus();
        documentSelectionCorpus();
        commandEnvelopeCorpus();
        graphDispatchCorpus();
        commandTimingCorpus();
        parityDigest();
        programAdmissionDenials();
        valueAdmissionDenials();
        budgets();
        System.out.printf("JAVA SEJ CONFORMANCE: tests %d, pass %d, fail %d%n", tests, passed, tests - passed);
        if (passed != tests) System.exit(1);
    }

    private static void sharedAcceptanceCorpus() throws Exception {
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.bundle.v1.json")));
        SemanticTransformationProgram program = SemanticTransformationProgram.load(
            bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
            bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
            bundle);
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/kernel-acceptance.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            run("shared acceptance: " + vector.get("id"), () -> assertOutcome(
                program, (String) vector.get("entry"), vector.get("input"), vector.get("expected"), (String) vector.get("refused")));
        }
    }

    private static void pureProfileCorpus() throws Exception {
        Map<String, Object> profile = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "sej-pure-profile.v1.json")));
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/pure-profile.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            run("pure profile: " + vector.get("id"), () -> {
                Map<String, Object> adjusted = new LinkedHashMap<>(profile);
                Map<String, Object> limits = new LinkedHashMap<>(object(profile.get("limits")));
                if (vector.get("limits") != null) limits.putAll(object(vector.get("limits")));
                adjusted.put("limits", limits);
                Object authority = vector.get("authority") != null
                    ? vector.get("authority")
                    : JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.v1.json"));
                if (vector.get("refused") != null) {
                    expectRefusal((String) vector.get("refused"), () ->
                        new SemanticTransformationProgram(authority, adjusted).execute((String) vector.get("entry"), vector.get("input")));
                    return;
                }
                SemanticTransformationProgram program = new SemanticTransformationProgram(authority, adjusted);
                assertOutcome(program, (String) vector.get("entry"), vector.get("input"), vector.get("expected"), null);
            });
        }
    }

    private static void documentSelectionCorpus() throws Exception {
        Map<String, Object> corpus = object(JsonDocuments.read(Path.of("conformance/corpus/sej/document-selection.v1.json")));
        Map<String, Object> profile = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "sej-pure-profile.v1.json")));
        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(item);
            run("document selection: " + vector.get("id"), () -> {
                Map<String, Object> input = new LinkedHashMap<>(object(vector.get("input")));
                if (vector.get("documentFixtures") != null) {
                    for (Map.Entry<String, Object> fixture : object(vector.get("documentFixtures")).entrySet()) {
                        input.put(fixture.getKey(), expandDocument(corpus, (String) fixture.getValue()));
                    }
                }
                Map<String, Object> adjusted = new LinkedHashMap<>(profile);
                Map<String, Object> limits = new LinkedHashMap<>(object(profile.get("limits")));
                if (vector.get("limits") != null) limits.putAll(object(vector.get("limits")));
                adjusted.put("limits", limits);
                Object authority = vector.get("authority") != null
                    ? vector.get("authority")
                    : JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.v1.json"));
                if (vector.get("refused") != null) {
                    expectRefusal((String) vector.get("refused"), () ->
                        new SemanticTransformationProgram(authority, adjusted).execute((String) vector.get("entry"), input));
                    return;
                }
                SemanticTransformationProgram program = new SemanticTransformationProgram(authority, adjusted);
                assertOutcome(program, (String) vector.get("entry"), input, vector.get("expected"), null);
            });
        }
    }

    private static void commandEnvelopeCorpus() throws Exception {
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "command-envelope.sej.bundle.v1.json")));
        SemanticTransformationProgram program = SemanticTransformationProgram.load(
            bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
            bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
            bundle);
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/command-envelope.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            run("command envelope: " + vector.get("id"), () -> assertOutcome(
                program, (String) vector.get("entry"), vector.get("input"), vector.get("expected"), (String) vector.get("refused")));
        }
    }

    private static void graphDispatchCorpus() throws Exception {
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "graph-dispatch-policy.sej.bundle.v1.json")));
        SemanticTransformationProgram program = SemanticTransformationProgram.load(
            bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
            bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
            bundle);
        run("graph dispatch bundle authority digest is pinned", () ->
            expectRefusal("SEJ_AUTHORITY_DIGEST_MISMATCH", () ->
                SemanticTransformationProgram.load(
                    "{}".getBytes(StandardCharsets.UTF_8),
                    bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
                    bundle)));
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/graph-dispatch.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            run("graph dispatch: " + vector.get("id"), () -> assertOutcome(
                program, (String) vector.get("entry"), vector.get("input"), vector.get("expected"), (String) vector.get("refused")));
        }
    }

    private static void commandTimingCorpus() throws Exception {
        for (String family : new String[] { "command-timing", "command-output" }) {
            Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + family + ".sej.bundle.v1.json")));
            SemanticTransformationProgram program = SemanticTransformationProgram.load(
                bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
                bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
                bundle);
            for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/" + family + ".v1.json"))).get("vectors"))) {
                Map<String, Object> vector = object(item);
                run(family + ": " + vector.get("id"), () -> assertOutcome(
                    program, (String) vector.get("entry"), vector.get("input"), vector.get("expected"), (String) vector.get("refused")));
            }
        }
    }

    // The C# parity target produced this digest over the same 120 cases using
    // its own canonical form. Hashing every outcome, not only the selected
    // vectors, makes outcome drift in either home visible here.
    private static void parityDigest() throws Exception {
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.bundle.v1.json")));
        Map<String, Object> profile = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "sej-pure-profile.v1.json")));
        StringBuilder payload = new StringBuilder();
        SemanticTransformationProgram acceptance = SemanticTransformationProgram.load(
            bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
            bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
            bundle);
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/kernel-acceptance.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            appendOutcome(payload, "acceptance:" + vector.get("id"),
                () -> acceptance.execute((String) vector.get("entry"), vector.get("input")));
        }
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/pure-profile.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            appendOutcome(payload, "pure:" + vector.get("id"), () -> {
                Map<String, Object> adjusted = new LinkedHashMap<>(profile);
                Map<String, Object> limits = new LinkedHashMap<>(object(profile.get("limits")));
                if (vector.get("limits") != null) limits.putAll(object(vector.get("limits")));
                adjusted.put("limits", limits);
                Object authority = vector.get("authority") != null
                    ? vector.get("authority")
                    : JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.v1.json"));
                return new SemanticTransformationProgram(authority, adjusted)
                    .execute((String) vector.get("entry"), vector.get("input"));
            });
        }
        Map<String, Object> corpus = object(JsonDocuments.read(Path.of("conformance/corpus/sej/document-selection.v1.json")));
        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(item);
            appendOutcome(payload, "document:" + vector.get("id"), () -> {
                Map<String, Object> input = new LinkedHashMap<>(object(vector.get("input")));
                if (vector.get("documentFixtures") != null) {
                    for (Map.Entry<String, Object> fixture : object(vector.get("documentFixtures")).entrySet()) {
                        input.put(fixture.getKey(), expandDocument(corpus, (String) fixture.getValue()));
                    }
                }
                Map<String, Object> adjusted = new LinkedHashMap<>(profile);
                Map<String, Object> limits = new LinkedHashMap<>(object(profile.get("limits")));
                if (vector.get("limits") != null) limits.putAll(object(vector.get("limits")));
                adjusted.put("limits", limits);
                Object authority = vector.get("authority") != null
                    ? vector.get("authority")
                    : JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.v1.json"));
                return new SemanticTransformationProgram(authority, adjusted)
                    .execute((String) vector.get("entry"), input);
            });
        }
        run("shared cases match the recorded C# parity digest", () -> {
            String digest = "sha256:" + HexFormat.of().formatHex(
                MessageDigest.getInstance("SHA-256").digest(payload.toString().getBytes(StandardCharsets.UTF_8)));
            check(digest.equals("sha256:e50a2f1d793eefb8bd2c4928a55a18cee7a8261c45d5403da4a7fbd055b7ef76"),
                "cross-target digest " + digest);
        });
    }

    private static void appendOutcome(StringBuilder payload, String id, Runner run) {
        payload.append(id).append('\u0000');
        try {
            payload.append("OK:").append(SemanticTransformationEngine.canonicalJson(run.run()));
        } catch (SemanticTransformationRefusalException error) {
            payload.append("REFUSED:").append(error.getCode());
        } catch (Exception error) {
            payload.append("ERROR:").append(error);
        }
        payload.append('\n');
    }

    private static void programAdmissionDenials() throws Exception {
        Map<String, Object> authority = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.v1.json")));
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.bundle.v1.json")));
        Map<String, Object> profile = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "sej-pure-profile.v1.json")));
        run("bundle authority digest is pinned", () -> {
            SemanticTransformationProgram.load(
                bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
                bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
                bundle);
            expectRefusal("SEJ_AUTHORITY_DIGEST_MISMATCH", () ->
                SemanticTransformationProgram.load("{}".getBytes(StandardCharsets.UTF_8), bytes(AUTHORITY_ROOT + bundle.get("profileRef")), bundle));
        });
        run("unknown and malformed nested operations are rejected before execution", () -> {
            for (Object expression : List.of(
                map("op", "host-execute", "value", "anything"),
                map("op", "if", "when", map("op", "literal", "value", false), "then", map("op", "host-execute"), "else", map("op", "literal", "value", null)),
                map("op", "object", "fields", map("result", map("op", "equals", "left", map("op", "literal", "value", 1)))))) {
                expectRefusal("SEJ_EXPRESSION_REJECTED", () ->
                    new SemanticTransformationProgram(probeAuthority(authority, expression), profile));
            }
        });
        run("unknown references, cycles, and duplicate identities fail admission", () -> {
            expectRefusal("SEJ_REFERENCE_REJECTED", () ->
                new SemanticTransformationProgram(probeAuthority(authority, callExpression("missing").get("expression")), profile));
            expectRefusal("SEJ_REFERENCE_CYCLE", () ->
                new SemanticTransformationProgram(probeAuthority(authority, callExpression("probe").get("expression")), profile));
            List<Object> duplicate = new ArrayList<>();
            duplicate.add(map("id", "probe", "expression", callExpression("probe").get("expression")));
            duplicate.add(map("id", "probe", "expression", callExpression("probe").get("expression")));
            Map<String, Object> authorityDocument = new LinkedHashMap<>(authority);
            authorityDocument.put("transformations", duplicate);
            expectRefusal("SEJ_AUTHORITY_REJECTED", () -> new SemanticTransformationProgram(authorityDocument, profile));
        });
    }

    private static void valueAdmissionDenials() throws Exception {
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.bundle.v1.json")));
        Map<String, Object> profile = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "sej-pure-profile.v1.json")));
        SemanticTransformationProgram program = SemanticTransformationProgram.load(
            bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
            bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
            bundle);
        run("execution limits and non-JSON values cannot be bypassed by input", () -> {
            expectRefusal("SEJ_VALUE_REJECTED", () -> program.execute("present", map("bad", Double.NaN)));
            expectRefusal("SEJ_LIMIT_EXCEEDED", () -> program.execute(
                "present", "x".repeat(((Number) object(profile.get("limits")).get("stringLength")).intValue() + 1)));
            Map<String, Object> tight = new LinkedHashMap<>(profile);
            Map<String, Object> limits = new LinkedHashMap<>(object(profile.get("limits")));
            limits.put("steps", 1L);
            tight.put("limits", limits);
            SemanticTransformationProgram strict = new SemanticTransformationProgram(
                JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.v1.json")), tight);
            expectRefusal("SEJ_LIMIT_EXCEEDED", () -> strict.execute("present", "x"));
        });
    }

    private static void budgets() throws Exception {
        Map<String, Object> bundle = object(JsonDocuments.read(Path.of(AUTHORITY_ROOT + "kernel-acceptance.sej.bundle.v1.json")));
        Map<String, Object> budget = object(object(JsonDocuments.read(Path.of("governance/sej-migrations/verification.v1.json"))).get("budgets"));
        List<Map<String, Object>> cases = new ArrayList<>();
        for (Object item : array(object(JsonDocuments.read(Path.of("conformance/corpus/sej/kernel-acceptance.v1.json"))).get("vectors"))) {
            Map<String, Object> vector = object(item);
            if ("evaluate-delivery".equals(vector.get("entry")) && vector.get("refused") == null) cases.add(vector);
        }
        run("acceptance meets the declared pure execution budgets", () -> {
            long start = System.nanoTime();
            SemanticTransformationProgram program = SemanticTransformationProgram.load(
                bytes(AUTHORITY_ROOT + bundle.get("authorityRef")),
                bytes(AUTHORITY_ROOT + bundle.get("profileRef")),
                bundle);
            double coldMs = (System.nanoTime() - start) / 1_000_000.0;
            start = System.nanoTime();
            for (int round = 0; round < 20; round++) {
                for (Map<String, Object> vector : cases) program.execute("evaluate-delivery", vector.get("input"));
            }
            double warmMs = (System.nanoTime() - start) / 1_000_000.0 / (20 * cases.size());
            System.out.printf("JAVA SEJ BUDGET: coldMs=%.3f warmMs=%.4f decisions=%d%n", coldMs, warmMs, 20 * cases.size());
            check(coldMs < ((Number) budget.get("coldLoadMilliseconds")).doubleValue(), "cold load " + coldMs);
            check(warmMs < ((Number) budget.get("warmDecisionMeanMilliseconds")).doubleValue(), "warm decision " + warmMs);
        });
    }

    private static void assertOutcome(
        SemanticTransformationProgram program,
        String entry,
        Object input,
        Object expected,
        String refused
    ) throws Exception {
        if (refused != null) {
            expectRefusal(refused, () -> program.execute(entry, input));
            return;
        }
        Object actual = program.execute(entry, input);
        String actualText = SemanticTransformationEngine.canonicalJson(actual);
        String expectedText = SemanticTransformationEngine.canonicalJson(expected);
        if (!actualText.equals(expectedText)) {
            throw new AssertionError(entry + " expected=" + expectedText + " actual=" + actualText);
        }
    }

    private static byte[] bytes(String path) throws Exception {
        return Files.readAllBytes(Path.of(path));
    }

    private static Map<String, Object> probeAuthority(Map<String, Object> authority, Object expression) {
        Map<String, Object> document = new LinkedHashMap<>(authority);
        List<Object> transformations = new ArrayList<>();
        transformations.add(map("id", "probe", "expression", expression));
        document.put("transformations", transformations);
        return document;
    }

    private static Map<String, Object> callExpression(String target) {
        return map("id", "probe", "expression", map("op", "call", "target", target, "value", map("op", "literal", "value", null)));
    }

    private static String expandDocument(Map<String, Object> corpus, String name) {
        StringBuilder document = new StringBuilder();
        for (Object part : array(object(corpus.get("documents")).get(name))) {
            if (part instanceof String text) document.append(text);
            else {
                Map<String, Object> repeated = object(part);
                int count = ((Number) repeated.get("count")).intValue();
                document.append(String.valueOf(repeated.get("repeat")).repeat(count));
            }
        }
        return document.toString();
    }

    private static void run(String name, CheckedRunnable test) {
        tests++;
        try {
            test.run();
            passed++;
            System.out.println("PASS " + name);
        } catch (SemanticTransformationRefusalException failure) {
            System.err.println("FAIL " + name + ": unexpected refusal " + failure.getCode());
            failure.printStackTrace(System.err);
        } catch (Throwable failure) {
            System.err.println("FAIL " + name + ": " + failure);
            failure.printStackTrace(System.err);
        }
    }

    private static void expectRefusal(String code, CheckedRunnable test) throws Exception {
        try {
            test.run();
        } catch (SemanticTransformationRefusalException error) {
            if (!code.equals(error.getCode())) {
                throw new AssertionError("expected refusal " + code + " but got " + error.getCode());
            }
            return;
        }
        throw new AssertionError("expected refusal " + code);
    }

    private static void check(boolean condition, String message) {
        if (!condition) throw new AssertionError(message);
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }

    @SuppressWarnings("unchecked")
    private static List<Object> array(Object value) {
        return (List<Object>) value;
    }

    private static Map<String, Object> map(Object... pairs) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < pairs.length; index += 2) result.put((String) pairs[index], pairs[index + 1]);
        return result;
    }

    @FunctionalInterface
    private interface CheckedRunnable {
        void run() throws Exception;
    }

    @FunctionalInterface
    private interface Runner {
        Object run() throws Exception;
    }
}
