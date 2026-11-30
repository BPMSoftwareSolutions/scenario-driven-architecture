package scenario.kernel.conformance;

import static scenario.kernel.conformance.Conformance.array;
import static scenario.kernel.conformance.Conformance.assertEquals;
import static scenario.kernel.conformance.Conformance.assertJson;
import static scenario.kernel.conformance.Conformance.check;
import static scenario.kernel.conformance.Conformance.copy;
import static scenario.kernel.conformance.Conformance.expectThrows;
import static scenario.kernel.conformance.Conformance.object;

import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import scenario.kernel.adapters.JsonDocuments;
import scenario.kernel.kernel.bootstrap.ChangeVerification;
import scenario.kernel.kernel.bootstrap.DeclaredChange;
import scenario.kernel.kernel.bootstrap.DeclaredChange.DeclaredChangeException;
import scenario.kernel.kernel.bootstrap.DeclaredChange.DeclaredChangeTransaction;
import scenario.kernel.kernel.bootstrap.DeclaredChange.PreparedChange;
import scenario.kernel.kernel.bootstrap.DeclaredChange.ProcedureResult;
import scenario.kernel.kernel.bootstrap.ExecuteDeclaredChange;

/**
 * Declared-change admission, execution and guard restoration on the Java ground,
 * replaying python {@code tests/conformance/test_declared_change.py} case for
 * case without a live estate. The transaction is a test-local realization of
 * the host's {@link DeclaredChangeTransaction} port.
 *
 * <p>Java-only cases: the source kind is admitted by the host transaction
 * (the kernel names no dialect), the change digests equal python's pinned
 * digests of the same fixtures, and verification runs through the caller's
 * invocation port.
 */
public final class DeclaredChangeConformanceSuite {
    private DeclaredChangeConformanceSuite() {}

    public static void main(String[] args) throws Exception {
        Conformance suite = new Conformance("DECLARED CHANGE");
        register(suite);
        suite.finish();
    }

    // Python's change_authority_digest of the same fixtures (test_declared_change.py).
    private static final String PYTHON_AUTHORITY_DIGEST =
        "sha256:4a5e7df876a1393d8bb6d1a5d85e8eeea3efdfb347ce14798ae517f6e6d6dac7";
    private static final String PYTHON_CHANGE_DIGEST =
        "sha256:2111832f922b32bbebb98ac7c1e10f23406b2aabd0d242431438d85ede5198a3";
    private static final String PYTHON_GRANT_AUTHORITY_DIGEST =
        "sha256:4bdcec7756a477504f9337ea202ed1e45e70cadd232a47c1db74cb0569a4c8e7";

    private static final String AUTHORITY = """
        {
          "authorityId": "fixture-authority",
          "reads": [
            {"readId": "provider-admission", "sourceKind": "tsql", "classification": "observation", "statement": "SELECT 1"}
          ],
          "guardSuspensions": [
            {
              "guardSetId": "model-write-guards",
              "guards": [{"schema": "model", "table": "provider", "trigger": "guard_provider"}],
              "description": "fixture"
            }
          ],
          "changeContracts": {
            "provider-binding-change.v1": {
              "type": "object",
              "required": ["contractId", "providerId", "capabilityId", "preflight"],
              "additionalProperties": true,
              "properties": {
                "contractId": {"const": "provider-binding-change.v1"},
                "providerId": {"type": "string", "minLength": 1},
                "capabilityId": {"type": "string", "minLength": 1},
                "preflight": {"type": "object"}
              }
            },
            "provider-binding-admission.v1": {
              "type": "object",
              "required": ["providerId", "capabilityId"],
              "additionalProperties": true,
              "properties": {
                "providerId": {"type": "string", "minLength": 1},
                "capabilityId": {"type": "string", "minLength": 1}
              }
            },
            "provider-change-installed.v1": {
              "type": "array",
              "items": {
                "type": "array",
                "items": {"type": "object", "required": ["disposition"], "properties": {"disposition": {"const": "INSTALLED"}}}
              }
            },
            "provider-binding-admission-result.v1": {
              "type": "array",
              "items": {
                "type": "array",
                "items": {"type": "object", "required": ["disposition"], "properties": {"disposition": {"const": "ADMITTED"}}}
              }
            }
          },
          "changeOperations": [
            {
              "changeId": "install-provider-binding-change",
              "sourceKind": "tsql",
              "classification": "effect",
              "operation": {"kind": "procedure", "name": "model.install_provider_binding_change"},
              "parameters": [
                {"name": "document", "contract": "provider-binding-change.v1", "binding": "parameter", "encoding": "json"}
              ],
              "resultContract": "provider-change-installed.v1",
              "scope": {"transaction": "required", "isolation": "serializable"},
              "preconditions": [{"declaredGuardSuspension": "model-write-guards", "restoreRequired": true}]
            }
          ],
          "changeKinds": [
            {
              "changeKind": "provider-binding",
              "payloadContract": "provider-binding-change.v1",
              "admissionId": "provider-binding-admission",
              "install": {"changeId": "install-provider-binding-change", "parameterName": "document"},
              "verification": {
                "kind": "capability-invocation",
                "capabilityPath": "capabilityId",
                "inputPath": "preflight.input",
                "expectedPath": "preflight.expected",
                "dispositionPath": "route.resolvedDisposition"
              }
            }
          ],
          "changeAdmissions": [
            {
              "admissionId": "provider-binding-admission",
              "lifecycle": "ADMITTED",
              "changeKind": "provider-binding",
              "payloadContract": "provider-binding-change.v1",
              "payloadAdmissionContract": "provider-binding-admission.v1",
              "changeId": "install-provider-binding-change",
              "parameterName": "document",
              "readId": "provider-admission",
              "resultContract": "provider-binding-admission-result.v1",
              "privileges": {
                "executeProcedure": {"sourceKind": "tsql", "name": "model.install_provider_binding_change"},
                "suspendGuardSets": ["model-write-guards"]
              }
            }
          ]
        }
        """;

