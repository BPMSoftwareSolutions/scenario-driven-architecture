"""The governed write execution class, Python side: the declared-change provider
returns the mutation receipt, every refusal is the declared code, and the
registry declares the profile. The live executor path is exercised end-to-end
by the estate acceptance, as for Node and C#.
"""

from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest

from scenario_kernel.adapters.semantic_execution_graph_declared_change_provider import (
    create_declared_change_provider,
)
from scenario_kernel.kernel.bootstrap.declared_change_runner import create_declared_change_runner
from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_scheduler_providers

REPOSITORY_ROOT = Path(__file__).resolve().parents[4]


class _Context:
    def __init__(self, configuration: dict[str, Any]) -> None:
        self.configuration = {"binding": {"configuration": configuration}}


def test_declared_change_provider_executes_through_the_host_runner_and_returns_the_receipt() -> None:
    calls: list[dict[str, Any]] = []
    receipt = {
        "contractId": "declared-change-receipt.v1",
        "changeId": "install-scenario-registration-change",
        "changeKind": "scenario-registration",
        "disposition": "ROLLED_BACK",
        "before": {"disposition": "ADMITTED"},
        "result": [[{"result_set": "installed"}]],
    }

    def execute(change: dict[str, Any], options: dict[str, Any] | None = None) -> dict[str, Any]:
        calls.append({"change": change, "options": options})
        return receipt

    provider = create_declared_change_provider({"executeDeclaredChange": execute})
    input_value = {"change": {"contractId": "scenario-registration-change.v1", "capabilityId": "say-hello-world"}}
    outcome = provider(input_value, _Context({"changeKind": "scenario-registration", "payloadPath": "change"}))

    assert calls[0]["change"] == {
        "contractId": "declared-change.v1",
        "changeKind": "scenario-registration",
        "payload": {"contractId": "scenario-registration-change.v1", "capabilityId": "say-hello-world"},
    }
    assert outcome == {"outcomeValue": receipt}
    assert input_value == {"change": {"contractId": "scenario-registration-change.v1", "capabilityId": "say-hello-world"}}


def test_declared_change_provider_reads_kind_and_payload_from_declared_paths() -> None:
    calls: list[dict[str, Any]] = []
    provider = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: calls.append(change) or {"disposition": "COMMITTED"}}
    )
    input_value = {
        "selection": {"kind": "provider-binding"},
        "proposal": {"payload": {"providerId": "example"}},
    }
    outcome = provider(input_value, _Context({"changeKindPath": "selection.kind", "payloadPath": "proposal.payload"}))
    assert calls == [{
        "contractId": "declared-change.v1",
        "changeKind": "provider-binding",
        "payload": {"providerId": "example"},
    }]
    assert outcome == {"outcomeValue": {"disposition": "COMMITTED"}}


def test_declared_change_provider_refusals_are_deterministic() -> None:
    configured = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: {"disposition": "COMMITTED"}}
    )
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_KIND_MISSING"):
        configured({}, _Context({"payloadPath": "change"}))
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_PAYLOAD_MISSING"):
        configured({}, _Context({"changeKind": "scenario-registration", "payloadPath": "change"}))
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_PAYLOAD_MISSING"):
        configured({}, _Context({"changeKind": "scenario-registration", "payload": "not-an-object"}))
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_EXECUTOR_MISSING"):
        create_declared_change_provider({})({"change": {}}, _Context({"changeKind": "scenario-registration", "payloadPath": "change"}))
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_RECEIPT_MISSING"):
        create_declared_change_provider({"executeDeclaredChange": lambda change, options=None: None})(
            {"change": {}}, _Context({"changeKind": "scenario-registration", "payloadPath": "change"})
        )


def test_declared_change_provider_forwards_a_declared_grant_literal() -> None:
    calls: list[dict[str, Any]] = []
    provider = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: calls.append(change) or {"disposition": "COMMITTED"}}
    )
    outcome = provider(
        {"change": {"contractId": "provider-binding-change.v1"}},
        _Context({
            "changeKind": "provider-binding",
            "payloadPath": "change",
            "grantExecuteOn": ["analysis.dungeon_dispatch_command"],
        }),
    )
    assert calls == [{
        "contractId": "declared-change.v1",
        "changeKind": "provider-binding",
        "payload": {"contractId": "provider-binding-change.v1"},
        "grantExecuteOn": ["analysis.dungeon_dispatch_command"],
    }]
    assert outcome == {"outcomeValue": {"disposition": "COMMITTED"}}


