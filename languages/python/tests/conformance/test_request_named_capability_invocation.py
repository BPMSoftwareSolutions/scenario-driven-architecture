"""The request-named capability invocation corpus
(conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json)
is the specification for the Python request-named provider: every declared
refusal vector raises the exact declared code before any authority read, and
every declared scenario-output vector resolves through ``scenario_output``. The
same file drives the C# and Node bindings.
"""

from __future__ import annotations

import copy
import json
from collections.abc import Mapping
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.mechanic_registry import resolve_platform_mechanic, resolve_scheduler_providers
from scenario_kernel.platform.request_named_capability_invocation_provider import (
    create_request_named_capability_invocation_provider,
    invoke_request_named_capability,
    scenario_output,
)

REPOSITORY_ROOT = Path(__file__).resolve().parents[4]
CORPUS = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json")
    .read_text(encoding="utf-8")
)
OBSERVATION_CORPUS = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/nested-capability-observation/nested-invocation.v1.json")
    .read_text(encoding="utf-8")
)
REFUSAL_VECTORS = [vector for vector in CORPUS["vectors"] if vector["family"] == "refuse"]
OUTPUT_VECTORS = [vector for vector in CORPUS["vectors"] if vector["family"] == "scenario-output"]


def _fake_data_access(selections: list[dict[str, Any]]) -> DataAccess:
    graph_source = {
        "executionAuthorities": [{"owningScenarioId": "child", "operations": []}],
        "interfaceAuthority": {"portBindings": []},
    }

    def read(read_id: str, input_value: object, options: object) -> dict[str, Any]:
        if read_id == "capability-authority":
            selections.append(dict(input_value) if isinstance(input_value, dict) else {})
            return {"recordsets": [[{"scenario_id": "child", "graph_source": json.dumps(graph_source)}]]}
        return {"recordsets": [[]]}

    return DataAccess(authority={"reads": []}, read=read)


def test_corpus_counts_match_the_declared_vectors() -> None:
    counts = CORPUS["counts"]
    assert counts["total"] == len(CORPUS["vectors"])
    for family in ("refuse", "scenario-output"):
        assert counts[family] == len([vector for vector in CORPUS["vectors"] if vector["family"] == family])


@pytest.mark.parametrize("vector", REFUSAL_VECTORS, ids=lambda vector: vector["vectorId"])
def test_refusal_vector_raises_the_declared_code(vector: dict[str, Any]) -> None:
    host = {"invocationChain": tuple(vector.get("invocationChain") or ())}
    with pytest.raises(RuntimeError) as refusal:
        invoke_request_named_capability(vector["configuration"], vector["input"], host)
    assert str(refusal.value) == vector["expectedCode"]


@pytest.mark.parametrize("vector", OUTPUT_VECTORS, ids=lambda vector: vector["vectorId"])
def test_scenario_output_vector_resolves_the_declared_output(vector: dict[str, Any]) -> None:
    assert scenario_output(vector["outcome"]) == vector["expectedOutput"]


def test_direct_entry_binds_the_declared_envelope_and_threads_selection() -> None:
    selections: list[dict[str, Any]] = []
    host = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": _fake_data_access(selections), "invocationChain": ()}
    envelope = invoke_request_named_capability(
        CORPUS["configuration"],
        {"capabilityId": "child", "input": {"greeting": "hello"}, "namespace": "ns", "scenario": "sc"},
        host,
    )
    assert envelope == {
        "capabilityId": "child",
        "disposition": "terminated",
        "result": {"greeting": "hello"},
    }
    assert selections[0]["capabilityId"] == "child"
    assert selections[0]["scenarioId"] == "sc"
    assert selections[0]["namespaceId"] == "ns"


def test_direct_entry_binds_the_envelope_at_the_declared_dotted_paths() -> None:
    selections: list[dict[str, Any]] = []
    configuration = {
        **CORPUS["configuration"],
        "capabilityIdPath": "envelope.capabilityId",
        "resultPath": "envelope.result",
    }
    host = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": _fake_data_access(selections), "invocationChain": ()}
    envelope = invoke_request_named_capability(
        configuration, {"envelope": {"capabilityId": "child"}, "input": {"greeting": "hello"}}, host
    )
    assert envelope == {
        "envelope": {"capabilityId": "child", "result": {"greeting": "hello"}},
        "disposition": "terminated",
    }


