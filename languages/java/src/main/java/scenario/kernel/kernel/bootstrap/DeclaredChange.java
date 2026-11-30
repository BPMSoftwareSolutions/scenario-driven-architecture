package scenario.kernel.kernel.bootstrap;

import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.time.LocalDateTime;
import java.time.OffsetDateTime;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.HexFormat;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.function.Predicate;
import java.util.regex.Pattern;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.platform.SemanticContractCatalogAdmission;

/**
 * Declared-change admission and execution for the Java resolver home.
 *
 * <p>The Java twin of python {@code kernel/bootstrap/declared_change.py}, csharp
 * {@code bootstrap/DeclaredChange.cs} and node {@code declared-change.mjs}.
 * Admission is complete before any guard is suspended: the envelope selects one
 * admitted kind, the kind's payload and admission contracts validate the
 * document, the installer and guard scopes are checked against the kind's
 * separate admission, a declared grant set is admitted only against the
 * admission's declared grantee, and the effect operation must be an admitted
 * serializable-procedure change with enumerated restore-required guards.
 * Execution restores every observed guard before returning; no commit is
 * reachable from this class.
 *
 * <p>The transaction is the host's native port (ADR-0016, ADR-0019; KV-001):
 * this kernel defines {@link DeclaredChangeTransaction} and never implements
 * it, never builds a statement and names no source kind or dialect. Whether a
 * declared source kind is one the host realizes is the transaction's answer
 * ({@link DeclaredChangeTransaction#realizesSourceKind}), asked before the
 * scope is asserted, so the refusal {@code DECLARED_CHANGE_SOURCE_NOT_SUPPORTED}
 * still precedes every guard.
 */
public final class DeclaredChange {
    private DeclaredChange() {}

    /** A refusal carrying the neutral code every target surfaces. */
    public static final class DeclaredChangeException extends RuntimeException {
        private static final long serialVersionUID = 1L;
        private final String code;
        private final transient Object detail;

        public DeclaredChangeException(String code) {
            this(code, null);
        }

        public DeclaredChangeException(String code, Object detail) {
            super(detail == null ? code : code + ":" + detail);
            this.code = code;
            this.detail = detail;
        }

        private DeclaredChangeException(String code, String message, Throwable cause) {
            super(message, cause);
            this.code = code;
            this.detail = null;
        }

        public String code() {
            return code;
        }

        public Object detail() {
            return detail;
        }
    }

    /** The procedure's return value and the recordsets it produced. */
    public record ProcedureResult(long returnValue, List<List<Map<String, Object>>> recordsets) {}

    /** The native transaction port the execution law is written against; the host implements it. */
    public interface DeclaredChangeTransaction {
        /** Whether this transaction realizes operations declared with this source kind. */
        boolean realizesSourceKind(String sourceKind) throws Exception;

        void assertScope() throws Exception;

        Map<String, Object> observeGuard(Map<String, Object> guard) throws Exception;

        void setGuardDisabled(Map<String, Object> guard, boolean disabled) throws Exception;

        /** The server instant that bounds which objects this change may grant. */
        Object observeInstant() throws Exception;

        /** Every catalog row for one declared target; the law requires exactly one. */
        List<Map<String, Object>> observeGrantTarget(Map<String, Object> target) throws Exception;

        /** The one fixed grant shape, realized by the host from validated declarations. */
        void grantExecute(Map<String, Object> target, String grantee) throws Exception;

        ProcedureResult executeProcedure(String name, Map<String, Object> parameters) throws Exception;
    }