def test_declared_change_provider_resolves_a_declared_grant_path() -> None:
    calls: list[dict[str, Any]] = []
    provider = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: calls.append(change) or {"disposition": "COMMITTED"}}
    )
    input_value = {
        "change": {"contractId": "provider-binding-change.v1"},
        "provisioning": {"grants": ["analysis.dungeon_dispatch_command"]},
    }
    provider(input_value, _Context({
        "changeKind": "provider-binding",
        "payloadPath": "change",
        "grantExecuteOnPath": "provisioning.grants",
    }))
    assert calls[0]["grantExecuteOn"] == ["analysis.dungeon_dispatch_command"]
    assert input_value["provisioning"]["grants"] == ["analysis.dungeon_dispatch_command"]


def test_declared_change_provider_grant_literal_wins_over_the_path() -> None:
    calls: list[dict[str, Any]] = []
    provider = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: calls.append(change) or {"disposition": "COMMITTED"}}
    )
    input_value = {
        "change": {"contractId": "provider-binding-change.v1"},
        "provisioning": {"grants": ["analysis.other_object"]},
    }
    provider(input_value, _Context({
        "changeKind": "provider-binding",
        "payloadPath": "change",
        "grantExecuteOn": ["analysis.dungeon_dispatch_command"],
        "grantExecuteOnPath": "provisioning.grants",
    }))
    assert calls[0]["grantExecuteOn"] == ["analysis.dungeon_dispatch_command"]


def test_declared_change_provider_without_a_declared_grant_keeps_the_envelope_unchanged() -> None:
    calls: list[dict[str, Any]] = []
    provider = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: calls.append(change) or {"disposition": "COMMITTED"}}
    )
    provider(
        {"change": {"contractId": "provider-binding-change.v1"}},
        _Context({"changeKind": "provider-binding", "payloadPath": "change"}),
    )
    assert calls == [{
        "contractId": "declared-change.v1",
        "changeKind": "provider-binding",
        "payload": {"contractId": "provider-binding-change.v1"},
    }]
    assert set(calls[0]) == {"contractId", "changeKind", "payload"}


def test_declared_change_provider_refuses_a_malformed_declared_grant() -> None:
    configured = create_declared_change_provider(
        {"executeDeclaredChange": lambda change, options=None: {"disposition": "COMMITTED"}}
    )
    input_value = {"change": {"contractId": "provider-binding-change.v1"}}
    for malformed in ([], "analysis.dungeon_dispatch_command", [7], None):
        with pytest.raises(RuntimeError, match="DECLARED_CHANGE_GRANT_TARGET_INVALID"):
            configured(input_value, _Context({
                "changeKind": "provider-binding",
                "payloadPath": "change",
                "grantExecuteOn": malformed,
            }))
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_GRANT_TARGET_INVALID"):
        configured(input_value, _Context({
            "changeKind": "provider-binding",
            "payloadPath": "change",
            "grantExecuteOnPath": "provisioning.grants",
        }))


def test_runner_refuses_an_unknown_mode_and_a_malformed_envelope_before_connecting() -> None:
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_RUNNER_MODE_INVALID"):
        create_declared_change_runner(mode="mutate")
    runner = create_declared_change_runner(mode="preflight")
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_ENVELOPE_INVALID"):
        runner({"changeKind": "provider-binding", "payload": {}})
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_ENVELOPE_INVALID"):
        runner({"contractId": "declared-change.v1", "changeKind": "", "payload": {}})
    with pytest.raises(RuntimeError, match="DECLARED_CHANGE_ENVELOPE_INVALID"):
        runner({"contractId": "declared-change.v1", "changeKind": "provider-binding", "payload": []})