    private static final String CHANGE = """
        {
          "contractId": "declared-change.v1",
          "changeKind": "provider-binding",
          "payload": {
            "contractId": "provider-binding-change.v1",
            "providerId": "fixture/provider",
            "capabilityId": "fixture-capability",
            "route": {"resolvedDisposition": "RESOLVED"},
            "preflight": {"input": {"value": "O'Brien'; COMMIT; -- 雪"}, "expected": {"disposition": "RESOLVED"}}
          }
        }
        """;

    private static Map<String, Object> authority() {
        return object(JsonDocuments.parse(AUTHORITY));
    }

    private static Map<String, Object> change() {
        return object(JsonDocuments.parse(CHANGE));
    }

    private static Map<String, Object> payload(Map<String, Object> envelope) {
        return object(envelope.get("payload"));
    }

    private static Map<String, Object> admission(Map<String, Object> authority) {
        return object(array(authority.get("changeAdmissions")).get(0));
    }

    private static Map<String, Object> privileges(Map<String, Object> authority) {
        return object(admission(authority).get("privileges"));
    }

    private static Map<String, Object> operation(Map<String, Object> authority) {
        return object(array(authority.get("changeOperations")).get(0));
    }

    private static Map<String, Object> grantAuthority() {
        Map<String, Object> declared = authority();
        privileges(declared).put("grantExecuteTo", "sidefx_reader");
        return declared;
    }

    private static Map<String, Object> grantChange(Object targets) {
        Map<String, Object> envelope = change();
        envelope.put("grantExecuteOn", targets == null ? List.of("analysis.dungeon_dispatch_command") : targets);
        return envelope;
    }

    private static Map<String, Object> map(Object... members) {
        Map<String, Object> result = new LinkedHashMap<>();
        for (int index = 0; index < members.length; index += 2) result.put((String) members[index], members[index + 1]);
        return result;
    }

    private static DeclaredChangeException refusal(String code, Conformance.Case action) {
        DeclaredChangeException refused = expectThrows(DeclaredChangeException.class, action, code);
        assertEquals(code, refused.code(), "refusal code");
        return refused;
    }

    private static ExecuteDeclaredChange.DeclaredRead reads(Object recordsets, boolean truncated) {
        return (readId, input, options) -> map("truncated", truncated, "recordsets", recordsets);
    }

    private static List<Object> recordsets(Object... sets) {
        return new ArrayList<>(Arrays.asList(sets));
    }

