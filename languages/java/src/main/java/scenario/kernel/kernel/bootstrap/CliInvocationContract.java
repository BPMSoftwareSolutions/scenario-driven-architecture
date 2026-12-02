package scenario.kernel.kernel.bootstrap;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import scenario.kernel.adapters.SemanticTransformationEngine;
import scenario.kernel.platform.SemanticContractCatalogAdmission;

/**
 * The CLI invocation contract is declared authority.
 *
 * <p>The contract carries the delivery's type and members, the request, delivery
 * observation and operation shapes as admitted JSON Schemas, the operation
 * resolution as a declared expression, and the vocabularies the carrier applies;
 * this class holds no vocabulary of its own. A new value or shape is a contract
 * edit, never a language change. The schema engine and the transformation
 * engine are the native mechanics.
 *
 * <p>The contract's retained row is read through the declared-read port
 * (ADR-0020): the same declared {@code provider-authority} read the operation
 * vocabulary uses, served by the provider the host binds.
 */
public final class CliInvocationContract {
    /** The kernel's own contract authority, the ground its declared read names. */
    public static final String AUTHORITY_ID = "sda-kernel-cli-invocation-contract.v1";
    public static final String READ_ID = "provider-authority";

    private static final List<String> REQUIRED_MEMBERS = List.of(
        "deliveryType", "deliveryMembers", "requestSchemaId", "requestSchema",
        "operationSchemaId", "operationSchema", "resolution",
        "operationsAuthorityId", "requestFields", "inputTypes", "observationAltitudes",
        "defaultObservationAltitudes", "traceObservationAltitudes", "formatStyles", "identityPatterns");
    private static final List<String> REQUIRED_ARRAYS = List.of(
        "deliveryMembers", "requestFields", "inputTypes", "observationAltitudes",
        "defaultObservationAltitudes", "traceObservationAltitudes", "formatStyles");

    private CliInvocationContract() {}

