package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.object;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.kernel.bootstrap.CliInvocationContract;
import scenario.kernel.kernel.bootstrap.CommandCarrier;
import scenario.kernel.kernel.bootstrap.DeliveryTransport;
import scenario.kernel.platform.SemanticContractCatalogAdmission;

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

        suite.run("the corpus and the admitted contract agree", () -> {
            Map<String, Object> requestSchema = object(Conformance.json("kernel/schemas/cli-invocation-request.v1.schema.json"));
            assertEquals(requestSchema.get("$id"), contract.get("requestSchemaId"), "requestSchemaId");
            List<Object> declaredFields = new ArrayList<>(object(object(contract.get("requestSchema")).get("properties")).keySet());
            Conformance.assertJson(declaredFields, contract.get("requestFields"), "requestFields follow the request schema");
            CliInvocationContract.contractDocument(contract);
        });

        suite.run("the transport ground is the declared contract's", () -> {
            Map<String, Object> transport = object(contract.get("transport"));
            assertEquals(contract.get("deliveryType"), DeliveryTransport.DELIVERY_TYPE, "deliveryType");
            assertEquals(transport.get("deliveryType"), DeliveryTransport.DELIVERY_TYPE, "transport.deliveryType");
            assertEquals(transport.get("observationMember"), DeliveryTransport.OBSERVATION_MEMBER, "observationMember");
            assertEquals(transport.get("envelopeIdMember"), DeliveryTransport.ENVELOPE_ID_MEMBER, "envelopeIdMember");
            assertEquals(object(transport.get("envelopeIdSchema")).get("pattern"), DeliveryTransport.ENVELOPE_ID_PATTERN,
                "envelopeIdSchema.pattern");
            List<Object> members = array(contract.get("deliveryMembers"));
            check(members.contains(DeliveryTransport.OBSERVATION_MEMBER) && members.contains(DeliveryTransport.ENVELOPE_ID_MEMBER),
                "the transport members are delivery members");
        });

        for (Object item : array(corpus.get("vocabularyVectors"))) {
            Map<String, Object> vector = object(item);
            if (!vector.containsKey("identity")) continue;
            String id = (String) vector.get("vectorId");
            suite.run("declared identity: " + id, () -> {
                Map<String, Object> identity = object(vector.get("identity"));
                // The declared identity expression is matched from the start of the value.
                boolean matched = CliInvocationContract.declaredIdentity(contract, identity.get("object"))
                    .matcher((String) identity.get("value")).lookingAt();
                assertEquals("ADMITTED".equals(vector.get("expect")), matched, id);
            });
        }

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

    private static Map<String, Object> operations(Map<String, Object> authorities) {
        return object(copy(authorities.get("operations")));
    }

    private static Map<String, Object> defaultEnvelope(Map<String, Object> contract, Map<String, Object> vector) {
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("deliveryType", contract.get("deliveryType"));
        envelope.put("operation", vector.get("operation"));
        envelope.put("request", copy(vector.get("request")));
        return envelope;
    }

    /** The refusal code is the observable: any refusal's message, or null when admitted. */
    static String refusal(Object envelope, Map<String, Object> operations, Map<String, Object> contract) {
        try {
            CommandCarrier.validateDatabaseCommand(envelope, operations, contract);
        } catch (RuntimeException error) {
            return error.getMessage();
        }
        return null;
    }
}
