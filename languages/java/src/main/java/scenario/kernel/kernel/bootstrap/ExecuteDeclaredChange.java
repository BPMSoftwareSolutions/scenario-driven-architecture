package scenario.kernel.kernel.bootstrap;

import static scenario.kernel.kernel.bootstrap.DeclaredChange.isObject;
import static scenario.kernel.kernel.bootstrap.DeclaredChange.object;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import scenario.kernel.kernel.bootstrap.DeclaredChange.DeclaredChangeException;
import scenario.kernel.kernel.bootstrap.DeclaredChange.PreparedChange;

/**
 * Declared-change pinned resolution for the Java resolver home.
 *
 * <p>The Java twin of python {@code kernel/bootstrap/execute_declared_change.py}
 * and node {@code execute-declared-change.mjs}: the prepared authority digest,
 * parameters digest and model identity are rechecked on the live transaction,
 * and the kind's admission read must answer exactly one {@code ADMITTED}
 * record. The read is the declared-read port, passed in; the transaction, its
 * connection and its commit belong to the host's runner (ADR-0016, KV-001), so
 * python's {@code with_declared_change_scope} has no Java counterpart.
 */
public final class ExecuteDeclaredChange {
    private ExecuteDeclaredChange() {}

    /** The declared-read port: {@code read(readId, input, options)} answering a declared-read result. */
    @FunctionalInterface
    public interface DeclaredRead {
        Object read(String readId, Object input, Map<String, Object> options) throws Exception;
    }

    /** The admitted plan and the model identity it was resolved against. */
    public record Resolution(PreparedChange plan, String modelId) {}

    private static final List<String> REQUEST_KEYS =
        List.of("requestType", "change", "authorityDigest", "parametersDigest", "modelId");

    private static void validateRequest(Object request) {
        if (!isObject(request) || !"declared-change-request.v2".equals(object(request).get("requestType"))) {
            throw new DeclaredChangeException("DECLARED_CHANGE_REQUEST_INVALID");
        }
        for (String key : object(request).keySet()) {
            if (!REQUEST_KEYS.contains(key)) throw new DeclaredChangeException("DECLARED_CHANGE_REQUEST_INVALID");
        }
    }

    /** Runs the kind's admission read and requires its single ADMITTED record. */
    public static PreparedChange admitChange(PreparedChange plan, DeclaredRead read) throws Exception {
        Map<String, Object> options = new LinkedHashMap<>();
        options.put("retainObjects", false);
        Object admission = read.read((String) plan.admission().get("readId"), plan.change().get("payload"), options);
        Object recordsets = isObject(admission) ? object(admission).get("recordsets") : null;
        List<?> sets = recordsets instanceof List<?> list ? list : null;
        Map<String, Object> first = sets != null && sets.size() == 1 && sets.get(0) instanceof List<?> rows
            && !rows.isEmpty() && isObject(rows.get(0)) ? object(rows.get(0)) : null;
        boolean truncated = isObject(admission) && Boolean.TRUE.equals(object(admission).get("truncated"));
        if (truncated
            || first == null
            || !"ADMITTED".equals(first.get("disposition"))
            || !plan.validateAdmission().test(recordsets)) {
            Object reason = sets != null && !sets.isEmpty() && sets.get(0) instanceof List<?> rows && !rows.isEmpty()
                && isObject(rows.get(0)) ? object(rows.get(0)).get("reason") : "ADMITTED_RESULT_REQUIRED";
            throw new DeclaredChangeException("DECLARED_CHANGE_ADMISSION_HELD", plan.kind().get("changeKind") + ":" + reason);
        }
        return plan.withAdmissionResult(object(DeclaredChange.copy(first)));
    }

    /**
     * Admits one request against the pinned authority on the live transaction.
     * The caller owns the transaction and the pin; this only resolves and admits.
     */
    public static Resolution resolveChangeInTransaction(
        Object request, Map<String, Object> authority, DeclaredRead read, String modelId, boolean prepare) throws Exception {
        validateRequest(request);
        Map<String, Object> declared = object(request);
        PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority, declared.get("change"));
        if (!prepare && (!Objects.equals(declared.get("authorityDigest"), plan.authorityDigest())
            || !Objects.equals(declared.get("modelId"), modelId))) {
            throw new DeclaredChangeException("DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE");
        }
        if (!prepare && !Objects.equals(declared.get("parametersDigest"), plan.parametersDigest())) {
            throw new DeclaredChangeException("DECLARED_CHANGE_PARAMETERS_CHANGED_REPREPARE");
        }
        return new Resolution(admitChange(plan, read), modelId);
    }
}
