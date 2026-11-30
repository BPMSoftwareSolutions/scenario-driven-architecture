package scenario.kernel.kernel.bootstrap;

import static scenario.kernel.kernel.bootstrap.DeclaredChange.fail;
import static scenario.kernel.kernel.bootstrap.DeclaredChange.isObject;
import static scenario.kernel.kernel.bootstrap.DeclaredChange.object;

import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.regex.Pattern;

/**
 * Bounded declared-change verification recipes for the Java resolver home.
 *
 * <p>The Java twin of python {@code kernel/bootstrap/change_verification.py} and
 * node {@code change-verification.mjs}. A bounded recipe vocabulary, independent
 * of change kinds: paths and the route come from pinned authority; invocation
 * inputs and fixtures come from the admitted document. No caller-supplied
 * command or verification override is executed.
 */
public final class ChangeVerification {
    private ChangeVerification() {}

    /** The caller's invocation port: the execution shape the kernel invocation surfaces. */
    @FunctionalInterface
    public interface Invoke {
        Map<String, Object> invoke(Map<String, Object> request) throws Exception;
    }

    private static final Pattern PATH = Pattern.compile("^[A-Za-z_][A-Za-z0-9_]*(\\.[A-Za-z_][A-Za-z0-9_]*)*$");
    private static final List<String> FIXTURE_RECIPE = List.of("kind", "capabilityPath", "scenarioPath", "fixturesPath");
    private static final List<String> INVOCATION_RECIPE =
        List.of("kind", "capabilityPath", "inputPath", "expectedPath", "dispositionPath");

    private static Object at(Object value, String path) {
        Object node = value;
        for (String key : path.split("\\.", -1)) {
            if (!isObject(node) || !object(node).containsKey(key)) return null;
            node = object(node).get(key);
        }
        return node;
    }

    private static boolean nonEmptyText(Object value) {
        return value instanceof String text && !text.isEmpty();
    }

    private static boolean nonEmpty(Object value) {
        if (value == null) return false;
        if (value instanceof String text) return !text.isEmpty();
        if (value instanceof Map<?, ?> map) return !map.isEmpty();
        if (value instanceof List<?> list) return !list.isEmpty();
        return true;
    }

    public static List<Map<String, Object>> resolveChangeVerification(Object declared, Object payload) {
        if (!isObject(declared)) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        Map<String, Object> recipe = object(declared);
        Object kind = recipe.get("kind");
        List<String> allowed = "capability-fixtures".equals(kind) ? FIXTURE_RECIPE
            : "capability-invocation".equals(kind) ? INVOCATION_RECIPE
            : List.of();
        if (allowed.isEmpty()) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        for (Map.Entry<String, Object> member : recipe.entrySet()) {
            if (!allowed.contains(member.getKey())) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            if (!"kind".equals(member.getKey())
                && !(member.getValue() instanceof String text && PATH.matcher(text).matches())) {
                throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            }
        }
        if (!nonEmpty(recipe.get("capabilityPath"))) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        Object capabilityId = at(payload, (String) recipe.get("capabilityPath"));
        if (!nonEmptyText(capabilityId)) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        if ("capability-invocation".equals(kind)) {
            if (!nonEmpty(recipe.get("inputPath")) || !nonEmpty(recipe.get("dispositionPath"))) {
                throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            }
            Object input = at(payload, (String) recipe.get("inputPath"));
            Object disposition = at(payload, (String) recipe.get("dispositionPath"));
            Object expected = nonEmpty(recipe.get("expectedPath")) ? at(payload, (String) recipe.get("expectedPath")) : null;
            if (!isObject(input) || !nonEmptyText(disposition) || expected != null && !expectedAdmitted(expected, disposition)) {
                throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            }
            Map<String, Object> merged = new LinkedHashMap<>(expected == null ? Map.of() : object(expected));
            merged.put("disposition", disposition);
            Map<String, Object> resolved = new LinkedHashMap<>();
            resolved.put("capabilityId", capabilityId);
            resolved.put("input", input);
            resolved.put("expected", merged);
            return List.of(resolved);
        }
        if (!nonEmpty(recipe.get("scenarioPath")) || !nonEmpty(recipe.get("fixturesPath"))) {
            throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        }
        Object scenarioId = at(payload, (String) recipe.get("scenarioPath"));
        Object fixtures = at(payload, (String) recipe.get("fixturesPath"));
        if (!nonEmptyText(scenarioId) || !(fixtures instanceof List<?> declaredFixtures) || declaredFixtures.isEmpty()) {
            throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
        }
        Set<String> identifiers = new HashSet<>();
        List<Map<String, Object>> resolved = new ArrayList<>();
        for (Object raw : declaredFixtures) {
            if (!isObject(raw)) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            Map<String, Object> fixture = object(raw);
            for (String key : fixture.keySet()) {
                if (!List.of("fixtureId", "input", "expected").contains(key)) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            }
            if (!nonEmptyText(fixture.get("fixtureId"))
                || identifiers.contains(fixture.get("fixtureId"))
                || !isObject(fixture.get("input"))) {
                throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            }
            identifiers.add((String) fixture.get("fixtureId"));
            if (!fixtureExpectationAdmitted(fixture.get("expected"), scenarioId)) throw fail("DECLARED_CHANGE_VERIFICATION_REQUIRED");
            Map<String, Object> entry = new LinkedHashMap<>();
            entry.put("capabilityId", capabilityId);
            entry.put("scenarioId", scenarioId);
            entry.put("input", fixture.get("input"));
            entry.put("fixture", fixture);
            resolved.add(entry);
        }
        return resolved;
    }

