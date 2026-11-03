"""Canonical graph host invariance: one declaration, one digest, every host.

The shared vector `conformance/execution-graph/canonical-graph-host-invariance.v1.json`
drives the Python boot itself (`execute_database_command`) rather than the
compiler alone: the stub capability-authority read returns each fixture's
`sources` as `graph_source`, the command operation row declares the compile-only
stop (`stopWhen.stateMember = canonicalGraph`), and the compile port runs the
real `compile_semantic_execution_graph` provider. Each host environment is set
with `monkeypatch.setenv`; the host runs are sequential. Host facts are
realization inputs, so no host value may enter the canonical bytes.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Callable, Mapping
from pathlib import Path
from typing import Any, cast

import pytest

from scenario_kernel.adapters.semantic_execution_graph_compilation_provider import (
    compile_semantic_execution_graph,
)
from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap.command_carrier import execute_database_command
from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence

from .repository_paths import REPOSITORY_ROOT, declared_cli_invocation_contract

_VECTOR_PATH = REPOSITORY_ROOT / "conformance" / "execution-graph" / "canonical-graph-host-invariance.v1.json"
_VECTOR: dict[str, Any] = json.loads(_VECTOR_PATH.read_text(encoding="utf-8"))
_HOSTS: dict[str, Mapping[str, Any]] = {str(host["hostId"]): host for host in _VECTOR["hostEnvironments"]}
_HOST_ORDER = ("alpha", "beta", "redirected")

_SESSION_IDENTITY: dict[str, Any] = {
    "snapshotId": "snapshot:conformance",
    "projectionDigest": "sha256:" + ("0" * 64),
    "viewDefinitionDigest": "sha256:" + ("1" * 64),
}


def _vector(vector_id: str) -> Mapping[str, Any]:
    for vector in _VECTOR["vectors"]:
        if isinstance(vector, Mapping) and vector.get("vectorId") == vector_id:
            return vector
    raise AssertionError("VECTOR_NOT_FOUND:" + vector_id)


def _fixture(fixture_ref: str) -> dict[str, Any]:
    document = json.loads((REPOSITORY_ROOT / fixture_ref).read_text(encoding="utf-8"))
    return cast(dict[str, Any], document)


# The estate declares a graph source in either shape: the flat shape
# (top-level capabilityId/rootScenarioId) or the capability-shaped object
# (`capability` object plus top-level scenarios) the compilation provider's
# duck-typed fast path recognises. These accessors read both.
def _capability_id(sources: Mapping[str, Any]) -> str:
    capability = sources.get("capability")
    return str(capability["capabilityId"]) if isinstance(capability, Mapping) else str(sources["capabilityId"])


def _root_scenario_id(sources: Mapping[str, Any]) -> str:
    capability = sources.get("capability")
    return str(capability["rootScenarioId"]) if isinstance(capability, Mapping) else str(sources["rootScenarioId"])


def _operations() -> dict[str, Any]:
    return {
        "operations": {
            "compile": {
                "object": "capability",
                "verb": "compile",
                "subject": True,
                "execution": "invocation",
                "subjectField": "capabilityId",
                "input": "optional",
                "inputType": True,
                "stopWhen": {"stateMember": "canonicalGraph"},
            }
        },
        "defaultView": "meaning",
        "defaultFormat": "text",
    }


def _data_access(fixture: Mapping[str, Any]) -> DataAccess:
    sources = cast(Mapping[str, Any], fixture["sources"])

    def read(read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None) -> object:
        if read_id == "execution-delivery":
            return {
                "recordsets": [
                    [{
                        "configuration": json.dumps({
                            "capabilityId": "run-declared-graph",
                            "requestExpression": "request",
                            "resultExpression": "result",
                        }),
                        "provider_id": "test-provider",
                    }],
                    [{"default_target": "test-target"}],
                ],
                **_SESSION_IDENTITY,
            }
        if read_id == "capability-authority":
            return {
                "recordsets": [[{
                    "scenario_id": _root_scenario_id(sources),
                    "graph_source": json.dumps(sources),
                }]],
                **_SESSION_IDENTITY,
            }
        return {"recordsets": [[]], **_SESSION_IDENTITY}

    return DataAccess(authority={}, read=read)


def _run_declared_compile(
    fixture: Mapping[str, Any],
    environment: Mapping[str, str],
    monkeypatch: pytest.MonkeyPatch,
    invocation_input: Mapping[str, Any] | None = None,
) -> tuple[dict[str, Any], dict[str, Any]]:
    for name, value in environment.items():
        monkeypatch.setenv(name, value)
    captured: dict[str, Any] = {}

    def resolve_compile_mechanic(
        binding: Mapping[str, Any], sda_root: Path, *, invocation: str = "configuration"
    ) -> Callable[..., object]:
        def compile_mechanic(configuration: object, state: object, port_context: object) -> object:
            compiled = compile_semantic_execution_graph(configuration, state)
            captured["compiled"] = compiled
            return compiled

        return compile_mechanic

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve_compile_mechanic)
    sources = cast(Mapping[str, Any], fixture["sources"])
    result = execute_database_command(
        {
            "deliveryType": "sfx-command-delivery.v1",
            "operation": "capability compile",
            "request": {
                "object": "capability",
                "verb": "compile",
                "subject": _capability_id(sources),
                **({} if invocation_input is None else {
                    "input": dict(invocation_input), "inputType": "json"
                }),
            },
        },
        sda_root=REPOSITORY_ROOT,
        data_access=_data_access(fixture),
        session_evidence=ReadSessionEvidence(),
        read_query=lambda statement, options=None: {},
        command_operations=_operations(),
        cli_invocation_contract=declared_cli_invocation_contract(),
    )
    return result, captured


def _canonical_digest(result: Mapping[str, Any]) -> str:
    outcome = cast(Mapping[str, Any], result["outcome"])
    captured = cast(Mapping[str, Any], outcome["result"])
    return cast(str, captured["canonicalGraphDigest"])


def _canonical_graph(captured: Mapping[str, Any]) -> Mapping[str, Any]:
    compiled = cast(Mapping[str, Any], captured["compiled"])
    return cast(Mapping[str, Any], compiled["canonicalGraph"])


def _run_host_locator(host_id: str, monkeypatch: pytest.MonkeyPatch) -> tuple[str, Mapping[str, Any]]:
    vector = _vector("declared-locator-one-digest")
    fixture = _fixture(str(_VECTOR["fixtureRefs"][str(vector["fixture"])]))
    result, captured = _run_declared_compile(fixture, _HOSTS[host_id]["environment"], monkeypatch)
    return _canonical_digest(result), _canonical_graph(captured)


def test_declared_locator_compiles_to_one_digest_on_every_host(monkeypatch: pytest.MonkeyPatch) -> None:
    expected = str(_vector("declared-locator-one-digest")["outcome"]["canonicalGraphDigest"])
    digests = {host_id: _run_host_locator(host_id, monkeypatch)[0] for host_id in _HOST_ORDER}
    assert digests == {host_id: expected for host_id in _HOST_ORDER}


@pytest.mark.parametrize("host_id", _HOST_ORDER)
def test_canonical_graph_carries_the_declared_locators_verbatim(
    host_id: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    vector = _vector("declared-locator-one-digest")
    outcome = cast(Mapping[str, Any], vector["outcome"])
    declared = cast(Mapping[str, Any], outcome["declaredLocatorsPreserved"])
    digest, graph = _run_host_locator(host_id, monkeypatch)

    assert digest == outcome["canonicalGraphDigest"]
    assert len(cast(list[Any], graph["cells"])) == outcome["cellCount"]
    assert len(cast(list[Any], graph["edges"])) == outcome["edgeCount"]
    assert cast(Mapping[str, Any], graph["authority"])["authorityDigest"] == outcome["authorityDigest"]

    for cell_id in cast(list[str], declared["cellIds"]):
        cell = next(cell for cell in cast(list[Mapping[str, Any]], graph["cells"]) if cell["cellId"] == cell_id)
        execution = cast(Mapping[str, Any], cell["execution"])
        binding = cast(Mapping[str, Any], execution["configuration"])["binding"]
        configuration = cast(Mapping[str, Any], cast(Mapping[str, Any], binding)["configuration"])
        assert configuration["storeLocator"] == declared["storeLocator"]
        assert [
            authority["storeLocator"]
            for authority in cast(list[Mapping[str, Any]], configuration["credentialAuthorities"])
        ] == declared["credentialAuthorities[].storeLocator"]

    canonical_bytes = json.dumps(graph, ensure_ascii=False)
    host = _HOSTS[host_id]
    for host_value in cast(Mapping[str, str], host["environment"]).values():
        assert host_value not in canonical_bytes
    for binding_value in cast(
        Mapping[str, str], cast(Mapping[str, Any], host["bootConfiguration"])["credentialVaultLocatorBindings"]
    ).values():
        assert binding_value not in canonical_bytes


@pytest.mark.parametrize("host_id", _HOST_ORDER)
def test_entity_order_is_host_independent(host_id: str, monkeypatch: pytest.MonkeyPatch) -> None:
    vector = _vector("entity-order-is-host-independent")
    outcome = cast(Mapping[str, Any], vector["outcome"])
    digest, graph = _run_host_locator(host_id, monkeypatch)

    assert digest == str(_vector("declared-locator-one-digest")["outcome"]["canonicalGraphDigest"])
    assert [cell["cellId"] for cell in cast(list[Mapping[str, Any]], graph["cells"])] == outcome["cellOrder"]
    assert [edge["edgeId"] for edge in cast(list[Mapping[str, Any]], graph["edges"])] == outcome["edgeOrder"]


def test_string_arrays_are_ordinal(monkeypatch: pytest.MonkeyPatch) -> None:
    vector = _vector("string-arrays-are-ordinal")
    outcome = cast(Mapping[str, Any], vector["outcome"])
    fixture = _fixture(str(_VECTOR["fixtureRefs"][str(vector["fixture"])]))
    result, captured = _run_declared_compile(fixture, _HOSTS["alpha"]["environment"], monkeypatch)
    graph = _canonical_graph(captured)

    assert _canonical_digest(result) == outcome["canonicalGraphDigest"]
    assert len(cast(list[Any], graph["cells"])) == outcome["cellCount"]
    assert len(cast(list[Any], graph["edges"])) == outcome["edgeCount"]
    mechanic = next(
        cell for cell in cast(list[Mapping[str, Any]], graph["cells"])
        if cell["cellId"] == "cell:mechanic:root.exchange"
    )
    assert cast(Mapping[str, Any], mechanic["outcome"])["variants"] == outcome["variantOrder"]


# U12 (authorityDigest hardening): the capability-shaped graph source is the
# compilation provider's duck-typed fast path, and the command carrier threads
# the invocation input through it as a sibling `input` member. The invocation
# input is execution input, never authority: both inputs must compile to one
# authorityDigest and one canonicalGraphDigest through the boot's declared
# compile-only stop.
def test_capability_shaped_source_forgets_the_invocation_input(monkeypatch: pytest.MonkeyPatch) -> None:
    vector = _vector("capability-shaped-source-forgets-the-invocation-input")
    outcome = cast(Mapping[str, Any], vector["outcome"])
    fixture = _fixture(str(_VECTOR["fixtureRefs"][str(vector["fixture"])]))
    host = _HOSTS[str(cast(list[str], vector["hosts"])[0])]
    observations: list[dict[str, Any]] = []

    for invocation_input in cast(list[Mapping[str, Any]], vector["invocationInputs"]):
        result, captured = _run_declared_compile(
            fixture, cast(Mapping[str, str], host["environment"]), monkeypatch, invocation_input
        )
        compiled = cast(Mapping[str, Any], captured["compiled"])
        assert compiled["input"] == dict(invocation_input)
        graph = _canonical_graph(captured)
        observations.append({
            "authorityDigest": cast(Mapping[str, Any], graph["authority"])["authorityDigest"],
            "canonicalGraphDigest": _canonical_digest(result),
        })

    assert observations == [
        {"authorityDigest": outcome["authorityDigest"], "canonicalGraphDigest": outcome["canonicalGraphDigest"]}
        for _ in vector["invocationInputs"]
    ]
    assert len(observations) == 2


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


def _input_contract_fixture() -> dict[str, Any]:
    fixture = _fixture(str(_VECTOR["fixtureRefs"]["capabilityShaped"]))
    sources = copy.deepcopy(fixture["sources"])
    interface = sources.setdefault("interfaceAuthority", {})
    interface["interfaces"] = [{
        "interfaceId": "hello-cli",
        "kind": "cli",
        "configuration": {"input": {"type": "text", "contract": _INPUT_CONTRACT, "path": "payload.name"}},
    }]
    sources["contractAuthorities"] = {"contracts": {_INPUT_CONTRACT: {
        "schema": _INPUT_SCHEMA,
        "schemaId": _INPUT_SCHEMA["$id"],
    }}}
    return {**fixture, "sources": sources}


def test_compile_only_does_not_admit_the_invocation_input(monkeypatch: pytest.MonkeyPatch) -> None:
    vector = _vector("capability-shaped-source-forgets-the-invocation-input")
    fixture = _input_contract_fixture()
    host = _HOSTS[str(cast(list[str], vector["hosts"])[0])]
    environment = cast(Mapping[str, str], host["environment"])
    reference, _ = _run_declared_compile(fixture, environment, monkeypatch)
    expected_digest = _canonical_digest(reference)

    for invocation_input in ({}, {"nome": "Sidney"}, {"name": "Sidney"}):
        result, captured = _run_declared_compile(fixture, environment, monkeypatch, invocation_input)
        assert _canonical_digest(result) == expected_digest
        assert cast(Mapping[str, Any], captured["compiled"])["input"] == invocation_input