    /** The admitted contract document: every member the carrier applies is declared. */
    public static Map<String, Object> contractDocument(Object authority) {
        if (!(authority instanceof Map<?, ?> document)) {
            throw new IllegalStateException("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + AUTHORITY_ID);
        }
        for (String member : REQUIRED_MEMBERS) {
            if (document.get(member) == null) throw malformed(member);
        }
        for (String member : REQUIRED_ARRAYS) {
            if (!(document.get(member) instanceof List<?> list) || list.isEmpty()) throw malformed(member);
        }
        for (String member : List.of("requestSchema", "operationSchema", "identityPatterns")) {
            if (!(document.get(member) instanceof Map<?, ?> map) || map.isEmpty()) throw malformed(member);
        }
        if (!(document.get("transport") instanceof Map<?, ?> transport)
            || !(transport.get("envelopeIdSchema") instanceof Map<?, ?>)
            || !(transport.get("deliveryType") instanceof String)
            || !(transport.get("observationMember") instanceof String)
            || !(transport.get("envelopeIdMember") instanceof String)) {
            throw malformed("transport");
        }
        if (!(document.get("resolution") instanceof Map<?, ?> resolution)
            || !(resolution.get("resolveOperation") instanceof Map<?, ?>)
            || !(resolution.get("admitRequest") instanceof Map<?, ?>)) {
            throw malformed("resolution");
        }
        if (!(document.get("observationTelemetry") instanceof Map<?, ?> telemetry)
            || !(telemetry.get("operation") instanceof String)
            || !(telemetry.get("request") instanceof Map<?, ?>)) {
            throw malformed("observationTelemetry");
        }
        Map<String, Object> contract = new LinkedHashMap<>();
        for (Map.Entry<?, ?> entry : document.entrySet()) contract.put(String.valueOf(entry.getKey()), entry.getValue());
        return contract;
    }

    /**
     * The declared contract, read once per generation and pin through the
     * envelope's declarations: the retained row the same declared
     * {@code provider-authority} read serves for the operation vocabulary, sent
     * to the provider the host binds to the declared-read port (ADR-0020).
     */
    public static Map<String, Object> readCliInvocationContract(DeclaredReadPort.DeclaredReads reads) throws Exception {
        Map<String, Object> entry = new LinkedHashMap<>();
        entry.put("read", "cli-invocation-contract");
        entry.put("authorityId", AUTHORITY_ID);
        return AuthorityRead.declared(reads, entry, () -> readDeclaredContract(reads),
            contract -> contractDocument(copy(contract)));
    }

    private static Map<String, Object> readDeclaredContract(DeclaredReadPort.DeclaredReads reads) throws Exception {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("retainObjects", false);
        options.put("rowLimit", 10L);
        Map<String, Object> result = reads.read(READ_ID, Map.of("authorityId", AUTHORITY_ID), options);
        Object record = result.get("recordsets") instanceof List<?> recordsets && !recordsets.isEmpty()
            && recordsets.get(0) instanceof List<?> rows && !rows.isEmpty() ? rows.get(0) : null;
        if (!(record instanceof Map<?, ?> row)) {
            throw new IllegalStateException("CLI_INVOCATION_CONTRACT_NOT_DECLARED:" + AUTHORITY_ID);
        }
        Object document;
        try {
            document = AuthorityRead.contentDocument(row.get("content_bytes"));
        } catch (RuntimeException unreadable) {
            throw new IllegalStateException("CLI_INVOCATION_CONTRACT_MALFORMED:" + AUTHORITY_ID);
        }
        return contractDocument(document);
    }

    /** The delivery's type and members are the contract's. */
    public static boolean isDeclaredDelivery(Object envelope, Map<String, Object> contract) {
        if (!(envelope instanceof Map<?, ?> delivery)) return false;
        if (!jsonEquals(delivery.get("deliveryType"), contract.get("deliveryType"))) return false;
        List<?> members = (List<?>) contract.get("deliveryMembers");
        for (Object key : delivery.keySet()) {
            if (!members.contains(key)) return false;
        }
        return true;
    }

    /** Whether the request is inside the contract's admitted request schema. */
    public static boolean admitsRequest(Object request, Map<String, Object> contract) {
        return SemanticContractCatalogAdmission.admitsSchema(contract.get("requestSchema"), request);
    }

    /** Whether the delivery's observation member is inside the contract's delivery observation schema. */
    public static boolean admitsDeliveryObservation(Object member, Map<String, Object> contract) {
        Object schema = contract.get("deliveryObservationSchema");
        if (!(schema instanceof Map<?, ?>)) throw malformed("deliveryObservationSchema");
        return SemanticContractCatalogAdmission.admitsSchema(schema, member);
    }

    /** The operation vocabulary is shape-checked against the contract's operation schema before any row is consulted. */
    public static void admitCommandOperations(Object commandOperations, Map<String, Object> contract) {
        if (!SemanticContractCatalogAdmission.admitsSchema(contract.get("operationSchema"), commandOperations)) {
            throw new IllegalStateException("COMMAND_OPERATIONS_AUTHORITY_MALFORMED");
        }
    }

    /**
     * The declared operation resolution: the contract's expression selects the
     * operation entry for the requested (object, verb) from the declared
     * vocabulary. The selection is data; the transformation engine is the only
     * interpreter. Returns the entry's key and row, or null.
     */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> resolveOperation(
        Object commandOperations, Object request, Map<String, Object> contract
    ) {
        Object resolution = contract.get("resolution");
        Object expression = resolution instanceof Map<?, ?> map ? map.get("resolveOperation") : null;
        if (!(expression instanceof Map<?, ?> declared)) {
            throw new IllegalStateException("CLI_INVOCATION_CONTRACT_NOT_DECLARED:resolution");
        }
        Object operations = commandOperations instanceof Map<?, ?> vocabulary ? vocabulary.get("operations") : null;
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("operations", operations instanceof Map<?, ?> ? copy(operations) : new LinkedHashMap<>());
        scope.put("request", request instanceof Map<?, ?> ? copy(request) : null);
        Object found = new SemanticTransformationEngine().transformInScope((Map<String, Object>) declared, scope, null);
        return found instanceof Map<?, ?> entry ? (Map<String, Object>) entry : null;
    }

    /**
     * The declared request admission: the contract's expression yields the
     * refusal code of the first rule the request breaks, or null. The rules are
     * data; the transformation engine is the only interpreter.
     */
    @SuppressWarnings("unchecked")
    public static String requestRefusal(
        Map<String, Object> envelope,
        Map<String, Object> request,
        Map<String, Object> spec,
        Map<String, Object> commandOperations,
        Map<String, Object> contract
    ) {
        Object operation = envelope.get("operation");
        Map<String, Object> scope = new LinkedHashMap<>();
        scope.put("request", copy(request));
        scope.put("spec", copy(spec));
        scope.put("vocabulary", copy(commandOperations));
        scope.put("contract", copy(contract));
        scope.put("operation", operation instanceof String ? operation : null);
        Map<String, Object> expression = (Map<String, Object>) ((Map<String, Object>) contract.get("resolution")).get("admitRequest");
        Object refusal = new SemanticTransformationEngine().transformInScope(expression, scope, null);
        return refusal instanceof String code ? code : null;
    }

    /** The delivery the carrier sends to resolve the declared observation telemetry. */
    @SuppressWarnings("unchecked")
    public static Map<String, Object> telemetryEnvelope(Map<String, Object> contract) {
        Map<String, Object> telemetry = (Map<String, Object>) contract.get("observationTelemetry");
        Map<String, Object> envelope = new LinkedHashMap<>();
        envelope.put("deliveryType", contract.get("deliveryType"));
        envelope.put("operation", telemetry.get("operation"));
        envelope.put("request", copy(telemetry.get("request")));
        return envelope;
    }

    /** The declared input types the entry admits. */
    public static boolean inputTypeOffered(Object value, Map<String, Object> contract) {
        return value instanceof String && ((List<?>) contract.get("inputTypes")).contains(value);
    }

    /** Declared altitudes only. */
    public static boolean observationAltitudesOffered(Object altitudes, Map<String, Object> contract) {
        if (!(altitudes instanceof List<?> list)) return false;
        List<?> declared = (List<?>) contract.get("observationAltitudes");
        for (Object altitude : list) {
            if (!(altitude instanceof String) || !declared.contains(altitude)) return false;
        }
        return true;
    }

    /**
     * The declared identity expression for an addressed object. An object the
     * contract does not name is admitted by the declared capability expression.
     */
    public static Pattern declaredIdentity(Map<String, Object> contract, Object objectName) {
        Map<?, ?> patterns = (Map<?, ?>) contract.get("identityPatterns");
        Object pattern = objectName instanceof String name ? patterns.get(name) : null;
        if (pattern == null || "".equals(pattern)) pattern = patterns.get("capability");
        return Pattern.compile(String.valueOf(pattern));
    }

    /**
     * Whether the declared identity expression for an addressed object admits a
     * value, matched from the start of the value: the entry's subject admission,
     * as a JSON answer. Only a string is an identity.
     */
    public static boolean declaredIdentityAdmitted(Map<String, Object> contract, Object objectName, Object value) {
        return value instanceof String text && declaredIdentity(contract, objectName).matcher(text).lookingAt();
    }

    /** The contract's document rendering styles. */
    public static boolean isFormatStyle(Object name, Map<String, Object> contract) {
        return name instanceof String && ((List<?>) contract.get("formatStyles")).contains(name);
    }

    private static IllegalStateException malformed(String member) {
        return new IllegalStateException("CLI_INVOCATION_CONTRACT_MALFORMED:" + member);
    }

    static Object copy(Object value) {
        if (value instanceof Map<?, ?> map) {
            Map<String, Object> result = new LinkedHashMap<>();
            for (Map.Entry<?, ?> entry : map.entrySet()) result.put(String.valueOf(entry.getKey()), copy(entry.getValue()));
            return result;
        }
        if (value instanceof List<?> list) {
            List<Object> result = new ArrayList<>(list.size());
            for (Object item : list) result.add(copy(item));
            return result;
        }
        return value;
    }

    private static boolean jsonEquals(Object left, Object right) {
        return left == null ? right == null : left.equals(right);
    }
}
