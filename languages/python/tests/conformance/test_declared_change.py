"""Declared-change admission, execution and guard restoration on the Python ground.

The Node twin is ``languages/typescript/src/kernel/bootstrap/declared-change.mjs``;
the C# parity target is the ``provider add`` route
(``ProviderAddCommand.cs``) and its stage contract. These cases prove the
admission refusals and the execution/restoration laws without a live estate.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any

import pytest

from scenario_kernel.adapters.core import ContractAdmissionError  # noqa: F401 - imported for parity clarity
from scenario_kernel.kernel.bootstrap.change_verification import resolve_change_verification
from scenario_kernel.kernel.bootstrap.declared_change import (
    DeclaredChangeError,
    ProcedureResult,
    change_authority_digest,
    execute_prepared_change,
    prepare_declared_change,
)


def contract(required: list[str], properties: dict[str, Any] | None = None) -> dict[str, Any]:
    return {
        "type": "object",
        "required": required,
        "additionalProperties": False,
        "properties": properties
        or {name: {"type": "string", "minLength": 1} for name in required},
    }


def authority() -> dict[str, Any]:
    return {
        "authorityId": "fixture-authority",
        "reads": [
            {
                "readId": "provider-admission",
                "sourceKind": "tsql",
                "classification": "observation",
                "statement": "SELECT 1",
            }
        ],
        "guardSuspensions": [
            {
                "guardSetId": "model-write-guards",
                "guards": [{"schema": "model", "table": "provider", "trigger": "guard_provider"}],
                "description": "fixture",
            }
        ],
        "changeContracts": {
            "provider-binding-change.v1": {
                "type": "object",
                "required": ["contractId", "providerId", "capabilityId", "preflight"],
                "additionalProperties": True,
                "properties": {
                    "contractId": {"const": "provider-binding-change.v1"},
                    "providerId": {"type": "string", "minLength": 1},
                    "capabilityId": {"type": "string", "minLength": 1},
                    "preflight": {"type": "object"},
                },
            },
            "provider-binding-admission.v1": {
                "type": "object",
                "required": ["providerId", "capabilityId"],
                "additionalProperties": True,
                "properties": {
                    "providerId": {"type": "string", "minLength": 1},
                    "capabilityId": {"type": "string", "minLength": 1},
                },
            },
            "provider-change-installed.v1": {
                "type": "array",
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["disposition"],
                        "properties": {"disposition": {"const": "INSTALLED"}},
                    },
                },
            },
            "provider-binding-admission-result.v1": {
                "type": "array",
                "items": {
                    "type": "array",
                    "items": {
                        "type": "object",
                        "required": ["disposition"],
                        "properties": {"disposition": {"const": "ADMITTED"}},
                    },
                },
            },
        },
        "changeOperations": [
            {
                "changeId": "install-provider-binding-change",
                "sourceKind": "tsql",
                "classification": "effect",
                "operation": {"kind": "procedure", "name": "model.install_provider_binding_change"},
                "parameters": [
                    {
                        "name": "document",
                        "contract": "provider-binding-change.v1",
                        "binding": "parameter",
                        "encoding": "json",
                    }
                ],
                "resultContract": "provider-change-installed.v1",
                "scope": {"transaction": "required", "isolation": "serializable"},
                "preconditions": [{"declaredGuardSuspension": "model-write-guards", "restoreRequired": True}],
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
                    "dispositionPath": "route.resolvedDisposition",
                },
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
                    "suspendGuardSets": ["model-write-guards"],
                },
            }
        ],
    }


def change(**overrides: Any) -> dict[str, Any]:
    payload: dict[str, Any] = {
        "contractId": "provider-binding-change.v1",
        "providerId": "fixture/provider",
        "capabilityId": "fixture-capability",
        "route": {"resolvedDisposition": "RESOLVED"},
        "preflight": {"input": {"value": "O'Brien'; COMMIT; -- 雪"}, "expected": {"disposition": "RESOLVED"}},
    }
    payload.update(overrides)
    return {"contractId": "declared-change.v1", "changeKind": "provider-binding", "payload": payload}


def grant_authority() -> dict[str, Any]:
    declared = authority()
    declared["changeAdmissions"][0]["privileges"]["grantExecuteTo"] = "sidefx_reader"
    return declared


def grant_change(targets: object = None) -> dict[str, Any]:
    envelope = change()
    envelope["grantExecuteOn"] = ["analysis.dungeon_dispatch_command"] if targets is None else targets
    return envelope


def refusal(code: str, action: Any) -> None:
    with pytest.raises(DeclaredChangeError) as raised:
        action()
    assert getattr(raised.value, "code", None) == code, raised.value


def test_valid_change_admits_envelope_contracts_installer_and_guards() -> None:
    plan = prepare_declared_change(authority(), change())
    assert plan.entry["changeId"] == "install-provider-binding-change"
    assert plan.kind["changeKind"] == "provider-binding"
    assert plan.parameters == {"document": change()["payload"]}
    assert plan.guards == [{"schema": "model", "table": "provider", "trigger": "guard_provider"}]
    assert plan.authority_digest == change_authority_digest(authority())
    assert plan.parameters_digest == change_authority_digest(change())
    assert plan.authority_digest.startswith("sha256:")


def test_envelope_shape_is_closed() -> None:
    extra = change()
    extra["operation"] = "SELECT 1"
    refusal("DECLARED_CHANGE_ENVELOPE_INVALID", lambda: prepare_declared_change(authority(), extra))
    refusal("DECLARED_CHANGE_ENVELOPE_INVALID", lambda: prepare_declared_change(authority(), "not-an-object"))
    refusal("DECLARED_CHANGE_KIND_NOT_ADMITTED", lambda: prepare_declared_change(
        authority(), {"contractId": "declared-change.v1", "changeKind": "scenario-registration", "payload": {"contractId": "x"}}
    ))


def test_payload_must_match_kind_and_admission_contracts() -> None:
    wrong_contract = change(contractId="some-other-change.v1")
    refusal("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", lambda: prepare_declared_change(authority(), wrong_contract))
    missing_provider = change()
    del missing_provider["payload"]["providerId"]
    refusal("DECLARED_CHANGE_INPUT_REJECTED", lambda: prepare_declared_change(authority(), missing_provider))


def test_installer_grant_and_parameter_contract_are_separate_from_the_kind() -> None:
    mutated = authority()
    mutated["changeAdmissions"][0]["privileges"]["executeProcedure"]["name"] = "model.other_procedure"
    refusal("DECLARED_CHANGE_INSTALL_NOT_GRANTED", lambda: prepare_declared_change(mutated, change()))
    mutated = authority()
    mutated["changeOperations"][0]["parameters"][0]["contract"] = "other.v1"
    refusal("DECLARED_CHANGE_KIND_CONTRACT_MISMATCH", lambda: prepare_declared_change(mutated, change()))


def test_guard_scopes_require_restore_grant_and_exact_declarations() -> None:
    mutated = authority()
    mutated["changeOperations"][0]["preconditions"][0]["restoreRequired"] = False
    refusal("DECLARED_CHANGE_GUARD_RESTORE_REQUIRED", lambda: prepare_declared_change(mutated, change()))
    mutated = authority()
    mutated["changeAdmissions"][0]["privileges"]["suspendGuardSets"] = ["other-guards"]
    refusal("DECLARED_CHANGE_GUARD_NOT_GRANTED", lambda: prepare_declared_change(mutated, change()))
    mutated = authority()
    mutated["guardSuspensions"][0]["guards"].append({"schema": "model", "table": "provider", "trigger": "guard_provider"})
    refusal("DECLARED_CHANGE_GUARD_DUPLICATED", lambda: prepare_declared_change(mutated, change()))


def test_admission_read_must_be_a_declared_observation() -> None:
    mutated = authority()
    mutated["reads"][0].pop("classification")
    refusal("DECLARED_CHANGE_ADMISSION_READ_REQUIRED", lambda: prepare_declared_change(mutated, change()))


def test_verification_recipe_is_admitted_before_any_guard_is_suspended() -> None:
    mutated = authority()
    mutated["changeKinds"][0]["verification"]["dispositionPath"] = "not a path"
    refusal("DECLARED_CHANGE_VERIFICATION_REQUIRED", lambda: prepare_declared_change(mutated, change()))


def test_verification_recipe_resolves_declared_paths_and_refuses_overrides() -> None:
    resolved = resolve_change_verification(
        {
            "kind": "capability-invocation",
            "capabilityPath": "capabilityId",
            "inputPath": "preflight.input",
            "expectedPath": "preflight.expected",
            "dispositionPath": "route.resolvedDisposition",
        },
        change()["payload"],
    )
    assert resolved == [
        {
            "capabilityId": "fixture-capability",
            "input": {"value": "O'Brien'; COMMIT; -- 雪"},
            "expected": {"disposition": "RESOLVED"},
        }
    ]
    refusal(
        "DECLARED_CHANGE_VERIFICATION_REQUIRED",
        lambda: resolve_change_verification({"kind": "capability-invocation", "capabilityPath": "capabilityId", "inputPath": "missing", "dispositionPath": "capabilityId"}, change()["payload"]),
    )


def test_admission_read_must_return_one_admitted_record() -> None:
    from scenario_kernel.kernel.bootstrap.execute_declared_change import admit_change

    plan = prepare_declared_change(authority(), change())

    def read(recordsets: Any, *, truncated: bool = False) -> Any:
        return lambda _read_id, _input, _options: {"truncated": truncated, "recordsets": recordsets}

    admitted = admit_change(plan, read([[{"disposition": "ADMITTED"}]]))
    assert admitted.admission_result == {"disposition": "ADMITTED"}
    assert admitted.entry == plan.entry and admitted.kind == plan.kind and admitted.guards == plan.guards
    refusal("DECLARED_CHANGE_ADMISSION_HELD", lambda: admit_change(plan, read([[{"disposition": "HELD", "reason": "fixture"}]])))
    refusal("DECLARED_CHANGE_ADMISSION_HELD", lambda: admit_change(plan, read([], truncated=True)))
    refusal("DECLARED_CHANGE_ADMISSION_HELD", lambda: admit_change(plan, read([[{"disposition": "ADMITTED"}], []])))


def test_prepared_request_pins_are_rechecked_before_install() -> None:
    from scenario_kernel.kernel.bootstrap.execute_declared_change import resolve_change_in_transaction

    prepared = {
        "requestType": "declared-change-request.v2",
        "change": change(),
    }
    plan, model_id = resolve_change_in_transaction(
        request=prepared, authority=authority(), read=lambda *_args: {"recordsets": [[{"disposition": "ADMITTED"}]]},
        model_id="1", prepare=True)
    assert model_id == "1"
    pinned = {
        **prepared,
        "authorityDigest": plan.authority_digest,
        "parametersDigest": plan.parameters_digest,
        "modelId": "1",
    }
    resolve_change_in_transaction(
        request=pinned, authority=authority(), read=lambda *_args: {"recordsets": [[{"disposition": "ADMITTED"}]]},
        model_id="1")
    refusal("DECLARED_CHANGE_AUTHORITY_CHANGED_REPREPARE", lambda: resolve_change_in_transaction(
        request={**pinned, "authorityDigest": "sha256:" + "0" * 64}, authority=authority(),
        read=lambda *_args: {"recordsets": [[{"disposition": "ADMITTED"}]]}, model_id="1"))
    refusal("DECLARED_CHANGE_PARAMETERS_CHANGED_REPREPARE", lambda: resolve_change_in_transaction(
        request={**pinned, "parametersDigest": "sha256:" + "1" * 64}, authority=authority(),
        read=lambda *_args: {"recordsets": [[{"disposition": "ADMITTED"}]]}, model_id="1"))
    refusal("DECLARED_CHANGE_REQUEST_INVALID", lambda: resolve_change_in_transaction(
        request={**pinned, "requestType": "declared-change-request.v1"}, authority=authority(),
        read=lambda *_args: {"recordsets": [[{"disposition": "ADMITTED"}]]}, model_id="1"))


class FakeTransaction:
    def __init__(
        self,
        *,
        result: ProcedureResult | None = None,
        mutate_guard: bool = False,
        observed_at: datetime | None = None,
        clock_valid: bool = True,
        grant_rows: dict[str, Any] | None = None,
    ) -> None:
        self.calls: list[str] = []
        self.state: dict[str, Any] = {
            "object_id": 10,
            "parent_id": 20,
            "is_disabled": False,
            "definition_digest": "AAA",
        }
        self.result = result if result is not None else ProcedureResult(
            return_value=0, recordsets=[[{"disposition": "INSTALLED"}]]
        )
        self.mutate_guard = mutate_guard
        self.procedure_parameters: dict[str, Any] = {}
        self.observed_at = observed_at if observed_at is not None else datetime(2026, 10, 16, 12, 0, 0)
        self.clock_valid = clock_valid
        # None answers every declared target with one fresh catalog row; a dict
        # answers per schema.name with the rows the catalog returned, so a case
        # can prove a missing (no rows), ambiguous (two rows) or stale target.
        self.grant_rows = grant_rows
        self.grant_calls: list[dict[str, Any]] = []

    def assert_scope(self) -> None:
        self.calls.append("assert-scope")

    def observe_guard(self, guard: dict[str, Any]) -> dict[str, Any]:
        self.calls.append("observe")
        return dict(self.state)

    def set_guard_disabled(self, guard: dict[str, Any], disabled: bool) -> None:
        self.calls.append("disable" if disabled else "enable")
        self.state = {**self.state, "is_disabled": disabled}

    def observe_instant(self) -> Any:
        self.calls.append("observe-instant")
        return self.observed_at if self.clock_valid else "not-a-date"

    def observe_grant_target(self, target: dict[str, Any]) -> list[dict[str, Any]]:
        self.calls.append("observe-grant")
        if self.grant_rows is None:
            return [{"object_id": 123, "type": "P", "modify_date": self.observed_at}]
        return [dict(row) for row in self.grant_rows.get(f"{target['schema']}.{target['name']}", [])]

    def grant_execute(self, target: dict[str, Any], grantee: str) -> None:
        self.calls.append("grant")
        self.grant_calls.append({"target": dict(target), "grantee": grantee})

    def execute_procedure(self, name: str, parameters: dict[str, Any]) -> ProcedureResult:
        self.calls.append("execute")
        self.procedure_parameters = parameters
        if self.mutate_guard:
            self.state = {**self.state, "definition_digest": "CHANGED"}
        return self.result


def test_execution_suspends_and_restores_every_guard_in_order() -> None:
    plan = prepare_declared_change(authority(), change())
    transaction = FakeTransaction()
    result = execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert result["changeId"] == "install-provider-binding-change"
    assert result["guardsRestored"] == 1
    assert transaction.calls == ["assert-scope", "observe", "disable", "execute", "assert-scope", "observe", "enable", "observe"]
    assert transaction.state["is_disabled"] is False
    assert transaction.procedure_parameters == {"document": change()["payload"]}


def test_execution_restores_guards_when_the_procedure_fails() -> None:
    plan = prepare_declared_change(authority(), change())
    transaction = FakeTransaction(result=ProcedureResult(return_value=1, recordsets=[]))

    def failing_execute(name: str, parameters: dict[str, Any]) -> ProcedureResult:
        transaction.calls.append("execute")
        raise RuntimeError("procedure exploded")

    transaction.execute_procedure = failing_execute  # type: ignore[method-assign]
    with pytest.raises(RuntimeError, match="procedure exploded"):
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert transaction.calls[-2:] == ["enable", "observe"]
    assert transaction.state["is_disabled"] is False


def test_execution_refuses_a_guard_changed_by_the_change() -> None:
    plan = prepare_declared_change(authority(), change())
    transaction = FakeTransaction(mutate_guard=True)
    with pytest.raises(DeclaredChangeError) as raised:
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert raised.value.code == "DECLARED_CHANGE_GUARD_CHANGED"
    # A guard changed by the change cannot be restored; the owned transaction
    # must roll back rather than report a false restoration.
    assert transaction.state["is_disabled"] is True


def test_execution_refuses_a_nonzero_return_or_unadmitted_result() -> None:
    plan = prepare_declared_change(authority(), change())
    refusal(
        "DECLARED_CHANGE_RESULT_REJECTED",
        lambda: execute_prepared_change(plan, FakeTransaction(result=ProcedureResult(return_value=1, recordsets=[]))),  # type: ignore[arg-type]
    )
    refusal(
        "DECLARED_CHANGE_RESULT_REJECTED",
        lambda: execute_prepared_change(plan, FakeTransaction(result=ProcedureResult(return_value=0, recordsets=[[{"disposition": "HELD"}]]))),  # type: ignore[arg-type]
    )


def test_declared_grant_admits_only_against_a_declared_grantee_and_the_plan_carries_it() -> None:
    plan = prepare_declared_change(grant_authority(), grant_change())
    assert plan.grantee == "sidefx_reader"
    assert plan.grant_targets == [{"schema": "analysis", "name": "dungeon_dispatch_command"}]
    # A declared grantee alone grants nothing: a document without grantExecuteOn
    # stays exactly the unchanged admission.
    without_targets = prepare_declared_change(grant_authority(), change())
    assert without_targets.grantee == "sidefx_reader"
    assert without_targets.grant_targets == []


def test_grant_provisioning_requires_the_admission_to_declare_the_grantee() -> None:
    refusal("DECLARED_CHANGE_GRANT_NOT_GRANTED", lambda: prepare_declared_change(authority(), grant_change()))


def test_malformed_grant_targets_refuse() -> None:
    for targets in (
        "analysis.dungeon_dispatch_command",
        [],
        ["dungeon_dispatch_command"],
        ["analysis."],
        [".dungeon_dispatch_command"],
        ["analysis.dungeon-dispatch"],
        ["analysis.dungeon.dispatch"],
        ["1analysis.dungeon"],
        ["analysis.dungeon_dispatch_command; DROP TABLE model.provider"],
        [7],
        [None],
        [""],
    ):
        refusal(
            "DECLARED_CHANGE_GRANT_TARGET_INVALID",
            lambda targets=targets: prepare_declared_change(grant_authority(), grant_change(targets)),
        )


def test_malformed_privileges_grantee_refuses() -> None:
    for grantee in ("", 7, ["sidefx_reader"], None, "side\0reader", "sidefx reader", "sidefx_reader; --"):
        mutated = grant_authority()
        mutated["changeAdmissions"][0]["privileges"]["grantExecuteTo"] = grantee
        refusal(
            "DECLARED_CHANGE_PRIVILEGES_REQUIRED",
            lambda mutated=mutated: prepare_declared_change(mutated, grant_change()),
        )


def test_execution_provisions_each_declared_grant_in_declared_order() -> None:
    plan = prepare_declared_change(
        grant_authority(),
        grant_change(["analysis.dungeon_dispatch_command", "analysis.dungeon_read_state"]),
    )
    transaction = FakeTransaction()
    result = execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    # The server instant is captured after the scope assertion and before the
    # installer; each target's observation and its GRANT follow the installer's
    # admitted result and precede guard restoration.
    assert transaction.calls == [
        "assert-scope",
        "observe-instant",
        "observe",
        "disable",
        "execute",
        "assert-scope",
        "observe-grant",
        "grant",
        "observe-grant",
        "grant",
        "observe",
        "enable",
        "observe",
    ]
    assert result["guardsRestored"] == 1
    assert result["grants"] == [
        {
            "object": "analysis.dungeon_dispatch_command",
            "objectId": 123,
            "type": "P",
            "grantee": "sidefx_reader",
        },
        {
            "object": "analysis.dungeon_read_state",
            "objectId": 123,
            "type": "P",
            "grantee": "sidefx_reader",
        },
    ]
    assert transaction.grant_calls == [
        {"target": {"schema": "analysis", "name": "dungeon_dispatch_command"}, "grantee": "sidefx_reader"},
        {"target": {"schema": "analysis", "name": "dungeon_read_state"}, "grantee": "sidefx_reader"},
    ]


def test_execution_without_declared_grants_keeps_the_receipt_and_order_unchanged() -> None:
    plan = prepare_declared_change(authority(), change())
    transaction = FakeTransaction()
    result = execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert transaction.calls == ["assert-scope", "observe", "disable", "execute", "assert-scope", "observe", "enable", "observe"]
    assert "grants" not in result
    assert transaction.grant_calls == []


def test_execution_refuses_a_missing_grant_target_and_restores_guards() -> None:
    plan = prepare_declared_change(grant_authority(), grant_change())
    transaction = FakeTransaction(grant_rows={})
    with pytest.raises(DeclaredChangeError) as raised:
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert raised.value.code == "DECLARED_CHANGE_GRANT_TARGET_MISSING"
    assert raised.value.detail == "analysis.dungeon_dispatch_command:missing"
    assert transaction.grant_calls == []
    assert transaction.state["is_disabled"] is False
    assert transaction.calls[-2:] == ["enable", "observe"]


def test_execution_refuses_an_ambiguous_grant_target_and_restores_guards() -> None:
    observed_at = datetime(2026, 10, 16, 12, 0, 0)
    row = {"object_id": 9, "type": "P", "modify_date": observed_at}
    plan = prepare_declared_change(grant_authority(), grant_change())
    transaction = FakeTransaction(
        observed_at=observed_at,
        grant_rows={"analysis.dungeon_dispatch_command": [row, row]},
    )
    with pytest.raises(DeclaredChangeError) as raised:
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert raised.value.code == "DECLARED_CHANGE_GRANT_TARGET_MISSING"
    assert raised.value.detail == "analysis.dungeon_dispatch_command:ambiguous"
    assert transaction.grant_calls == []
    assert transaction.state["is_disabled"] is False


def test_execution_refuses_a_stale_grant_target_and_restores_guards() -> None:
    observed_at = datetime(2026, 10, 16, 12, 0, 0)
    stale = {"object_id": 9, "type": "P", "modify_date": observed_at - timedelta(seconds=1)}
    plan = prepare_declared_change(grant_authority(), grant_change())
    transaction = FakeTransaction(observed_at=observed_at, grant_rows={"analysis.dungeon_dispatch_command": [stale]})
    with pytest.raises(DeclaredChangeError) as raised:
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert raised.value.code == "DECLARED_CHANGE_GRANT_TARGET_MISSING"
    assert raised.value.detail == "analysis.dungeon_dispatch_command:stale"
    assert transaction.grant_calls == []
    assert transaction.state["is_disabled"] is False


def test_execution_refuses_every_grant_target_when_the_server_clock_is_unusable() -> None:
    observed_at = datetime(2026, 10, 16, 12, 0, 0)
    fresh = {"object_id": 9, "type": "P", "modify_date": observed_at}
    plan = prepare_declared_change(grant_authority(), grant_change())
    transaction = FakeTransaction(
        observed_at=observed_at,
        clock_valid=False,
        grant_rows={"analysis.dungeon_dispatch_command": [fresh]},
    )
    with pytest.raises(DeclaredChangeError) as raised:
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert raised.value.detail == "analysis.dungeon_dispatch_command:stale"
    assert transaction.grant_calls == []
    assert transaction.state["is_disabled"] is False


def test_grant_freshness_tolerance_bounds_the_observation_instant() -> None:
    observed_at = datetime(2026, 10, 16, 12, 0, 0)
    boundary = {"object_id": 9, "type": "P", "modify_date": observed_at - timedelta(milliseconds=5)}
    plan = prepare_declared_change(grant_authority(), grant_change())
    transaction = FakeTransaction(observed_at=observed_at, grant_rows={"analysis.dungeon_dispatch_command": [boundary]})
    result = execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert result["grants"] == [
        {"object": "analysis.dungeon_dispatch_command", "objectId": 9, "type": "P", "grantee": "sidefx_reader"}
    ]


def test_execution_refuses_a_later_grant_target_after_earlier_grants_in_order() -> None:
    observed_at = datetime(2026, 10, 16, 12, 0, 0)
    fresh = {"object_id": 9, "type": "P", "modify_date": observed_at}
    plan = prepare_declared_change(
        grant_authority(),
        grant_change(["analysis.dungeon_dispatch_command", "analysis.dungeon_read_state"]),
    )
    transaction = FakeTransaction(
        observed_at=observed_at,
        grant_rows={"analysis.dungeon_dispatch_command": [fresh]},
    )
    with pytest.raises(DeclaredChangeError) as raised:
        execute_prepared_change(plan, transaction)  # type: ignore[arg-type]
    assert raised.value.detail == "analysis.dungeon_read_state:missing"
    assert transaction.grant_calls == [
        {"target": {"schema": "analysis", "name": "dungeon_dispatch_command"}, "grantee": "sidefx_reader"}
    ]
    assert transaction.state["is_disabled"] is False