    /** A test-local realization of the host's transaction port, recording every call in order. */
    static final class FakeTransaction implements DeclaredChangeTransaction {
        final List<String> calls = new ArrayList<>();
        Map<String, Object> state = map("object_id", 10L, "parent_id", 20L, "is_disabled", false, "definition_digest", "AAA");
        ProcedureResult result = new ProcedureResult(0, List.of(List.of(map("disposition", "INSTALLED"))));
        boolean mutateGuard;
        boolean explode;
        LocalDateTime observedAt = LocalDateTime.of(2026, 10, 16, 12, 0, 0);
        boolean clockValid = true;
        String realizedSourceKind = "tsql";
        // null answers every declared target with one fresh catalog row; a map
        // answers per schema.name with the rows the catalog returned.
        Map<String, List<Map<String, Object>>> grantRows;
        Map<String, Object> procedureParameters = Map.of();
        final List<Map<String, Object>> grantCalls = new ArrayList<>();

        @Override
        public boolean realizesSourceKind(String sourceKind) {
            calls.add("realizes-source");
            return realizedSourceKind.equals(sourceKind);
        }

        @Override
        public void assertScope() {
            calls.add("assert-scope");
        }

        @Override
        public Map<String, Object> observeGuard(Map<String, Object> guard) {
            calls.add("observe");
            return new LinkedHashMap<>(state);
        }

        @Override
        public void setGuardDisabled(Map<String, Object> guard, boolean disabled) {
            calls.add(disabled ? "disable" : "enable");
            state = new LinkedHashMap<>(state);
            state.put("is_disabled", disabled);
        }

        @Override
        public Object observeInstant() {
            calls.add("observe-instant");
            return clockValid ? observedAt : "not-a-date";
        }

        @Override
        public List<Map<String, Object>> observeGrantTarget(Map<String, Object> target) {
            calls.add("observe-grant");
            if (grantRows == null) return List.of(map("object_id", 123L, "type", "P", "modify_date", observedAt));
            List<Map<String, Object>> rows = new ArrayList<>();
            for (Map<String, Object> row : grantRows.getOrDefault(target.get("schema") + "." + target.get("name"), List.of())) {
                rows.add(new LinkedHashMap<>(row));
            }
            return rows;
        }

        @Override
        public void grantExecute(Map<String, Object> target, String grantee) {
            calls.add("grant");
            grantCalls.add(map("target", new LinkedHashMap<>(target), "grantee", grantee));
        }

        @Override
        public ProcedureResult executeProcedure(String name, Map<String, Object> parameters) {
            calls.add("execute");
            if (explode) throw new RuntimeException("procedure exploded");
            procedureParameters = parameters;
            if (mutateGuard) {
                state = new LinkedHashMap<>(state);
                state.put("definition_digest", "CHANGED");
            }
            return result;
        }
    }

    private static List<String> sequence(String... calls) {
        List<String> expected = new ArrayList<>();
        expected.add("realizes-source");
        expected.addAll(Arrays.asList(calls));
        return expected;
    }

    private static final List<String> UNGRANTED_SEQUENCE =
        sequence("assert-scope", "observe", "disable", "execute", "assert-scope", "observe", "enable", "observe");

    public static void register(Conformance suite) {
        suite.run("valid change admits envelope, contracts, installer and guards", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            assertEquals("install-provider-binding-change", plan.entry().get("changeId"), "changeId");
            assertEquals("provider-binding", plan.kind().get("changeKind"), "changeKind");
            assertJson(map("document", payload(change())), plan.parameters(), "parameters");
            assertJson(List.of(map("schema", "model", "table", "provider", "trigger", "guard_provider")), plan.guards(), "guards");
            assertEquals(DeclaredChange.changeAuthorityDigest(authority()), plan.authorityDigest(), "authorityDigest");
            assertEquals(DeclaredChange.changeAuthorityDigest(change()), plan.parametersDigest(), "parametersDigest");
            check(plan.authorityDigest().startsWith("sha256:"), "digest prefix");
        });

        suite.run("change digests equal python's digests of the same fixtures", () -> {
            assertEquals(PYTHON_AUTHORITY_DIGEST, DeclaredChange.changeAuthorityDigest(authority()), "authority digest");
            assertEquals(PYTHON_CHANGE_DIGEST, DeclaredChange.changeAuthorityDigest(change()), "change digest");
            assertEquals(PYTHON_GRANT_AUTHORITY_DIGEST, DeclaredChange.changeAuthorityDigest(grantAuthority()), "grant authority digest");
        });