def test_scheduler_factory_returns_the_outcome_value_shape() -> None:
    selections: list[dict[str, Any]] = []
    host = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": _fake_data_access(selections), "invocationChain": ()}
    provider = create_request_named_capability_invocation_provider(host)
    carrier = {"capabilityId": "child", "input": {"greeting": "hello"}}
    outcome = provider(carrier, {
        "configuration": {
            "binding": {
                "portId": "sda-cli-invoke-port",
                "platformCapabilityId": "sda-node-consumer-runtime.v1",
                "configuration": CORPUS["configuration"],
            }
        }
    })
    assert outcome == {
        "outcomeValue": {
            "capabilityId": "child",
            "disposition": "terminated",
            "result": {"greeting": "hello"},
        }
    }
    assert carrier == {"capabilityId": "child", "input": {"greeting": "hello"}}


def _assert_observed_admission(observed: list[dict[str, Any]], vector: dict[str, Any]) -> None:
    assert len(observed) == 1
    admission = observed[0]
    for member in OBSERVATION_CORPUS["requiredAdmissionEventFields"]:
        assert member in admission, member
    for member in ("observationType", "capabilityId", "namespaceId", "scenarioId",
                   "rootExecutionId", "parentRootExecutionId", "invokingCellId", "invokingCellExecutionId"):
        assert admission[member] == vector["expected"][member], member
    assert isinstance(admission["observedAt"], str) and admission["observedAt"]


def test_nested_admission_publishes_the_declared_child_identity_and_mints_its_root() -> None:
    vector = next(item for item in OBSERVATION_CORPUS["vectors"]
                  if item["vectorId"] == "admission-carries-child-identity-and-parent-cell-linkage")
    observed: list[dict[str, Any]] = []
    selections: list[dict[str, Any]] = []
    host = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": _fake_data_access(selections),
            "invocationChain": (), "onObservation": observed.append}
    provider = create_request_named_capability_invocation_provider(host)
    provider(
        {"capabilityId": vector["nested"]["capabilityId"], "namespace": vector["nested"]["namespaceId"],
         "scenario": vector["nested"]["scenarioId"], "input": {"greeting": "hello"}},
        {"configuration": {"binding": {"configuration": CORPUS["configuration"]}},
         "graphId": "graph:parent-capability",
         "cellId": vector["invoking"]["cellId"],
         "cellExecutionId": vector["invoking"]["cellExecutionId"],
         "rootExecutionId": vector["invoking"]["rootExecutionId"]},
    )
    _assert_observed_admission(observed, vector)


def test_repeated_invocations_of_one_graph_mint_distinct_child_roots() -> None:
    vector = next(item for item in OBSERVATION_CORPUS["vectors"]
                  if item["vectorId"] == "repeated-invocations-mint-distinct-child-roots")
    roots = []
    for invoking in vector["invoking"]:
        observed: list[dict[str, Any]] = []
        selections: list[dict[str, Any]] = []
        host = {"sdaRoot": REPOSITORY_ROOT, "dataAccess": _fake_data_access(selections),
                "invocationChain": (), "onObservation": observed.append}
        provider = create_request_named_capability_invocation_provider(host)
        provider(
            {"capabilityId": vector["nested"]["capabilityId"], "input": {}},
            {"configuration": {"binding": {"configuration": CORPUS["configuration"]}},
             "graphId": "graph:parent-capability",
             "cellId": invoking["cellId"],
             "cellExecutionId": invoking["cellExecutionId"],
             "rootExecutionId": invoking["rootExecutionId"]},
        )
        roots.append(observed[0]["rootExecutionId"])
    assert roots == vector["expectedRoots"]


# The nested child boot executes under the provider's own pinned session: the
# child's declared outcome resolution emits its return fact at the child root,
# never the parent root, and a no-cell child carries the child's own captured
# run default root.

_SESSION_IDENTITY: dict[str, Any] = {
    "snapshotId": "snapshot:conformance",
    "projectionDigest": "sha256:" + ("0" * 64),
    "viewDefinitionDigest": "sha256:" + ("1" * 64),
}
_CHILD_GRAPH: dict[str, Any] = {
    "graphId": "graph:child-capability",
    "cells": [],
    "edges": [],
}
_CHILD_DIGEST = "sha256:" + ("a" * 64)
_CHILD_GRAPH_SOURCE: dict[str, Any] = {
    "executionAuthorities": [
        {
            "owningScenarioId": "child",
            "operations": [{"kind": "invoke-port", "portId": "compile"}],
        }
    ],
    "interfaceAuthority": {
        "portBindings": [
            {"portId": "compile", "configuration": {"platformCapabilityId": "test-compile"}}
        ]
    },
}


