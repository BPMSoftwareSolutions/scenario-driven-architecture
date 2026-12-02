"""The declared command surface on the Python carrier.

Every operation the kernel's declared vocabulary offers admits its declared
command form, and every refusal is the operation's specific declared code. A
declared command never collapses to DATABASE_COMMAND_REJECTED because a carrier
did not honor a declared option form (the observation's `formats: true`) or did
not serve the declared reader's request contract (the live circuit's testimony
and plan).
"""

from __future__ import annotations

import copy
import json
from typing import Any, Mapping

import pytest

from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap.command_carrier import (
    execute_database_command,
)
from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract


def _envelope(operation: str, request: Mapping[str, Any]) -> dict[str, Any]:
    return {"deliveryType": "sfx-command-delivery.v1", "operation": operation, "request": dict(request)}


# The declared compile-only stop (D4): the stop is data on the operation row
# (`stopWhen.stateMember`), interpreted by the carrier's stop_when seam. No
# request member, flag or verb branch decides it.

_CANONICAL_GRAPH: dict[str, Any] = {"graphId": "graph:say-hello-world", "cells": [], "edges": []}
_CANONICAL_DIGEST = "sha256:" + ("a" * 64)
_SESSION_IDENTITY: dict[str, Any] = {
    "snapshotId": "snapshot:conformance",
    "projectionDigest": "sha256:" + ("0" * 64),
    "viewDefinitionDigest": "sha256:" + ("1" * 64),
}
_DECLARED_GRAPH_SOURCE: dict[str, Any] = {
    "executionAuthorities": [{"owningScenarioId": "say-hello-world", "operations": [
        {"kind": "invoke-port", "portId": "compile"},
        {"kind": "invoke-port", "portId": "execute"},
    ]}],
    "interfaceAuthority": {"portBindings": [
        {"portId": "compile", "configuration": {"platformCapabilityId": "test-compile"}},
        {"portId": "execute", "configuration": {"platformCapabilityId": "test-execute"}},
    ]},
}


def _compile_operations(stop_when: str | None = "canonicalGraph") -> dict[str, Any]:
    row: dict[str, Any] = {
        "object": "capability", "verb": "compile", "subject": True,
        "execution": "invocation", "subjectField": "capabilityId",
        "input": "optional", "inputType": True,
    }
    if stop_when is not None:
        row["stopWhen"] = {"stateMember": stop_when}
    return {"operations": {"compile": row}, "defaultView": "meaning", "defaultFormat": "text"}


def _declared_graph_data_access(graph_source: Mapping[str, Any] | None = None) -> DataAccess:
    source = _DECLARED_GRAPH_SOURCE if graph_source is None else graph_source

    def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        if read_id == "execution-delivery":
            return {
                "recordsets": [
                    [{"configuration": json.dumps({"capabilityId": "run-declared-graph",
                                                   "requestExpression": "request",
                                                   "resultExpression": "result"}),
                      "provider_id": "test-provider"}],
                    [{"default_target": "test-target"}],
                ],
                **_SESSION_IDENTITY,
            }
        if read_id == "capability-authority":
            return {
                "recordsets": [[{"scenario_id": "say-hello-world",
                                 "graph_source": json.dumps(source)}]],
                **_SESSION_IDENTITY,
            }
        return {"recordsets": [[]], **_SESSION_IDENTITY}

    return DataAccess(authority={}, read=read)


def _unused_provider() -> None:
    return None


