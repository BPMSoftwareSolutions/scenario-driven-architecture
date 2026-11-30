package scenario.kernel.conformance;

/**
 * Drives the shared observation value-projection and signal-projection corpora
 * through the Java filter. The vectors are the specification:
 * {@code conformance/corpus/kernel/observation-value-projection.v1.json} and
 * {@code conformance/corpus/kernel/observation-signal-projection.v1.json}. A
 * refusal vector proves the authority is refused at resolution with the declared
 * code and filters no observation.
 */
public final class ObservationProjectionConformanceSuite {
    private ObservationProjectionConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("OBSERVATION PROJECTION");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        ObservationFilterConformanceSuite.replay(suite, "observation value projection",
            "conformance/corpus/kernel/observation-value-projection.v1.json",
            "kernel-observation-value-projection-conformance.v1");
        ObservationFilterConformanceSuite.replay(suite, "observation signal projection",
            "conformance/corpus/kernel/observation-signal-projection.v1.json",
            "kernel-observation-signal-projection-conformance.v1");
    }
}