    /**
     * One admitted change. The admitted row is the change's authorization and
     * before-state evidence; the governed runner carries it into the receipt.
     * The grantee and grant targets are empty when the change grants nothing.
     */
    public record PreparedChange(
        Map<String, Object> entry,
        Map<String, Object> change,
        Map<String, Object> kind,
        Map<String, Object> admission,
        Map<String, Object> parameters,
        List<Map<String, Object>> guards,
        Predicate<Object> validateResult,
        Predicate<Object> validateAdmission,
        String authorityDigest,
        String parametersDigest,
        Map<String, Object> admissionResult,
        String grantee,
        List<Map<String, Object>> grantTargets
    ) {
        public PreparedChange withAdmissionResult(Map<String, Object> admitted) {
            return new PreparedChange(entry, change, kind, admission, parameters, guards, validateResult,
                validateAdmission, authorityDigest, parametersDigest, admitted, grantee, grantTargets);
        }
    }

    // The declared grant vocabulary: one principal name and one schema-qualified
    // object name, both admitted as identifiers by the declaration itself.
    private static final Pattern DECLARED_NAME = Pattern.compile("^[A-Za-z_][A-Za-z0-9_]*$");
    private static final Pattern GRANT_TARGET = Pattern.compile("^[A-Za-z_][A-Za-z0-9_]*\\.[A-Za-z_][A-Za-z0-9_]*$");
    private static final Pattern PARAMETER_NAME = Pattern.compile("[A-Za-z_][A-Za-z0-9_]{0,127}");

    // ------------------------------------------------------------------ helpers

    static RuntimeException fail(String code) {
        throw new DeclaredChangeException(code);
    }

    static RuntimeException fail(String code, Object detail) {
        throw new DeclaredChangeException(code, detail);
    }

    static boolean isObject(Object value) {
        return value instanceof Map<?, ?>;
    }

    static boolean isText(Object value) {
        return value instanceof String text && !text.isEmpty();
    }

    private static boolean isIdentifier(Object value) {
        return isText(value) && ((String) value).length() <= 128 && ((String) value).indexOf('\0') < 0;
    }

    @SuppressWarnings("unchecked")
    static Map<String, Object> object(Object value) {
        return (Map<String, Object>) value;
    }

    static Map<String, Object> member(Map<String, Object> value, String key) {
        return value != null && value.get(key) instanceof Map<?, ?> map ? object(map) : null;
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

    /** Python truthiness of a native row member: absent, false, zero and empty are false. */
    private static boolean truthy(Object value) {
        if (value == null) return false;
        if (value instanceof Boolean flag) return flag;
        if (value instanceof Number number) return new BigDecimal(number.toString()).signum() != 0;
        if (value instanceof CharSequence text) return text.length() > 0;
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> list) return !list.isEmpty();
        return true;
    }

    private static boolean sameValue(Object left, Object right) {
        if (left instanceof Number a && right instanceof Number b) {
            return new BigDecimal(a.toString()).compareTo(new BigDecimal(b.toString())) == 0;
        }
        return left == null ? right == null : left.equals(right);
    }