def test_registry_declares_and_resolves_the_declared_change_provider() -> None:
    registry = json.loads(
        (REPOSITORY_ROOT / "kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json")
        .read_text(encoding="utf-8")
    )
    entry = next(
        candidate for candidate in registry["schedulerProviders"]
        if candidate["providerProfileId"] == "sda-declared-change-graph-provider.v1"
    )
    assert entry == {
        "providerProfileId": "sda-declared-change-graph-provider.v1",
        "effectClassification": "effect",
        "providerModule": "adapters/semantic_execution_graph_declared_change_provider.py",
        "providerExport": "create_declared_change_provider",
        "factory": True,
    }
    providers = resolve_scheduler_providers(REPOSITORY_ROOT, {"sdaRoot": str(REPOSITORY_ROOT)})
    assert callable(providers["sda-declared-change-graph-provider.v1"])


def test_runner_receipt_names_grants_only_when_provisioned(monkeypatch: pytest.MonkeyPatch) -> None:
    from scenario_kernel.kernel.bootstrap import declared_change_runner as runner_module

    class _Cursor:
        def execute(self, statement: str, *parameters: Any) -> None:
            pass

        def nextset(self) -> bool:
            return False

    class _Connection:
        def __init__(self) -> None:
            self.committed = False

        def cursor(self) -> _Cursor:
            return _Cursor()

        def commit(self) -> None:
            self.committed = True

        def rollback(self) -> None:
            pass

        def close(self) -> None:
            pass

    connection = _Connection()
    monkeypatch.setattr(runner_module, "connection_string", lambda _configuration: "declared-change-runner-test")
    monkeypatch.setattr(runner_module, "create_database_connect_boundary", lambda **_kwargs: (lambda: connection))
    monkeypatch.setattr(
        runner_module,
        "_open_change_session",
        lambda *_args, **_kwargs: (SimpleNamespace(pinned={"estate_model_pk": 7}), {}, SimpleNamespace()),
    )
    monkeypatch.setattr(runner_module, "counting_query", lambda _session, _evidence: (lambda *_args, **_kwargs: {}))
    monkeypatch.setattr(runner_module, "create_data_access", lambda **_kwargs: SimpleNamespace(read=lambda *_args, **_kwargs: {}))
    plan = SimpleNamespace(
        entry={"changeId": "install-provider-binding-change"},
        kind={"changeKind": "provider-binding"},
        authority_digest="sha256:" + "0" * 64,
        parameters_digest="sha256:" + "1" * 64,
        admission_result={"disposition": "ADMITTED"},
    )
    monkeypatch.setattr(runner_module, "resolve_change_in_transaction", lambda **_kwargs: (plan, "7"))
    grants = [{"object": "analysis.dungeon_dispatch_command", "objectId": 123, "type": "P", "grantee": "sidefx_reader"}]
    provisioned = {
        "changeId": "install-provider-binding-change",
        "changeKind": "provider-binding",
        "authorityDigest": "sha256:" + "0" * 64,
        "guardsRestored": 1,
        "recordsets": [[{"disposition": "INSTALLED"}]],
        "grants": grants,
    }
    monkeypatch.setattr(runner_module, "execute_prepared_change", lambda _plan, _transaction: provisioned)

    runner = create_declared_change_runner(mode="install")
    # The envelope carries grantExecuteOn: it must pass the runner's own
    # pre-connection envelope check and reach the executor unchanged.
    envelope = {
        "contractId": "declared-change.v1",
        "changeKind": "provider-binding",
        "payload": {"contractId": "provider-binding-change.v1"},
        "grantExecuteOn": ["analysis.dungeon_dispatch_command"],
    }
    receipt = runner(envelope)
    assert receipt["disposition"] == "COMMITTED"
    assert receipt["before"] == {"disposition": "ADMITTED"}
    assert receipt["grants"] == grants
    assert connection.committed is True

    # Without a provisioned grant the receipt keeps exactly its existing members.
    unchanged = {name: value for name, value in provisioned.items() if name != "grants"}
    monkeypatch.setattr(runner_module, "execute_prepared_change", lambda _plan, _transaction: unchanged)
    receipt = runner(envelope)
    assert "grants" not in receipt