        suite.run("envelope shape is closed", () -> {
            Map<String, Object> extra = change();
            extra.put("operation", "SELECT 1");
            refusal("DECLARED_CHANGE_ENVELOPE_INVALID", () -> DeclaredChange.prepareDeclaredChange(authority(), extra));
            refusal("DECLARED_CHANGE_ENVELOPE_INVALID", () -> DeclaredChange.prepareDeclaredChange(authority(), "not-an-object"));
            refusal("DECLARED_CHANGE_KIND_NOT_ADMITTED", () -> DeclaredChange.prepareDeclaredChange(authority(),
                map("contractId", "declared-change.v1", "changeKind", "scenario-registration", "payload", map("contractId", "x"))));
        });

        suite.run("payload must match kind and admission contracts", () -> {
            Map<String, Object> wrongContract = change();
            payload(wrongContract).put("contractId", "some-other-change.v1");
            refusal("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", () -> DeclaredChange.prepareDeclaredChange(authority(), wrongContract));
            Map<String, Object> missingProvider = change();
            payload(missingProvider).remove("providerId");
            refusal("DECLARED_CHANGE_INPUT_REJECTED", () -> DeclaredChange.prepareDeclaredChange(authority(), missingProvider));
        });

        suite.run("installer grant and parameter contract are separate from the kind", () -> {
            Map<String, Object> mutated = authority();
            object(privileges(mutated).get("executeProcedure")).put("name", "model.other_procedure");
            refusal("DECLARED_CHANGE_INSTALL_NOT_GRANTED", () -> DeclaredChange.prepareDeclaredChange(mutated, change()));
            Map<String, Object> other = authority();
            object(array(operation(other).get("parameters")).get(0)).put("contract", "other.v1");
            refusal("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", () -> DeclaredChange.prepareDeclaredChange(other, change()));
        });

        suite.run("guard scopes require restore, grant and exact declarations", () -> {
            Map<String, Object> mutated = authority();
            object(array(operation(mutated).get("preconditions")).get(0)).put("restoreRequired", false);
            refusal("DECLARED_CHANGE_GUARD_RESTORE_REQUIRED", () -> DeclaredChange.prepareDeclaredChange(mutated, change()));
            Map<String, Object> ungranted = authority();
            privileges(ungranted).put("suspendGuardSets", List.of("other-guards"));
            refusal("DECLARED_CHANGE_GUARD_NOT_GRANTED", () -> DeclaredChange.prepareDeclaredChange(ungranted, change()));
            Map<String, Object> duplicated = authority();
            array(object(array(duplicated.get("guardSuspensions")).get(0)).get("guards"))
                .add(map("schema", "model", "table", "provider", "trigger", "guard_provider"));
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_GUARD_DUPLICATED", () -> DeclaredChange.prepareDeclaredChange(duplicated, change()));
            assertEquals("[\"model\", \"provider\", \"guard_provider\"]", refused.detail(), "duplicate guard detail is python's key");
        });

        suite.run("admission read must be a declared observation", () -> {
            Map<String, Object> mutated = authority();
            object(array(mutated.get("reads")).get(0)).remove("classification");
            refusal("DECLARED_CHANGE_ADMISSION_READ_REQUIRED", () -> DeclaredChange.prepareDeclaredChange(mutated, change()));
        });

        suite.run("verification recipe is admitted before any guard is suspended", () -> {
            Map<String, Object> mutated = authority();
            object(object(array(mutated.get("changeKinds")).get(0)).get("verification")).put("dispositionPath", "not a path");
            refusal("DECLARED_CHANGE_VERIFICATION_REQUIRED", () -> DeclaredChange.prepareDeclaredChange(mutated, change()));
        });

        suite.run("verification recipe resolves declared paths and refuses overrides", () -> {
            List<Map<String, Object>> resolved = ChangeVerification.resolveChangeVerification(map(
                "kind", "capability-invocation",
                "capabilityPath", "capabilityId",
                "inputPath", "preflight.input",
                "expectedPath", "preflight.expected",
                "dispositionPath", "route.resolvedDisposition"), payload(change()));
            assertJson(List.of(map(
                "capabilityId", "fixture-capability",
                "input", map("value", "O'Brien'; COMMIT; -- 雪"),
                "expected", map("disposition", "RESOLVED"))), resolved, "resolved verification");
            refusal("DECLARED_CHANGE_VERIFICATION_REQUIRED", () -> ChangeVerification.resolveChangeVerification(map(
                "kind", "capability-invocation", "capabilityPath", "capabilityId",
                "inputPath", "missing", "dispositionPath", "capabilityId"), payload(change())));
        });