    /** {@code sha256:} over the canonical recursive-key-order JSON of the value. */
    public static String changeAuthorityDigest(Object authority) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256")
                .digest(JsonDocuments.canonicalize(authority).getBytes(StandardCharsets.UTF_8));
            return "sha256:" + HexFormat.of().formatHex(digest);
        } catch (java.security.NoSuchAlgorithmException error) {
            throw new IllegalStateException(error);
        }
    }

    private static Predicate<Object> contractValidator(Map<String, Object> authority, Object contractId) {
        Map<String, Object> contracts = member(authority, "changeContracts");
        if (contracts == null || !isText(contractId) || !contracts.containsKey(contractId)
            || !isObject(contracts.get(contractId))) {
            throw fail("DECLARED_CHANGE_CONTRACT_NOT_DECLARED", contractId);
        }
        Object schema = contracts.get(contractId);
        // The generic platform adapter is the bounded JSON-Schema subset the boot
        // authority uses; an unsupported construct fails closed.
        return value -> SemanticContractCatalogAdmission.admitsSchema(schema, value);
    }

    private static Map<String, Object> one(Object entries, String key, Object value, String code) {
        if (!isText(value)) throw fail(code, value);
        List<Map<String, Object>> matches = new ArrayList<>();
        if (entries instanceof List<?> list) {
            for (Object entry : list) {
                if (isObject(entry) && value.equals(object(entry).get(key))) matches.add(object(entry));
            }
        }
        if (matches.size() != 1) throw fail(code, value);
        return matches.get(0);
    }

    // ------------------------------------------------------------------ admission

    private record ResolvedKind(
        Map<String, Object> kind,
        Map<String, Object> admission,
        Map<String, Object> privileges,
        Predicate<Object> validateAdmission,
        String grantee,
        List<Map<String, Object>> grantTargets
    ) {}

    /**
     * The envelope's kind, admission, installer grant, guards and declared grants.
     * The envelope is the only caller-controlled install selection; a request can
     * never supply a statement, privileges, a changeId or parameters.
     */
    private static ResolvedKind resolveKind(Map<String, Object> authority, Object envelope) {
        if (!isObject(envelope)) throw fail("DECLARED_CHANGE_ENVELOPE_INVALID");
        Map<String, Object> change = object(envelope);
        if (!"declared-change.v1".equals(change.get("contractId"))
            || !isText(change.get("changeKind"))
            || !isObject(change.get("payload"))) {
            throw fail("DECLARED_CHANGE_ENVELOPE_INVALID");
        }
        for (String key : change.keySet()) {
            if (!List.of("contractId", "changeKind", "payload", "grantExecuteOn").contains(key)) {
                throw fail("DECLARED_CHANGE_ENVELOPE_INVALID");
            }
        }
        Map<String, Object> payload = object(change.get("payload"));
        Map<String, Object> kind = one(authority.get("changeKinds"), "changeKind", change.get("changeKind"),
            "DECLARED_CHANGE_KIND_NOT_ADMITTED");
        Object kindName = kind.get("changeKind");
        Map<String, Object> admission = one(authority.get("changeAdmissions"), "admissionId", kind.get("admissionId"),
            "DECLARED_CHANGE_ADMISSION_REQUIRED");
        if (!"ADMITTED".equals(admission.get("lifecycle"))
            || !sameValue(admission.get("changeKind"), kindName)
            || !sameValue(admission.get("payloadContract"), kind.get("payloadContract"))
            || !sameValue(payload.get("contractId"), kind.get("payloadContract"))) {
            throw fail("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", kindName);
        }
        if (!contractValidator(authority, kind.get("payloadContract")).test(payload)
            || !contractValidator(authority, admission.get("payloadAdmissionContract")).test(payload)) {
            throw fail("DECLARED_CHANGE_INPUT_REJECTED", kindName);
        }
        Map<String, Object> install = member(kind, "install");
        if (install == null
            || !isText(install.get("changeId"))
            || !isText(install.get("parameterName"))
            || !sameValue(admission.get("changeId"), install.get("changeId"))
            || !sameValue(admission.get("parameterName"), install.get("parameterName"))) {
            throw fail("DECLARED_CHANGE_INSTALL_NOT_GRANTED", kindName);
        }
        if (!privilegesAdmitted(admission.get("privileges"))) throw fail("DECLARED_CHANGE_PRIVILEGES_REQUIRED", kindName);
        Map<String, Object> privileges = object(admission.get("privileges"));
        String grantee = privileges.containsKey("grantExecuteTo") ? (String) privileges.get("grantExecuteTo") : null;
        List<Map<String, Object>> grantTargets = new ArrayList<>();
        if (change.containsKey("grantExecuteOn")) {
            if (!(change.get("grantExecuteOn") instanceof List<?> declared) || declared.isEmpty()) {
                throw fail("DECLARED_CHANGE_GRANT_TARGET_INVALID", kindName);
            }
            for (Object target : declared) {
                if (!(target instanceof String text) || !GRANT_TARGET.matcher(text).matches()) {
                    throw fail("DECLARED_CHANGE_GRANT_TARGET_INVALID", kindName);
                }
                int dot = text.indexOf('.');
                Map<String, Object> resolved = new LinkedHashMap<>();
                resolved.put("schema", text.substring(0, dot));
                resolved.put("name", text.substring(dot + 1));
                grantTargets.add(resolved);
            }
            if (grantee == null) throw fail("DECLARED_CHANGE_GRANT_NOT_GRANTED", kindName);
        }
        if (!isText(admission.get("readId"))) throw fail("DECLARED_CHANGE_ADMISSION_READ_REQUIRED", kindName);
        Map<String, Object> read = one(authority.get("reads"), "readId", admission.get("readId"),
            "DECLARED_CHANGE_ADMISSION_READ_REQUIRED");
        if (!"observation".equals(read.get("classification"))) throw fail("DECLARED_CHANGE_ADMISSION_READ_REQUIRED", kindName);
        Predicate<Object> validateAdmission = contractValidator(authority, admission.get("resultContract"));
        ChangeVerification.resolveChangeVerification(kind.get("verification"), payload);
        return new ResolvedKind(kind, admission, privileges, validateAdmission, grantee, grantTargets);
    }

    private static boolean privilegesAdmitted(Object value) {
        if (!(value instanceof Map<?, ?> raw)) return false;
        Map<String, Object> privileges = object(raw);
        for (String key : privileges.keySet()) {
            if (!List.of("executeProcedure", "suspendGuardSets", "grantExecuteTo").contains(key)) return false;
        }
        if (!(privileges.get("executeProcedure") instanceof Map<?, ?> execute)) return false;
        for (Object key : execute.keySet()) {
            if (!"sourceKind".equals(key) && !"name".equals(key)) return false;
        }
        if (!(privileges.get("suspendGuardSets") instanceof List<?> sets)) return false;
        for (Object set : sets) if (!isText(set)) return false;
        return !privileges.containsKey("grantExecuteTo")
            || privileges.get("grantExecuteTo") instanceof String grantee && DECLARED_NAME.matcher(grantee).matches();
    }

    /**
     * Admission of one declared-change envelope against one selected authority.
     * Admission is complete before execution; see the class comment.
     */
    public static PreparedChange prepareDeclaredChange(Map<String, Object> authority, Object envelope) {
        ResolvedKind resolved = resolveKind(authority, envelope);
        Map<String, Object> change = object(envelope);
        Map<String, Object> kind = resolved.kind();
        Map<String, Object> privileges = resolved.privileges();
        Map<String, Object> executeProcedure = object(privileges.get("executeProcedure"));
        Object kindName = kind.get("changeKind");
        Map<String, Object> install = object(kind.get("install"));
        Object changeId = install.get("changeId");
        Map<String, Object> parameters = new LinkedHashMap<>();
        parameters.put((String) install.get("parameterName"), change.get("payload"));
        if (!(authority.get("changeOperations") instanceof List<?> operations)) {
            throw fail("DECLARED_CHANGE_NOT_DECLARED", changeId);
        }
        List<Map<String, Object>> matches = new ArrayList<>();
        for (Object entry : operations) {
            if (isObject(entry) && sameValue(object(entry).get("changeId"), changeId)) matches.add(object(entry));
        }
        if (matches.size() != 1) {
            throw fail(matches.isEmpty() ? "DECLARED_CHANGE_NOT_DECLARED" : "DECLARED_CHANGE_ID_DUPLICATED", changeId);
        }
        Map<String, Object> entry = object(copy(matches.get(0)));
        Map<String, Object> declaredOperation = member(entry, "operation");
        if (!sameValue(entry.get("sourceKind"), executeProcedure.get("sourceKind"))
            || !"procedure".equals(declaredOperation == null ? null : declaredOperation.get("kind"))
            || !sameValue(declaredOperation.get("name"), executeProcedure.get("name"))) {
            throw fail("DECLARED_CHANGE_INSTALL_NOT_GRANTED", kindName);
        }
        if (!"effect".equals(entry.get("classification"))) throw fail("DECLARED_CHANGE_EFFECT_REQUIRED", changeId);
        // The source kind is declared data the host transaction realizes; the
        // kernel names no dialect and only requires it to be declared.
        if (!isText(entry.get("sourceKind"))) throw fail("DECLARED_CHANGE_SOURCE_NOT_SUPPORTED", entry.get("sourceKind"));
        Map<String, Object> scope = member(entry, "scope");
        if (scope == null || !"required".equals(scope.get("transaction")) || !"serializable".equals(scope.get("isolation"))) {
            throw fail("DECLARED_CHANGE_SCOPE_REQUIRED", changeId);
        }
        if (!isText(declaredOperation.get("name"))) throw fail("DECLARED_CHANGE_PROCEDURE_REQUIRED", changeId);
        String[] nameParts = ((String) declaredOperation.get("name")).split("\\.", -1);
        if (nameParts.length != 2 || !isIdentifier(nameParts[0]) || !isIdentifier(nameParts[1])) {
            throw fail("DECLARED_CHANGE_PROCEDURE_REQUIRED", changeId);
        }
        if (!(entry.get("parameters") instanceof List<?> entryParameters) || entryParameters.isEmpty()) {
            throw fail("DECLARED_CHANGE_PARAMETERS_REQUIRED", changeId);
        }
        if (entryParameters.size() != 1
            || !isObject(entryParameters.get(0))
            || !sameValue(object(entryParameters.get(0)).get("name"), install.get("parameterName"))
            || !sameValue(object(entryParameters.get(0)).get("contract"), kind.get("payloadContract"))) {
            throw fail("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", kindName);
        }
        Set<String> names = new HashSet<>();
        for (Object raw : entryParameters) {
            Map<String, Object> parameter = object(raw);
            Object name = parameter.get("name");
            if (!(name instanceof String text)
                || !PARAMETER_NAME.matcher(text).matches()
                || names.contains(text)
                || !"parameter".equals(parameter.get("binding"))
                || !"json".equals(parameter.get("encoding"))) {
                throw fail("DECLARED_CHANGE_PARAMETER_INVALID", changeId);
            }
            names.add(text);
            if (!parameters.containsKey(text) || !contractValidator(authority, parameter.get("contract")).test(parameters.get(text))) {
                throw fail("DECLARED_CHANGE_INPUT_REJECTED", text);
            }
        }
        for (String name : parameters.keySet()) {
            if (!names.contains(name)) throw fail("DECLARED_CHANGE_PARAMETER_UNDECLARED", changeId);
        }
        if (!(entry.get("preconditions") instanceof List<?> preconditions)) {
            throw fail("DECLARED_CHANGE_PRECONDITIONS_REQUIRED", changeId);
        }
        List<Map<String, Object>> guards = new ArrayList<>();
        Set<String> guardNames = new HashSet<>();
        Object suspensions = authority.get("guardSuspensions");
        List<?> grantedSets = (List<?>) privileges.get("suspendGuardSets");
        for (Object raw : preconditions) {
            if (!isObject(raw)
                || !isText(object(raw).get("declaredGuardSuspension"))
                || !Boolean.TRUE.equals(object(raw).get("restoreRequired"))) {
                throw fail("DECLARED_CHANGE_GUARD_RESTORE_REQUIRED", changeId);
            }
            String declared = (String) object(raw).get("declaredGuardSuspension");
            if (!grantedSets.contains(declared)) throw fail("DECLARED_CHANGE_GUARD_NOT_GRANTED", declared);
            List<Map<String, Object>> sets = new ArrayList<>();
            if (suspensions instanceof List<?> list) {
                for (Object set : list) {
                    if (isObject(set) && declared.equals(object(set).get("guardSetId"))) sets.add(object(set));
                }
            }
            if (sets.size() != 1 || !(sets.get(0).get("guards") instanceof List<?> setGuards)) {
                throw fail("DECLARED_CHANGE_GUARD_SET_NOT_DECLARED", declared);
            }
            for (Object guard : setGuards) {
                if (!isObject(guard)
                    || !isIdentifier(object(guard).get("schema"))
                    || !isIdentifier(object(guard).get("table"))
                    || !isIdentifier(object(guard).get("trigger"))) {
                    throw fail("DECLARED_CHANGE_GUARD_INVALID", declared);
                }
                Map<String, Object> admitted = object(guard);
                String key = "[" + JsonDocuments.canonicalize(admitted.get("schema")) + ", "
                    + JsonDocuments.canonicalize(admitted.get("table")) + ", "
                    + JsonDocuments.canonicalize(admitted.get("trigger")) + "]";
                if (!guardNames.add(key)) throw fail("DECLARED_CHANGE_GUARD_DUPLICATED", key);
                guards.add(object(copy(admitted)));
            }
        }
        Predicate<Object> validateResult = contractValidator(authority, entry.get("resultContract"));
        return new PreparedChange(
            entry,
            object(copy(change)),
            object(copy(kind)),
            object(copy(resolved.admission())),
            object(copy(parameters)),
            guards,
            validateResult,
            resolved.validateAdmission(),
            changeAuthorityDigest(authority),
            changeAuthorityDigest(change),
            null,
            resolved.grantee(),
            List.copyOf(resolved.grantTargets()));
    }

    // ------------------------------------------------------------------ execution

    private record ObservedGuard(Map<String, Object> guard, Map<String, Object> state) {}

    private static String grantTargetName(Map<String, Object> target) {
        return target.get("schema") + "." + target.get("name");
    }

    /**
     * Execute one admitted change, restoring every observed guard. When the plan
     * declares grant targets, the server instant is captured before the
     * installer runs, each declared target's catalog fact is proved after the
     * installer returns, and the EXECUTE grant is provisioned inside the
     * change's own transaction. If restoration also fails, neither failure is
     * ever converted into commit permission: the owner must roll back.
     */
    public static Map<String, Object> executePreparedChange(PreparedChange plan, DeclaredChangeTransaction transaction)
        throws Exception {
        Object sourceKind = plan.entry().get("sourceKind");
        if (!transaction.realizesSourceKind((String) sourceKind)) throw fail("DECLARED_CHANGE_SOURCE_NOT_SUPPORTED", sourceKind);
        transaction.assertScope();
        Object observedAt = plan.grantTargets().isEmpty() ? null : transaction.observeInstant();
        List<ObservedGuard> observed = new ArrayList<>();
        for (Map<String, Object> guard : plan.guards()) observed.add(new ObservedGuard(guard, transaction.observeGuard(guard)));
        Throwable failure = null;
        ProcedureResult result = null;
        List<Map<String, Object>> provisioned = new ArrayList<>();
        try {
            for (ObservedGuard guard : observed) {
                if (!truthy(guard.state().get("is_disabled"))) transaction.setGuardDisabled(guard.guard(), true);
            }
            Map<String, Object> parameters = new LinkedHashMap<>(plan.parameters());
            result = transaction.executeProcedure((String) member(plan.entry(), "operation").get("name"), parameters);
            transaction.assertScope();
            if (result == null || result.returnValue() != 0 || !plan.validateResult().test(result.recordsets())) {
                throw fail("DECLARED_CHANGE_RESULT_REJECTED", plan.entry().get("changeId"));
            }
            for (Map<String, Object> target : plan.grantTargets()) {
                String objectName = grantTargetName(target);
                List<Map<String, Object>> rows = transaction.observeGrantTarget(target);
                int count = rows == null ? 0 : rows.size();
                if (count != 1) {
                    throw fail("DECLARED_CHANGE_GRANT_TARGET_MISSING", objectName + ":" + (count == 0 ? "missing" : "ambiguous"));
                }
                Map<String, Object> state = rows.get(0);
                if (!fresh(observedAt, state.get("modify_date"))) {
                    throw fail("DECLARED_CHANGE_GRANT_TARGET_MISSING", objectName + ":stale");
                }
                transaction.grantExecute(target, plan.grantee());
                Map<String, Object> grant = new LinkedHashMap<>();
                grant.put("object", objectName);
                grant.put("objectId", state.get("object_id"));
                grant.put("type", state.get("type"));
                grant.put("grantee", plan.grantee());
                provisioned.add(grant);
            }
        } catch (Throwable error) {
            failure = error;
        } finally {
            try {
                for (ObservedGuard guard : observed) {
                    Map<String, Object> state = guard.state();
                    Map<String, Object> current = transaction.observeGuard(guard.guard());
                    if (!sameValue(current.get("object_id"), state.get("object_id"))
                        || !sameValue(current.get("parent_id"), state.get("parent_id"))
                        || !sameValue(current.get("definition_digest"), state.get("definition_digest"))) {
                        throw fail("DECLARED_CHANGE_GUARD_CHANGED", guard.guard().get("trigger"));
                    }
                    if (truthy(current.get("is_disabled")) != truthy(state.get("is_disabled"))) {
                        transaction.setGuardDisabled(guard.guard(), truthy(state.get("is_disabled")));
                    }
                    Map<String, Object> restored = transaction.observeGuard(guard.guard());
                    if (truthy(restored.get("is_disabled")) != truthy(state.get("is_disabled"))
                        || !sameValue(restored.get("object_id"), state.get("object_id"))
                        || !sameValue(restored.get("definition_digest"), state.get("definition_digest"))) {
                        throw fail("DECLARED_CHANGE_GUARD_NOT_RESTORED", guard.guard().get("trigger"));
                    }
                }
            } catch (Throwable error) {
                failure = failure == null ? error : new DeclaredChangeException(
                    "DECLARED_CHANGE_AND_GUARD_RESTORE_FAILED", failure.getMessage() + "; " + error.getMessage(), failure);
            }
        }
        if (failure instanceof Exception exception) throw exception;
        if (failure instanceof Error error) throw error;
        if (failure != null) throw new IllegalStateException(failure);
        Map<String, Object> receipt = new LinkedHashMap<>();
        receipt.put("changeId", plan.entry().get("changeId"));
        receipt.put("changeKind", plan.kind().get("changeKind"));
        receipt.put("authorityDigest", plan.authorityDigest());
        receipt.put("guardsRestored", observed.size());
        receipt.put("recordsets", result != null ? result.recordsets() : List.of());
        // The receipt gains `grants` only when at least one grant was provisioned.
        if (!provisioned.isEmpty()) receipt.put("grants", provisioned);
        return receipt;
    }

    /**
     * A target is fresh when its modification is no earlier than 5 ms before the
     * captured instant. An absent or unusable instant admits no target.
     */
    private static boolean fresh(Object observedAt, Object modifyDate) {
        Comparable<?> captured = instant(observedAt);
        Comparable<?> modified = instant(modifyDate);
        if (captured == null || modified == null || captured.getClass() != modified.getClass()) return false;
        if (captured instanceof Instant at && modified instanceof Instant date) {
            return !date.isBefore(at.minusMillis(5));
        }
        LocalDateTime at = (LocalDateTime) captured;
        LocalDateTime date = (LocalDateTime) modified;
        return !date.isBefore(at.minusNanos(5_000_000L));
    }

    private static Comparable<?> instant(Object value) {
        if (value instanceof Instant at) return at;
        if (value instanceof OffsetDateTime at) return at.toInstant();
        if (value instanceof ZonedDateTime at) return at.toInstant();
        if (value instanceof LocalDateTime at) return at;
        return null;
    }
}
