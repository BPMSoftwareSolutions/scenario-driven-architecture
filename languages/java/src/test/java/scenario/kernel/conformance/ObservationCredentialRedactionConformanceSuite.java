package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.LinkedHashMap;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.ReleasedCredentials;

/**
 * Issue #2: no released credential on the observation channel. The shared corpus
 * ({@code conformance/corpus/observation-credential-redaction/vectors.v1.json})
 * pins redaction (C3, C4) and registration at declared pointers (C1) on fresh
 * registries.
 */
public final class ObservationCredentialRedactionConformanceSuite {
    static final String CORPUS = "conformance/corpus/observation-credential-redaction/vectors.v1.json";
    static final String CONFORMANCE_TYPE = "observation-credential-redaction-conformance.v1";

    private ObservationCredentialRedactionConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("OBSERVATION CREDENTIAL REDACTION");
        register(suite);
        suite.finish();
    }

    @SuppressWarnings("unchecked")
    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, CONFORMANCE_TYPE);

        suite.run("credential redaction: the corpus marker is the kernel marker",
            () -> assertJson(corpus.get("marker"), ReleasedCredentials.MARKER, "marker"));

        for (Object item : array(corpus.get("redaction"))) {
            Map<String, Object> vector = object(item);
            String vectorId = String.valueOf(vector.get("vectorId"));
            suite.run("credential redaction: " + vectorId, () -> {
                ReleasedCredentials credentials = new ReleasedCredentials();
                for (Object value : array(vector.get("registered"))) credentials.register(value);
                Map<String, Object> record = (Map<String, Object>) copy(vector.get("record"));
                assertJson(vector.get("expect"), credentials.redact(record), vectorId);
                assertJson(vector.get("record"), record, vectorId + ": redaction must not mutate the record");
            });
        }

        for (Object item : array(corpus.get("pointers"))) {
            Map<String, Object> vector = object(item);
            String vectorId = String.valueOf(vector.get("vectorId"));
            suite.run("credential pointers: " + vectorId, () -> {
                ReleasedCredentials credentials = new ReleasedCredentials();
                credentials.registerAt(vector.get("result"), array(vector.get("pointers")));
                for (Object value : array(vector.get("registered"))) {
                    assertJson(Map.of("v", ReleasedCredentials.MARKER), credentials.redact(single(value)),
                        vectorId + ": registered " + value);
                }
                for (Object value : array(vector.get("notRegistered"))) {
                    assertJson(Map.of("v", value), credentials.redact(single(value)),
                        vectorId + ": not registered " + value);
                }
            });
        }

        suite.run("credential redaction: a record carrying no credential is returned as the same object", () -> {
            ReleasedCredentials credentials = new ReleasedCredentials();
            credentials.register("probe-unseen");
            Map<String, Object> record = single("nothing here");
            check(credentials.redact(record) == record, "an unredacted record is the same object");
        });

        suite.run("credential redaction: an empty or non-string value registers nothing", () -> {
            ReleasedCredentials credentials = new ReleasedCredentials();
            credentials.register("");
            credentials.register(42L);
            credentials.register(null);
            Map<String, Object> record = single("");
            check(credentials.redact(record) == record, "nothing was registered");
        });
    }

    private static Map<String, Object> single(Object value) {
        Map<String, Object> record = new LinkedHashMap<>();
        record.put("v", value);
        return record;
    }
}