def _child_boot_data_access() -> DataAccess:
    def read(
        read_id: str, input_value: object = None, options: Mapping[str, Any] | None = None
    ) -> object:
        if read_id == "execution-delivery":
            return {
                "recordsets": [
                    [
                        {
                            "configuration": json.dumps(
                                {
                                    "capabilityId": "run-declared-graph",
                                    "requestExpression": "request",
                                    "resultExpression": "result",
                                }
                            ),
                            "provider_id": "test-provider",
                        }
                    ],
                    [{"default_target": "test-target"}],
                ],
                **_SESSION_IDENTITY,
            }
        if read_id == "capability-authority":
            return {
                "recordsets": [
                    [{"scenario_id": "child", "graph_source": json.dumps(_CHILD_GRAPH_SOURCE)}]
                ],
                **_SESSION_IDENTITY,
            }
        return {"recordsets": [[]], **_SESSION_IDENTITY}

    return DataAccess(authority={}, read=read)


def _child_boot_host(observed: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "sdaRoot": REPOSITORY_ROOT,
        "readQuery": lambda statement, options=None: {},
        "dataAccess": _child_boot_data_access(),
        "sessionEvidence": ReadSessionEvidence(),
        "invocationChain": (),
        "onObservation": observed.append,
    }


def _monkeypatch_child_compile(monkeypatch: pytest.MonkeyPatch) -> None:
    def resolve_mechanic(
        binding: Mapping[str, Any], sda_root: object, *, invocation: str = "configuration"
    ) -> Any:
        def compile_mechanic(configuration: object, state: object, port_context: object) -> object:
            return {
                **(state if isinstance(state, Mapping) else {}),
                "canonicalGraph": copy.deepcopy(_CHILD_GRAPH),
                "canonicalGraphDigest": _CHILD_DIGEST,
            }

        return compile_mechanic

    def scheduler_providers(sda_root: object, host: Mapping[str, Any]) -> dict[str, Any]:
        return {}

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve_mechanic)
    monkeypatch.setattr(
        declared_operation_carrier, "resolve_scheduler_providers", scheduler_providers
    )