    private static boolean expectedAdmitted(Object expected, Object disposition) {
        if (!isObject(expected) || object(expected).isEmpty()) return false;
        Map<String, Object> declared = object(expected);
        for (String key : declared.keySet()) if (!PATH.matcher(key).matches()) return false;
        return declared.get("disposition") == null || declared.get("disposition").equals(disposition);
    }

    private static boolean fixtureExpectationAdmitted(Object value, Object scenarioId) {
        if (!isObject(value)) return false;
        Map<String, Object> expected = object(value);
        for (String key : expected.keySet()) {
            if (!List.of("disposition", "outcomeAssertions", "scenarioSequence", "terminalScenarioId").contains(key)) return false;
        }
        if (!"terminated".equals(expected.get("disposition"))
            || !Objects.equals(expected.get("terminalScenarioId"), scenarioId)
            || !List.of(scenarioId).equals(expected.get("scenarioSequence"))
            || !(expected.get("outcomeAssertions") instanceof List<?> assertions)
            || assertions.isEmpty()) {
            return false;
        }
        for (Object raw : assertions) {
            if (!isObject(raw)) return false;
            Map<String, Object> condition = object(raw);
            for (String key : condition.keySet()) {
                if (!List.of("conditionId", "operator", "path", "value").contains(key)) return false;
            }
            if (!"equals".equals(condition.get("operator"))
                || !(condition.get("path") instanceof String path)
                || !PATH.matcher(path).matches()
                || !condition.containsKey("value")) {
                return false;
            }
        }
        return true;
    }

    /**
     * Runs every declared verification through the caller's invocation port. The
     * port returns the execution shape the kernel invocation surfaces
     * ({@code disposition}, {@code outcome} with {@code scenarioId}/{@code result}).
     * A mismatch raises the neutral verification code.
     */
    public static List<Map<String, Object>> verifyDeclaredChange(DeclaredChange.PreparedChange plan, Invoke invoke)
        throws Exception {
        List<Map<String, Object>> results = new ArrayList<>();
        for (Map<String, Object> verification
            : resolveChangeVerification(plan.kind().get("verification"), plan.change().get("payload"))) {
            Map<String, Object> request = new LinkedHashMap<>();
            request.put("subject", verification.get("capabilityId"));
            request.put("input", verification.get("input"));
            if (nonEmpty(verification.get("scenarioId"))) request.put("scenarioId", verification.get("scenarioId"));
            Map<String, Object> execution = invoke.invoke(request);
            Map<String, Object> executionOutcome = execution != null && isObject(execution.get("outcome"))
                ? object(execution.get("outcome")) : Map.of();
            Object rawResult = executionOutcome.get("result");
            if (!isObject(rawResult)
                || !List.of("completed", "terminated").contains(String.valueOf(object(rawResult).get("disposition")))) {
                throw fail("DECLARED_CHANGE_VERIFICATION_EXECUTION_FAILED");
            }
            Map<String, Object> result = object(rawResult);
            Object outcome = result.get("outcome");
            Map<String, Object> fixture = isObject(verification.get("fixture")) ? object(verification.get("fixture")) : null;
            if (fixture != null) {
                Map<String, Object> expected = object(fixture.get("expected"));
                if (!Objects.equals(execution.get("disposition"), expected.get("disposition"))) {
                    throw fail("DECLARED_CHANGE_VERIFICATION_EXECUTION_FAILED");
                }
                if (!Objects.equals(executionOutcome.get("scenarioId"), verification.get("scenarioId"))) {
                    throw fail("DECLARED_CHANGE_VERIFICATION_SCENARIO_MISMATCH");
                }
                List<String> sequence = scenarioSequence(result.get("cellTestimony"));
                if (!sequence.equals(expected.get("scenarioSequence"))) throw fail("DECLARED_CHANGE_VERIFICATION_SCENARIO_SEQUENCE");
                if (sequence.isEmpty() || !sequence.get(sequence.size() - 1).equals(expected.get("terminalScenarioId"))) {
                    throw fail("DECLARED_CHANGE_VERIFICATION_SCENARIO_SEQUENCE");
                }
                for (Object raw : (List<?>) expected.get("outcomeAssertions")) {
                    Map<String, Object> condition = object(raw);
                    if (!Objects.equals(at(outcome, (String) condition.get("path")), condition.get("value"))) {
                        throw fail("DECLARED_CHANGE_VERIFICATION_OUTCOME_ASSERTION");
                    }
                }
            } else {
                for (Map.Entry<String, Object> path : object(verification.get("expected")).entrySet()) {
                    if (!Objects.equals(at(outcome, path.getKey()), path.getValue())) {
                        throw fail("DECLARED_CHANGE_VERIFICATION_EXPECTED_PATH");
                    }
                }
            }
            Map<String, Object> passed = new LinkedHashMap<>();
            passed.put("fixtureId", fixture == null ? null : fixture.get("fixtureId"));
            passed.put("scenarioId", executionOutcome.get("scenarioId"));
            passed.put("disposition", "PASSED");
            passed.put("result", result);
            results.add(passed);
        }
        return results;
    }

    private static List<String> scenarioSequence(Object testimony) {
        List<Map<String, Object>> cells = new ArrayList<>();
        if (testimony instanceof List<?> list) {
            for (Object cell : list) {
                if (isObject(cell) && "scenario".equals(object(cell).get("cellAltitude"))) cells.add(object(cell));
            }
        }
        cells.sort(Comparator.comparingDouble(cell -> cell.get("logicalOrder") instanceof Number order ? order.doubleValue() : 0));
        List<String> sequence = new ArrayList<>();
        for (Map<String, Object> cell : cells) {
            String cellId = String.valueOf(cell.getOrDefault("cellId", ""));
            sequence.add(cellId.startsWith("cell:scenario:") ? cellId.substring("cell:scenario:".length()) : cellId);
        }
        return sequence;
    }
}
