package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.Map;
import scenario.kernel.kernel.bootstrap.CliInvocationContract;

/**
 * The shared CLI invocation contract corpus, as every target replays it.
 *
 * <p>conformance/corpus/kernel/cli-invocation-contract.v1.json: the contract
 * document is read from its admitted home; the operation rows are the corpus
 * fixture. The carrier's admission and the entry's vocabularies are the
 * contract's, never a table in this kernel.
 */
public final class CliInvocationContractConformanceSuite {
    private static final String CORPUS = "conformance/corpus/kernel/cli-invocation-contract.v1.json";

    private CliInvocationContractConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("CLI INVOCATION CONTRACT");
        register(suite);
        suite.finish();
    }

    public static void register(Conformance suite) throws Exception {
        Map<String, Object> corpus = Conformance.corpus(CORPUS, "kernel-cli-invocation-contract-conformance.v1");
        Map<String, Object> authorities = object(corpus.get("authorities"));
        Map<String, Object> contract = object(Conformance.json((String) authorities.get("contractRef")));

        // Identity admission is the conformance suite cli-identity-admitted.v1.
        suite.run("a contract missing a declared member is refused as malformed", () -> {
            Map<String, Object> edited = object(copy(contract));
            edited.remove("formatStyles");
            IllegalStateException refused = Conformance.expectThrows(IllegalStateException.class,
                () -> CliInvocationContract.contractDocument(edited), "malformed contract");
            assertEquals("CLI_INVOCATION_CONTRACT_MALFORMED:formatStyles", refused.getMessage(), "malformed member");
            IllegalStateException undeclared = Conformance.expectThrows(IllegalStateException.class,
                () -> CliInvocationContract.contractDocument(null), "undeclared contract");
            assertEquals("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + CliInvocationContract.AUTHORITY_ID,
                undeclared.getMessage(), "undeclared contract");
        });

        suite.run("the observation telemetry delivery is the contract's", () -> {
            Map<String, Object> envelope = CliInvocationContract.telemetryEnvelope(CliInvocationContract.contractDocument(contract));
            Map<String, Object> telemetry = object(contract.get("observationTelemetry"));
            assertEquals(contract.get("deliveryType"), envelope.get("deliveryType"), "deliveryType");
            assertEquals(telemetry.get("operation"), envelope.get("operation"), "operation");
            Conformance.assertJson(telemetry.get("request"), envelope.get("request"), "request");
            for (Object style : array(contract.get("formatStyles"))) {
                check(CliInvocationContract.isFormatStyle(style, contract), "declared style " + style);
            }
            check(!CliInvocationContract.isFormatStyle("undeclared-style", contract), "undeclared style");
        });
    }
}
