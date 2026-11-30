package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.UnaryOperator;
import scenario.kernel.kernel.bootstrap.KernelObservation;

/**
 * Drives the shared kernel observation-filter corpus through the Java filter.
 * The vector is the specification: {@code conformance/corpus/kernel/observation-filter.v1.json}.
 * A per-input vector runs every input through a fresh filter; a per-invocation
 * vector runs every input through one filter instance in order, so the
 * invocation byte budget is exercised across events.
 */
public final class ObservationFilterConformanceSuite {
    static final String CORPUS = "conformance/corpus/kernel/observation-filter.v1.json";
    static final String CONFORMANCE_TYPE = "kernel-observation-filter-conformance.v1";

    private ObservationFilterConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("OBSERVATION FILTER");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        replay(suite, "observation filter", CORPUS, CONFORMANCE_TYPE);
    }

    /**
     * Replays one observation-filter-shaped corpus: each vector names its
     * authority, its inputs, the expected outputs and the filter lifetime; a
     * refusal vector names the code the authority must be refused with.
     */
    static void replay(Conformance suite, String label, String corpusPath, String conformanceType) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(corpusPath, conformanceType);
        Map<String, Object> authorities = object(corpus.get("authorities"));
        List<Object> vectors = array(corpus.get("vectors"));
        suite.run(label + ": the corpus carries vectors", () -> check(!vectors.isEmpty(), "the corpus must carry vectors"));
        for (Object item : vectors) {
            Map<String, Object> vector = object(item);
            String vectorId = String.valueOf(vector.get("vectorId"));
            suite.run(label + ": " + vectorId, () -> replayVector(vectorId, vector, authorities));
        }
    }

    @SuppressWarnings("unchecked")
    private static void replayVector(String vectorId, Map<String, Object> vector, Map<String, Object> authorities) {
        Object authority = authorities.get(String.valueOf(vector.get("authorityRef")));
        List<Object> inputs = array(vector.get("inputs"));
        List<Object> expected = array(vector.get("expected"));
        Object originals = copy(inputs);
        Object refusal = vector.get("refusal");
        if (refusal != null) {
            Map<String, Object> declared = object(refusal);
            check("authority-resolution".equals(declared.get("locus")), vectorId + ": refusal locus is authority-resolution");
            KernelObservation.AuthorityNotResolvedException error = Conformance.expectThrows(
                KernelObservation.AuthorityNotResolvedException.class,
                () -> KernelObservation.createObservationFilter(authority),
                vectorId);
            Conformance.assertEquals(declared.get("code"), error.code(), vectorId + ": refusal code");
            check(String.valueOf(error.getMessage()).contains(String.valueOf(declared.get("code"))),
                vectorId + ": the refusal message carries the code");
            check(expected.isEmpty(), vectorId + ": a refusal vector filters no observation");
            return;
        }
        check(inputs.size() == expected.size(), vectorId + ": inputs and expected differ in length");
        Object lifetime = vector.get("filterLifetime");
        List<Object> results = new ArrayList<>();
        if ("per-invocation".equals(lifetime)) {
            UnaryOperator<Map<String, Object>> filter = KernelObservation.createObservationFilter(authority);
            for (Object input : inputs) results.add(filter.apply((Map<String, Object>) input));
        } else if ("per-input".equals(lifetime)) {
            for (Object input : inputs) {
                results.add(KernelObservation.createObservationFilter(authority).apply((Map<String, Object>) input));
            }
        } else {
            throw new AssertionError(vectorId + ": undeclared filterLifetime " + lifetime);
        }
        assertJson(expected, results, vectorId);
        assertJson(originals, inputs, vectorId + ": the filter must not mutate its input");
    }
}