        suite.run("admission read must return one admitted record", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            PreparedChange admitted = ExecuteDeclaredChange.admitChange(
                plan, reads(recordsets(List.of(map("disposition", "ADMITTED"))), false));
            assertJson(map("disposition", "ADMITTED"), admitted.admissionResult(), "admission result");
            check(admitted.entry().equals(plan.entry()) && admitted.kind().equals(plan.kind())
                && admitted.guards().equals(plan.guards()), "admission keeps the plan");
            refusal("DECLARED_CHANGE_ADMISSION_HELD", () -> ExecuteDeclaredChange.admitChange(
                plan, reads(recordsets(List.of(map("disposition", "HELD", "reason", "fixture"))), false)));
            refusal("DECLARED_CHANGE_ADMISSION_HELD", () -> ExecuteDeclaredChange.admitChange(plan, reads(recordsets(), true)));
            refusal("DECLARED_CHANGE_ADMISSION_HELD", () -> ExecuteDeclaredChange.admitChange(
                plan, reads(recordsets(List.of(map("disposition", "ADMITTED")), List.of()), false)));
        });

        suite.run("prepared request pins are rechecked before install", () -> {
            ExecuteDeclaredChange.DeclaredRead admitted = reads(recordsets(List.of(map("disposition", "ADMITTED"))), false);
            Map<String, Object> prepared = map("requestType", "declared-change-request.v2", "change", change());
            ExecuteDeclaredChange.Resolution resolution =
                ExecuteDeclaredChange.resolveChangeInTransaction(prepared, authority(), admitted, "1", true);
            assertEquals("1", resolution.modelId(), "model id");
            Map<String, Object> pinned = new LinkedHashMap<>(prepared);
            pinned.put("authorityDigest", resolution.plan().authorityDigest());
            pinned.put("parametersDigest", resolution.plan().parametersDigest());
            pinned.put("modelId", "1");
            ExecuteDeclaredChange.resolveChangeInTransaction(pinned, authority(), admitted, "1", false);
            Map<String, Object> authorityChanged = new LinkedHashMap<>(pinned);
            authorityChanged.put("authorityDigest", "sha256:" + "0".repeat(64));
            refusal("DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE",
                () -> ExecuteDeclaredChange.resolveChangeInTransaction(authorityChanged, authority(), admitted, "1", false));
            Map<String, Object> parametersChanged = new LinkedHashMap<>(pinned);
            parametersChanged.put("parametersDigest", "sha256:" + "1".repeat(64));
            refusal("DECLARED_CHANGE_PARAMETERS_CHANGED_REPREPARE",
                () -> ExecuteDeclaredChange.resolveChangeInTransaction(parametersChanged, authority(), admitted, "1", false));
            Map<String, Object> wrongType = new LinkedHashMap<>(pinned);
            wrongType.put("requestType", "declared-change-request.v1");
            refusal("DECLARED_CHANGE_REQUEST_INVALID",
                () -> ExecuteDeclaredChange.resolveChangeInTransaction(wrongType, authority(), admitted, "1", false));
        });

        suite.run("execution suspends and restores every guard in order", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            FakeTransaction transaction = new FakeTransaction();
            Map<String, Object> result = DeclaredChange.executePreparedChange(plan, transaction);
            assertEquals("install-provider-binding-change", result.get("changeId"), "changeId");
            assertJson(1, result.get("guardsRestored"), "guardsRestored");
            assertEquals(UNGRANTED_SEQUENCE, transaction.calls, "call order");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
            assertJson(map("document", payload(change())), transaction.procedureParameters, "procedure parameters");
        });

        suite.run("execution restores guards when the procedure fails", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            FakeTransaction transaction = new FakeTransaction();
            transaction.explode = true;
            RuntimeException raised = expectThrows(RuntimeException.class,
                () -> DeclaredChange.executePreparedChange(plan, transaction), "procedure failure");
            assertEquals("procedure exploded", raised.getMessage(), "the procedure's failure propagates");
            assertEquals(List.of("enable", "observe"), transaction.calls.subList(transaction.calls.size() - 2, transaction.calls.size()), "restore tail");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
        });

        suite.run("execution refuses a guard changed by the change", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            FakeTransaction transaction = new FakeTransaction();
            transaction.mutateGuard = true;
            refusal("DECLARED_CHANGE_GUARD_CHANGED", () -> DeclaredChange.executePreparedChange(plan, transaction));
            // A guard changed by the change cannot be restored; the owned
            // transaction must roll back rather than report a false restoration.
            assertEquals(true, transaction.state.get("is_disabled"), "guard left for the rollback");
        });

        suite.run("execution refuses a nonzero return or unadmitted result", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            FakeTransaction nonzero = new FakeTransaction();
            nonzero.result = new ProcedureResult(1, List.of());
            refusal("DECLARED_CHANGE_RESULT_REJECTED", () -> DeclaredChange.executePreparedChange(plan, nonzero));
            FakeTransaction held = new FakeTransaction();
            held.result = new ProcedureResult(0, List.of(List.of(map("disposition", "HELD"))));
            refusal("DECLARED_CHANGE_RESULT_REJECTED", () -> DeclaredChange.executePreparedChange(plan, held));
        });

        suite.run("declared grant admits only against a declared grantee and the plan carries it", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(null));
            assertEquals("sidefx_reader", plan.grantee(), "grantee");
            assertJson(List.of(map("schema", "analysis", "name", "dungeon_dispatch_command")), plan.grantTargets(), "grant targets");
            PreparedChange withoutTargets = DeclaredChange.prepareDeclaredChange(grantAuthority(), change());
            assertEquals("sidefx_reader", withoutTargets.grantee(), "grantee without targets");
            assertJson(List.of(), withoutTargets.grantTargets(), "no grant targets");
        });

        suite.run("grant provisioning requires the admission to declare the grantee", () ->
            refusal("DECLARED_CHANGE_GRANT_NOT_GRANTED", () -> DeclaredChange.prepareDeclaredChange(authority(), grantChange(null))));

        suite.run("malformed grant targets refuse", () -> {
            List<Object> malformed = new ArrayList<>(List.of(
                "analysis.dungeon_dispatch_command",
                List.of(),
                List.of("dungeon_dispatch_command"),
                List.of("analysis."),
                List.of(".dungeon_dispatch_command"),
                List.of("analysis.dungeon-dispatch"),
                List.of("analysis.dungeon.dispatch"),
                List.of("1analysis.dungeon"),
                List.of("analysis.dungeon_dispatch_command; DROP TABLE model.provider"),
                List.of(7L),
                List.of("")));
            List<Object> nullTarget = new ArrayList<>();
            nullTarget.add(null);
            malformed.add(nullTarget);
            for (Object targets : malformed) {
                refusal("DECLARED_CHANGE_GRANT_TARGET_INVALID",
                    () -> DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(targets)));
            }
        });

        suite.run("malformed privileges grantee refuses", () -> {
            for (Object grantee : Arrays.asList("", 7L, List.of("sidefx_reader"), null, "side\0reader", "sidefx reader", "sidefx_reader; --")) {
                Map<String, Object> mutated = grantAuthority();
                privileges(mutated).put("grantExecuteTo", grantee);
                refusal("DECLARED_CHANGE_PRIVILEGES_REQUIRED", () -> DeclaredChange.prepareDeclaredChange(mutated, grantChange(null)));
            }
        });

        suite.run("execution provisions each declared grant in declared order", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(),
                grantChange(List.of("analysis.dungeon_dispatch_command", "analysis.dungeon_read_state")));
            FakeTransaction transaction = new FakeTransaction();
            Map<String, Object> result = DeclaredChange.executePreparedChange(plan, transaction);
            assertEquals(sequence("assert-scope", "observe-instant", "observe", "disable", "execute", "assert-scope",
                "observe-grant", "grant", "observe-grant", "grant", "observe", "enable", "observe"), transaction.calls, "call order");
            assertJson(1, result.get("guardsRestored"), "guardsRestored");
            assertJson(List.of(
                map("object", "analysis.dungeon_dispatch_command", "objectId", 123, "type", "P", "grantee", "sidefx_reader"),
                map("object", "analysis.dungeon_read_state", "objectId", 123, "type", "P", "grantee", "sidefx_reader")),
                result.get("grants"), "grants");
            assertJson(List.of(
                map("target", map("schema", "analysis", "name", "dungeon_dispatch_command"), "grantee", "sidefx_reader"),
                map("target", map("schema", "analysis", "name", "dungeon_read_state"), "grantee", "sidefx_reader")),
                transaction.grantCalls, "grant calls");
        });

        suite.run("execution without declared grants keeps the receipt and order unchanged", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            FakeTransaction transaction = new FakeTransaction();
            Map<String, Object> result = DeclaredChange.executePreparedChange(plan, transaction);
            assertEquals(UNGRANTED_SEQUENCE, transaction.calls, "call order");
            check(!result.containsKey("grants"), "no grants member");
            check(transaction.grantCalls.isEmpty(), "no grant calls");
            assertEquals(List.of("changeId", "changeKind", "authorityDigest", "guardsRestored", "recordsets"),
                new ArrayList<>(result.keySet()), "receipt members");
        });

        suite.run("execution refuses a missing grant target and restores guards", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(null));
            FakeTransaction transaction = new FakeTransaction();
            transaction.grantRows = Map.of();
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_GRANT_TARGET_MISSING", () -> DeclaredChange.executePreparedChange(plan, transaction));
            assertEquals("analysis.dungeon_dispatch_command:missing", refused.detail(), "detail");
            check(transaction.grantCalls.isEmpty(), "no grant calls");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
            assertEquals(List.of("enable", "observe"), transaction.calls.subList(transaction.calls.size() - 2, transaction.calls.size()), "restore tail");
        });

        suite.run("execution refuses an ambiguous grant target and restores guards", () -> {
            LocalDateTime observedAt = LocalDateTime.of(2026, 10, 16, 12, 0, 0);
            Map<String, Object> row = map("object_id", 9L, "type", "P", "modify_date", observedAt);
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(null));
            FakeTransaction transaction = new FakeTransaction();
            transaction.observedAt = observedAt;
            transaction.grantRows = Map.of("analysis.dungeon_dispatch_command", List.of(row, row));
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_GRANT_TARGET_MISSING", () -> DeclaredChange.executePreparedChange(plan, transaction));
            assertEquals("analysis.dungeon_dispatch_command:ambiguous", refused.detail(), "detail");
            check(transaction.grantCalls.isEmpty(), "no grant calls");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
        });

        suite.run("execution refuses a stale grant target and restores guards", () -> {
            LocalDateTime observedAt = LocalDateTime.of(2026, 10, 16, 12, 0, 0);
            Map<String, Object> stale = map("object_id", 9L, "type", "P", "modify_date", observedAt.minusSeconds(1));
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(null));
            FakeTransaction transaction = new FakeTransaction();
            transaction.observedAt = observedAt;
            transaction.grantRows = Map.of("analysis.dungeon_dispatch_command", List.of(stale));
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_GRANT_TARGET_MISSING", () -> DeclaredChange.executePreparedChange(plan, transaction));
            assertEquals("analysis.dungeon_dispatch_command:stale", refused.detail(), "detail");
            check(transaction.grantCalls.isEmpty(), "no grant calls");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
        });

        suite.run("execution refuses every grant target when the server clock is unusable", () -> {
            LocalDateTime observedAt = LocalDateTime.of(2026, 10, 16, 12, 0, 0);
            Map<String, Object> fresh = map("object_id", 9L, "type", "P", "modify_date", observedAt);
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(null));
            FakeTransaction transaction = new FakeTransaction();
            transaction.observedAt = observedAt;
            transaction.clockValid = false;
            transaction.grantRows = Map.of("analysis.dungeon_dispatch_command", List.of(fresh));
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_GRANT_TARGET_MISSING", () -> DeclaredChange.executePreparedChange(plan, transaction));
            assertEquals("analysis.dungeon_dispatch_command:stale", refused.detail(), "detail");
            check(transaction.grantCalls.isEmpty(), "no grant calls");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
        });

        suite.run("grant freshness tolerance bounds the observation instant", () -> {
            LocalDateTime observedAt = LocalDateTime.of(2026, 10, 16, 12, 0, 0);
            Map<String, Object> boundary = map("object_id", 9L, "type", "P", "modify_date", observedAt.minusNanos(5_000_000L));
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(), grantChange(null));
            FakeTransaction transaction = new FakeTransaction();
            transaction.observedAt = observedAt;
            transaction.grantRows = Map.of("analysis.dungeon_dispatch_command", List.of(boundary));
            Map<String, Object> result = DeclaredChange.executePreparedChange(plan, transaction);
            assertJson(List.of(map("object", "analysis.dungeon_dispatch_command", "objectId", 9, "type", "P", "grantee", "sidefx_reader")),
                result.get("grants"), "grants");
        });

        suite.run("execution refuses a later grant target after earlier grants in order", () -> {
            LocalDateTime observedAt = LocalDateTime.of(2026, 10, 16, 12, 0, 0);
            Map<String, Object> fresh = map("object_id", 9L, "type", "P", "modify_date", observedAt);
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(grantAuthority(),
                grantChange(List.of("analysis.dungeon_dispatch_command", "analysis.dungeon_read_state")));
            FakeTransaction transaction = new FakeTransaction();
            transaction.observedAt = observedAt;
            transaction.grantRows = Map.of("analysis.dungeon_dispatch_command", List.of(fresh));
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_GRANT_TARGET_MISSING", () -> DeclaredChange.executePreparedChange(plan, transaction));
            assertEquals("analysis.dungeon_read_state:missing", refused.detail(), "detail");
            assertJson(List.of(map("target", map("schema", "analysis", "name", "dungeon_dispatch_command"), "grantee", "sidefx_reader")),
                transaction.grantCalls, "earlier grant stands");
            assertEquals(false, transaction.state.get("is_disabled"), "guard restored");
        });

        // ---------------------------------------------------------- java-only

        suite.run("a source kind the host transaction does not realize refuses before any guard", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            FakeTransaction transaction = new FakeTransaction();
            transaction.realizedSourceKind = "another-source";
            DeclaredChangeException refused =
                refusal("DECLARED_CHANGE_SOURCE_NOT_SUPPORTED", () -> DeclaredChange.executePreparedChange(plan, transaction));
            assertEquals("tsql", refused.detail(), "detail names the declared source kind");
            assertEquals(List.of("realizes-source"), transaction.calls, "no scope, guard or procedure call");
        });

        suite.run("an undeclared source kind refuses at admission", () -> {
            Map<String, Object> mutated = authority();
            operation(mutated).remove("sourceKind");
            object(privileges(mutated).get("executeProcedure")).remove("sourceKind");
            refusal("DECLARED_CHANGE_SOURCE_NOT_SUPPORTED", () -> DeclaredChange.prepareDeclaredChange(mutated, change()));
        });

        suite.run("preparation never mutates the authority or the envelope", () -> {
            Map<String, Object> declared = grantAuthority();
            Map<String, Object> envelope = grantChange(null);
            Object authorityBefore = copy(declared);
            Object envelopeBefore = copy(envelope);
            DeclaredChange.prepareDeclaredChange(declared, envelope);
            assertJson(authorityBefore, declared, "authority");
            assertJson(envelopeBefore, envelope, "envelope");
        });

        suite.run("verification passes through the invocation port and refuses a mismatched path", () -> {
            PreparedChange plan = DeclaredChange.prepareDeclaredChange(authority(), change());
            List<Map<String, Object>> requests = new ArrayList<>();
            ChangeVerification.Invoke resolved = request -> {
                requests.add(request);
                return map("disposition", "completed", "outcome", map(
                    "scenarioId", "fixture-scenario",
                    "result", map("disposition", "completed", "outcome", map("disposition", "RESOLVED"))));
            };
            List<Map<String, Object>> results = ChangeVerification.verifyDeclaredChange(plan, resolved);
            assertJson(List.of(map("subject", "fixture-capability", "input", map("value", "O'Brien'; COMMIT; -- 雪"))),
                requests, "invocation request");
            assertEquals("PASSED", results.get(0).get("disposition"), "verification passed");
            ChangeVerification.Invoke mismatched = request -> map("disposition", "completed", "outcome", map(
                "scenarioId", "fixture-scenario",
                "result", map("disposition", "completed", "outcome", map("disposition", "HELD"))));
            refusal("DECLARED_CHANGE_VERIFICATION_EXPECTED_PATH", () -> ChangeVerification.verifyDeclaredChange(plan, mismatched));
            ChangeVerification.Invoke failed = request -> map("disposition", "failed", "outcome", map("result", map("disposition", "failed")));
            refusal("DECLARED_CHANGE_VERIFICATION_EXECUTION_FAILED", () -> ChangeVerification.verifyDeclaredChange(plan, failed));
        });
    }
}