def _run_declared_compile(
    monkeypatch: pytest.MonkeyPatch,
    stop_when: str | None,
    invocation_input: Mapping[str, Any] | None = None,
    graph_source: Mapping[str, Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    executed: dict[str, Any] = {"later": False}

    def resolve_mechanic(
        binding: Mapping[str, Any], sda_root: object, *, invocation: str = "configuration"
    ) -> object:
        def compile_mechanic(configuration: object, state: object, port_context: object) -> object:
            executed["input"] = (
                copy.deepcopy(state.get("input")) if isinstance(state, Mapping) else None
            )
            return {
                **(state if isinstance(state, Mapping) else {}),
                "canonicalGraph": copy.deepcopy(_CANONICAL_GRAPH),
                "canonicalGraphDigest": _CANONICAL_DIGEST,
            }

        def execute_mechanic(configuration: object, state: object, port_context: object) -> object:
            executed["later"] = True
            return {**(state if isinstance(state, Mapping) else {}), "executed": "ran"}

        return compile_mechanic if binding.get("portId") == "compile" else execute_mechanic

    def scheduler_providers(sda_root: object, host: Mapping[str, Any]) -> dict[str, Any]:
        return {"test-provider": _unused_provider}

    def read_query(statement: str, options: Mapping[str, object] | None = None) -> dict[str, object]:
        return {}

    request: dict[str, Any] = {"object": "capability", "verb": "compile", "subject": "say-hello-world"}
    if invocation_input is not None:
        request["input"] = dict(invocation_input)
        request["inputType"] = "json"
    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve_mechanic)
    monkeypatch.setattr(declared_operation_carrier, "resolve_scheduler_providers", scheduler_providers)
    result = execute_database_command(
        _envelope("capability compile", request),
        sda_root=REPOSITORY_ROOT,
        data_access=_declared_graph_data_access(graph_source),
        session_evidence=ReadSessionEvidence(),
        read_query=read_query,
        command_operations=_compile_operations(stop_when),
        cli_invocation_contract=declared_cli_invocation_contract(),
    )
    return result, executed


def test_declared_stop_returns_the_captured_graph_and_runs_no_later_operation(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    result, executed = _run_declared_compile(monkeypatch, "canonicalGraph")
    assert executed["later"] is False
    assert result["disposition"] == "terminated"
    outcome = result["outcome"]
    assert outcome["capabilityId"] == "say-hello-world"
    assert outcome["scenarioId"] == "say-hello-world"
    compiled = outcome["result"]
    assert compiled["observationType"] == "execution-graph-captured.v1"
    assert compiled["graphId"] == "graph:say-hello-world"
    assert compiled["canonicalGraphDigest"] == _CANONICAL_DIGEST
    assert compiled["cells"] == []
    assert compiled["edges"] == []
    assert "cellTestimony" not in compiled
    assert outcome["evidence"] == {}


def test_operation_without_a_declared_stop_executes_fully(monkeypatch: pytest.MonkeyPatch) -> None:
    result, executed = _run_declared_compile(monkeypatch, None)
    assert executed["later"] is True
    outcome = result["outcome"]
    assert outcome["result"]["executed"] == "ran"
    assert outcome["result"]["canonicalGraph"]["graphId"] == "graph:say-hello-world"
    assert outcome["evidence"]["authoritySource"] == "DATABASE"


# U13b (compile-only must not admit invocation input): the U13 binding and
# admission gate execution, never compilation. A declared input contract that
# refuses an empty or wrong-shaped document still compiles the same circuit
# through the declared compile-only stop, and threads the parsed value verbatim
# (the declared mapping is not applied): the compiled graph and its digest are a
# function of the declared sources, never the invocation input (U12).
_INPUT_CONTRACT = "hello-world-request.v1"
_INPUT_SCHEMA: dict[str, Any] = {
    "$id": "https://schemas.example/hello-world-request.v1.schema.json",
    "type": "object",
    "required": ["contractId", "payload"],
    "additionalProperties": False,
    "properties": {
        "contractId": {"const": _INPUT_CONTRACT},
        "payload": {
            "type": "object",
            "required": ["name"],
            "additionalProperties": False,
            "properties": {"name": {"type": "string", "minLength": 1}},
        },
    },
}
_INPUT_CONTRACT_GRAPH_SOURCE: dict[str, Any] = {
    **_DECLARED_GRAPH_SOURCE,
    "interfaceAuthority": {
        **_DECLARED_GRAPH_SOURCE["interfaceAuthority"],
        "interfaces": [{
            "kind": "cli",
            "configuration": {
                "input": {"type": "text", "contract": _INPUT_CONTRACT, "path": "payload.name"}
            },
        }],
    },
    "contractAuthorities": {
        "contracts": {
            _INPUT_CONTRACT: {"schema": _INPUT_SCHEMA, "schemaId": _INPUT_SCHEMA["$id"]},
        }
    },
}


def test_compile_only_does_not_bind_or_admit_the_invocation_input(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    for invocation_input in ({}, {"name": "Sidney"}, {"nome": "Sidney"}):
        result, executed = _run_declared_compile(
            monkeypatch, "canonicalGraph", invocation_input, _INPUT_CONTRACT_GRAPH_SOURCE
        )
        assert executed["later"] is False
        assert executed["input"] == invocation_input
        outcome = result["outcome"]
        assert outcome["result"]["observationType"] == "execution-graph-captured.v1"
        assert outcome["result"]["canonicalGraphDigest"] == _CANONICAL_DIGEST


def test_execution_without_the_stop_still_binds_or_refuses_the_input(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from scenario_kernel.kernel.bootstrap.invocation_boot import CapabilityInputError

    result, executed = _run_declared_compile(
        monkeypatch, None, {"name": "Sidney"}, _INPUT_CONTRACT_GRAPH_SOURCE
    )
    assert executed["later"] is True
    assert executed["input"] == {"contractId": _INPUT_CONTRACT, "payload": {"name": "Sidney"}}
    assert result["outcome"]["result"]["executed"] == "ran"
    with pytest.raises(CapabilityInputError) as error:
        _run_declared_compile(monkeypatch, None, {"nome": "Sidney"}, _INPUT_CONTRACT_GRAPH_SOURCE)
    assert error.value.args[0].startswith("CAPABILITY_INPUT_JSON_REJECTED")


