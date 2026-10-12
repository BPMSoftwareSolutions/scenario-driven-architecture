"""The request-named capability invocation corpus
(conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json)
is the specification for the Python request-named provider: every declared
refusal vector raises the exact declared code before any authority read, and
every declared scenario-output vector resolves through ``scenario_output``. The
same file drives the C# and Node bindings.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap.data_access import DataAccess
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
