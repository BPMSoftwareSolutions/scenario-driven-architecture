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
            assertEquals("cli-invocation-contract.v1", contract.get("contractType"), "contractType");
            Map<String, Object> requestSchema = object(Conformance.json("kernel/schemas/cli-invocation-request.v1.schema.json"));
            assertEquals(requestSchema.get("$id"), contract.get("requestSchemaId"), "requestSchemaId");
            List<Object> declaredFields = new ArrayList<>(object(object(contract.get("requestSchema")).get("properties")).keySet());
            Conformance.assertJson(declaredFields, contract.get("requestFields"), "requestFields follow the request schema");
            // The contract is admitted by its own schema.
            check(SemanticContractCatalogAdmission.matchesSchema(
                object(Conformance.json("kernel/schemas/cli-invocation-contract.v1.schema.json")), contract),
                "the contract is admitted by its own schema");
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

        for (Object item : array(corpus.get("vectors"))) {
            Map<String, Object> vector = object(item);
            String id = (String) vector.get("vectorId");
            suite.run("carrier admission: " + id, () -> {
                Map<String, Object> envelope = vector.get("envelope") instanceof Map<?, ?>
                    ? object(copy(vector.get("envelope")))
                    : defaultEnvelope(contract, vector);
                Map<String, Object> expect = object(vector.get("expect"));
                if ("ADMITTED".equals(expect.get("admission"))) {
                    Map<String, Object> admitted = CommandCarrier.validateDatabaseCommand(
                        envelope, operations(authorities), contract);
                    Map<String, Object> request = object(vector.get("request"));
                    assertEquals(request.get("object"), admitted.get("object"), id + " object");
                    assertEquals(request.get("verb"), admitted.get("verb"), id + " verb");
                } else {
                    assertEquals(expect.get("refusal"), refusal(envelope, operations(authorities), contract), id);
                }
            });
        }

        for (Object item : array(corpus.get("vocabularyVectors"))) {
            Map<String, Object> vector = object(item);
            String id = (String) vector.get("vectorId");
            suite.run("declared vocabulary: " + id, () -> {
                Object expect = vector.get("expect");
                if (vector.containsKey("inputType")) {
                    assertEquals("OFFERED".equals(expect),
                        CliInvocationContract.inputTypeOffered(vector.get("inputType"), contract), id);
                }
                if (vector.containsKey("observationAltitudes")) {
                    assertEquals("OFFERED".equals(expect),
                        CliInvocationContract.observationAltitudesOffered(vector.get("observationAltitudes"), contract), id);
                }
                if (vector.containsKey("identity")) {
                    Map<String, Object> identity = object(vector.get("identity"));
                    // The declared identity expression is matched from the start of the value.
                    boolean matched = CliInvocationContract.declaredIdentity(contract, identity.get("object"))
                        .matcher((String) identity.get("value")).lookingAt();
                    assertEquals("ADMITTED".equals(expect), matched, id);
                }
            });
        }

        suite.run("a vocabulary change is a contract edit, never a language change", () -> {
            // The delivery's members, the request's fields and the entry's input
            // types follow the declared contract: an edit there is admitted here.
            Map<String, Object> edited = object(copy(contract));
            array(edited.get("deliveryMembers")).add("conformanceFrame");
            Map<String, Object> field = new LinkedHashMap<>();
            field.put("type", "string");
            object(object(edited.get("requestSchema")).get("properties")).put("conformanceField", field);
            array(edited.get("inputTypes")).add("conformance-type");
            Map<String, Object> request = new LinkedHashMap<>();
            request.put("object", "capability");
            request.put("verb", "find");
            request.put("query", "hello");
            request.put("conformanceField", "declared");
            Map<String, Object> envelope = new LinkedHashMap<>();
            envelope.put("deliveryType", edited.get("deliveryType"));
            envelope.put("operation", "find");
            envelope.put("conformanceFrame", "declared");
            envelope.put("request", request);

            Map<String, Object> admitted = CommandCarrier.validateDatabaseCommand(
                object(copy(envelope)), operations(authorities), edited);
            assertEquals("find", admitted.get("verb"), "the edited contract admits the edited envelope");
            check(CliInvocationContract.inputTypeOffered("conformance-type", edited), "the added input type is offered");
            assertEquals("DELIVERY_PROTOCOL_REJECTED", refusal(object(copy(envelope)), operations(authorities), contract),
                "the admitted contract still refuses the undeclared member");
        });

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