def test_a_nested_child_boot_emits_its_own_return_fact_under_the_nested_root(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed: list[dict[str, Any]] = []
    _monkeypatch_child_compile(monkeypatch)
    provider = create_request_named_capability_invocation_provider(_child_boot_host(observed))
    envelope = provider(
        {"capabilityId": "child-capability", "input": {}},
        {
            "configuration": {"binding": {"configuration": CORPUS["configuration"]}},
            "graphId": "graph:nested-ingress-parent",
            "cellId": "cell:nested-ingress",
            "cellExecutionId": "execution:cell:nested-ingress",
            "rootExecutionId": "execution:root:nested-ingress",
        },
    )
    assert envelope["outcomeValue"]["disposition"] == "terminated"
    types = [event.get("observationType") for event in observed]
    assert "nested-capability-invocation.v1" in types, "the nested admission rides the channel"
    assert "execution-graph-captured.v1" in types, "the child's plan capture happened"
    assert "execution-ingress-capture.v1" not in types, (
        "a nested child never carries the process-ingress admission"
    )
    returns = [
        event for event in observed if event.get("observationType") == "execution-outcome-returned.v1"
    ]
    assert len(returns) == 1, "the child boot emits exactly one return fact for its instance"
    assert returns[0]["kind"] == "return"
    assert returns[0]["rootExecutionId"] == "nested:execution:cell:nested-ingress", (
        "the child return carries its own nested root"
    )
    assert all(event.get("rootExecutionId") != "execution:root:nested-ingress" for event in returns), (
        "the child return never carries the parent root"
    )
    for member in ("runId", "recordedAt", "eventId", "admissionRef", "authorityRevision"):
        assert member not in returns[0], member


def test_the_no_cell_child_boot_emits_its_return_fact_under_its_own_default_root(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed: list[dict[str, Any]] = []
    _monkeypatch_child_compile(monkeypatch)
    envelope = invoke_request_named_capability(
        CORPUS["configuration"],
        {"capabilityId": "child-capability", "input": {}},
        _child_boot_host(observed),
    )
    assert envelope["disposition"] == "terminated"
    returns = [
        event for event in observed if event.get("observationType") == "execution-outcome-returned.v1"
    ]
    assert len(returns) == 1, "the child boot emits exactly one return fact for its instance"
    assert returns[0]["kind"] == "return"
    assert returns[0]["rootExecutionId"] == "execution:graph:child-capability", (
        "the no-cell child return carries the child's own captured run default root"
    )


def test_inventory_registry_declares_the_request_named_profiles_and_direct_event_port() -> None:
    registry = json.loads(
        (REPOSITORY_ROOT / "kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json")
        .read_text(encoding="utf-8")
    )
    providers = {entry["providerProfileId"]: entry for entry in registry["schedulerProviders"]}
    for profile_id in ("node:provider:sda-node-consumer-runtime.v1", "csharp:provider:sda-node-consumer-runtime.v1"):
        entry = providers[profile_id]
        assert entry["providerModule"] == "platform/request_named_capability_invocation_provider.py"
        assert entry["providerExport"] == "create_request_named_capability_invocation_provider"
        assert entry["factory"] is True
    port = next(entry for entry in registry["eventPorts"]
                if entry["platformCapabilityId"] == "sda-node-consumer-runtime.v1")
    assert port == {
        "platformCapabilityId": "sda-node-consumer-runtime.v1",
        "kind": "direct",
        "providerModule": "platform/request_named_capability_invocation_provider.py",
        "providerExport": "invoke_request_named_capability",
        "invocation": "configuration",
    }


IDENTITIES = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/request-named-capability-invocation/identities.v1.json")
    .read_text(encoding="utf-8")
)


def _identity_invoking_context(context_id: str, configuration: Mapping[str, Any]) -> dict[str, Any]:
    # A bound cell carries its port binding's configuration; a for-each body
    # carries only the fold cell's own configuration.
    if context_id == "fold-body":
        return {"configuration": configuration, "foldIndex": 0}
    return {"configuration": {"binding": {"configuration": configuration}}}


def test_every_identity_of_the_request_named_body_is_the_same_registry_entry() -> None:
    registry = json.loads(
        (REPOSITORY_ROOT / "kernel/semantic-authority/consumer/python-mechanic-registry.authority.v1.json")
        .read_text(encoding="utf-8")
    )
    providers = {entry["providerProfileId"]: entry for entry in registry["schedulerProviders"]}
    profiles = [
        {member: providers[identity["providerProfileId"]].get(member)
         for member in ("providerModule", "providerExport", "factory", "effectClassification")}
        for identity in IDENTITIES["schedulerProfiles"]
    ]
    assert all(profile == profiles[0] for profile in profiles)
    ports = [
        {member: next(entry for entry in registry["eventPorts"]
                      if entry.get("platformCapabilityId") == identity["platformCapabilityId"]).get(member)
         for member in ("kind", "providerModule", "providerExport", "invocation")}
        for identity in IDENTITIES["directPorts"]
    ]
    assert all(port == ports[0] for port in ports)


@pytest.mark.parametrize("vector", REFUSAL_VECTORS, ids=lambda vector: vector["vectorId"])
def test_every_scheduler_profile_raises_the_refusal_from_a_bound_cell_and_a_for_each_body(
    vector: dict[str, Any],
) -> None:
    providers = resolve_scheduler_providers(
        REPOSITORY_ROOT, {"invocationChain": tuple(vector.get("invocationChain") or ())})
    for identity in IDENTITIES["schedulerProfiles"]:
        for invoking in IDENTITIES["invokingContexts"]:
            with pytest.raises(RuntimeError) as refusal:
                providers[identity["providerProfileId"]](
                    copy.deepcopy(vector["input"]),
                    _identity_invoking_context(invoking["contextId"], vector["configuration"]))
            assert str(refusal.value) == vector["expectedCode"], (identity, invoking)


@pytest.mark.parametrize("vector", REFUSAL_VECTORS, ids=lambda vector: vector["vectorId"])
def test_every_direct_port_raises_the_refusal(vector: dict[str, Any]) -> None:
    for identity in IDENTITIES["directPorts"]:
        mechanic = resolve_platform_mechanic(
            {"platformCapabilityId": identity["platformCapabilityId"]}, REPOSITORY_ROOT)
        assert callable(mechanic), identity
        with pytest.raises(RuntimeError) as refusal:
            mechanic(vector["configuration"], copy.deepcopy(vector["input"]),
                     {"invocationChain": tuple(vector.get("invocationChain") or ())})
        assert str(refusal.value) == vector["expectedCode"], identity
