"""The declared execution-fact envelope producer seam (R1/R2).

``conformance/corpus/runtime-facts/execution-fact-kinds.v1.json`` is the one
shared record-type -> kind mapping; the Python runtime consumes it at emission
and keeps no second copy. Every mapped fact the runtime emits carries the
mapping's ``kind`` beside its own declared record type (``observationType`` or
``testimonyType``), ``occurredAt`` from the fact's own observed-at instant (or
the emission instant where it stamps none), and the root execution identity the
invocation carries. ``runId``, ``recordedAt`` and ``eventId`` are the admitting
host's stamps and never originate in the producer; ``admissionRef`` and
``authorityRevision`` stay absent where the runtime genuinely holds none.
"""

from __future__ import annotations

import copy
import json
import re
from collections.abc import Callable, Mapping
from typing import Any

import pytest

from scenario_kernel.kernel.bootstrap import declared_operation_carrier
from scenario_kernel.kernel.bootstrap.data_access import DataAccess
from scenario_kernel.kernel.bootstrap.database_read_session import ReadSessionEvidence
from scenario_kernel.kernel.bootstrap.invocation_boot import invoke_declared_capability_in_session
from scenario_kernel.kernel.bootstrap.observation import (
    create_observation_filter,
    create_testimony_sink,
    execution_fact_kind,
    stamp_execution_fact,
)
from scenario_kernel.platform.request_named_capability_invocation_provider import (
    create_request_named_capability_invocation_provider,
)

from .repository_paths import REPOSITORY_ROOT

KIND_MAPPING_PATH = (
    REPOSITORY_ROOT / "conformance" / "corpus" / "runtime-facts" / "execution-fact-kinds.v1.json"
)
KIND_MAPPING: dict[str, Any] = json.loads(KIND_MAPPING_PATH.read_text(encoding="utf-8"))
ENVELOPE_AUTHORITY_PATH = (
    REPOSITORY_ROOT
    / "kernel"
    / "semantic-authority"
    / "execution"
    / "execution-fact-envelope.semantic-authority.json"
)
ENVELOPE_AUTHORITY: dict[str, Any] = json.loads(ENVELOPE_AUTHORITY_PATH.read_text(encoding="utf-8"))
NESTED_CORPUS: dict[str, Any] = json.loads(
    (REPOSITORY_ROOT / "conformance/corpus/nested-capability-observation/nested-invocation.v1.json")
    .read_text(encoding="utf-8")
)
REQUEST_NAMED_CORPUS: dict[str, Any] = json.loads(
    (
        REPOSITORY_ROOT
        / "conformance/corpus/request-named-capability-invocation/request-named-invocation.v1.json"
    ).read_text(encoding="utf-8")
)

_RFC3339_UTC = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$")
_HOST_STAMPED = ("runId", "recordedAt", "eventId")
_NEVER_SYNTHESIZED = ("admissionRef", "authorityRevision")


def _declared_kind(record_type: str) -> str:
    return str(
        next(
            record["kind"]
            for record in KIND_MAPPING["recordTypes"]
            if record["recordType"] == record_type
        )
    )


def _nested_host(observed: list[dict[str, Any]]) -> dict[str, Any]:
    graph_source = {
        "executionAuthorities": [{"owningScenarioId": "child", "operations": []}],
        "interfaceAuthority": {"portBindings": []},
    }

    def read(read_id: str, input_value: object, options: object) -> dict[str, Any]:
        if read_id == "capability-authority":
            return {"recordsets": [[{"scenario_id": "child", "graph_source": json.dumps(graph_source)}]]}
        return {"recordsets": [[]]}

    return {
        "sdaRoot": REPOSITORY_ROOT,
        "dataAccess": DataAccess(authority={"reads": []}, read=read),
        "invocationChain": (),
        "onObservation": observed.append,
    }


def _nested_invoking_context(vector: Mapping[str, Any]) -> dict[str, Any]:
    invoking = vector["invoking"]
    return {
        "configuration": {"binding": {"configuration": REQUEST_NAMED_CORPUS["configuration"]}},
        "graphId": "graph:parent-capability",
        "cellId": invoking["cellId"],
        "cellExecutionId": invoking["cellExecutionId"],
        "rootExecutionId": invoking["rootExecutionId"],
    }


def test_the_runtime_consumes_the_one_shared_kind_mapping() -> None:
    assert KIND_MAPPING["conformanceType"] == "kernel-execution-fact-kinds-conformance.v1"
    assert KIND_MAPPING["memberName"]["kindMember"] == "kind"
    assert KIND_MAPPING["kinds"] == ENVELOPE_AUTHORITY["rule"]["kindVocabulary"]
    assert KIND_MAPPING["recordTypes"]
    for record in KIND_MAPPING["recordTypes"]:
        assert execution_fact_kind(record["recordType"]) == record["kind"], record["recordType"]
    assert execution_fact_kind("unmapped-record-type.v1") is None
    assert execution_fact_kind(None) is None


def test_record_types_absent_from_the_mapping_keep_no_guessed_kind() -> None:
    for record_type in ("delivery-phase", "some-future-record.v1"):
        assert execution_fact_kind(record_type) is None
        stamped = stamp_execution_fact(
            {"observationType": record_type, "observedAt": "2026-10-14T00:00:00.000Z"}
        )
        assert "kind" not in stamped
        assert stamped["occurredAt"] == stamped["observedAt"]


def test_emitted_nested_admission_carries_the_declared_envelope() -> None:
    vector = next(
        item
        for item in NESTED_CORPUS["vectors"]
        if item["vectorId"] == "admission-carries-child-identity-and-parent-cell-linkage"
    )
    observed: list[dict[str, Any]] = []
    provider = create_request_named_capability_invocation_provider(_nested_host(observed))
    provider(
        {
            "capabilityId": vector["nested"]["capabilityId"],
            "namespace": vector["nested"]["namespaceId"],
            "scenario": vector["nested"]["scenarioId"],
            "input": {"greeting": "hello"},
        },
        _nested_invoking_context(vector),
    )
    assert len(observed) == 1
    admission = observed[0]
    assert admission["observationType"] == "nested-capability-invocation.v1"
    assert admission["kind"] == _declared_kind("nested-capability-invocation.v1")
    assert _RFC3339_UTC.match(admission["occurredAt"])
    assert admission["occurredAt"] == admission["observedAt"]
    assert admission["rootExecutionId"] == "nested:" + vector["invoking"]["cellExecutionId"]
    assert admission["rootExecutionId"] != vector["invoking"]["rootExecutionId"]
    for member in (*_HOST_STAMPED, *_NEVER_SYNTHESIZED):
        assert member not in admission, member


def test_repeated_nested_invocations_keep_distinct_root_identities() -> None:
    vector = next(
        item
        for item in NESTED_CORPUS["vectors"]
        if item["vectorId"] == "repeated-invocations-mint-distinct-child-roots"
    )
    roots: list[str] = []
    for invoking in vector["invoking"]:
        observed: list[dict[str, Any]] = []
        provider = create_request_named_capability_invocation_provider(_nested_host(observed))
        provider(
            {"capabilityId": vector["nested"]["capabilityId"], "input": {}},
            {
                "configuration": {"binding": {"configuration": REQUEST_NAMED_CORPUS["configuration"]}},
                "graphId": "graph:parent-capability",
                "cellId": invoking["cellId"],
                "cellExecutionId": invoking["cellExecutionId"],
                "rootExecutionId": invoking["rootExecutionId"],
            },
        )
        assert len(observed) == 1
        assert observed[0]["kind"] == _declared_kind("nested-capability-invocation.v1")
        roots.append(str(observed[0]["rootExecutionId"]))
    assert roots == vector["expectedRoots"]
    assert len(set(roots)) == len(roots)


def test_emitted_testimony_carries_the_declared_envelope() -> None:
    observed: list[dict[str, Any]] = []
    sink = create_testimony_sink(
        {"scenario"}, {"cell:scenario": "scenario"}, lambda: False, observed.append
    )
    sink(
        {
            "testimonyType": "cell-execution-testimony.v1",
            "cellId": "cell:scenario",
            "cellAltitude": "scenario",
            "rootExecutionId": "execution:graph:parent-capability",
        }
    )
    sink(
        {
            "testimonyType": "edge-execution-testimony.v1",
            "edgeId": "edge:scenario",
            "destinationCellId": "cell:scenario",
            "rootExecutionId": "execution:graph:parent-capability",
        }
    )
    assert len(observed) == 2
    for testimony, record_type in zip(
        observed, ("cell-execution-testimony.v1", "edge-execution-testimony.v1")
    ):
        assert testimony["kind"] == _declared_kind(record_type)
        assert testimony["kind"] == "testimony"
        assert _RFC3339_UTC.match(testimony["occurredAt"])
        assert testimony["occurredAt"] == testimony["observedAt"]
        assert testimony["rootExecutionId"] == "execution:graph:parent-capability"
        for member in (*_HOST_STAMPED, *_NEVER_SYNTHESIZED):
            assert member not in testimony, member


def test_the_envelope_members_survive_the_declared_observation_allowlist() -> None:
    authority = {
        "observationFields": [
            "observationType",
            "kind",
            "observedAt",
            "occurredAt",
            "rootExecutionId",
        ],
        "entryFields": ["status"],
        "objectFields": {"display": ["entry"], "providerEvidence": []},
    }
    apply_filter = create_observation_filter(authority)
    fact = stamp_execution_fact(
        {
            "observationType": "nested-capability-invocation.v1",
            "observedAt": "2026-10-14T00:00:00.000Z",
            "rootExecutionId": "nested:execution:cell:1",
        }
    )
    assert apply_filter(fact) == fact


_CANONICAL_GRAPH: dict[str, Any] = {"graphId": "graph:say-hello-world", "cells": [], "edges": []}
_CANONICAL_DIGEST = "sha256:" + ("a" * 64)
_SESSION_IDENTITY: dict[str, Any] = {
    "snapshotId": "snapshot:conformance",
    "projectionDigest": "sha256:" + ("0" * 64),
    "viewDefinitionDigest": "sha256:" + ("1" * 64),
}
_DECLARED_GRAPH_SOURCE: dict[str, Any] = {
    "executionAuthorities": [
        {
            "owningScenarioId": "say-hello-world",
            "operations": [{"kind": "invoke-port", "portId": "compile"}],
        }
    ],
    "interfaceAuthority": {
        "portBindings": [
            {"portId": "compile", "configuration": {"platformCapabilityId": "test-compile"}}
        ]
    },
}


def _graph_data_access() -> DataAccess:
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
                    [
                        {
                            "scenario_id": "say-hello-world",
                            "graph_source": json.dumps(_DECLARED_GRAPH_SOURCE),
                        }
                    ]
                ],
                **_SESSION_IDENTITY,
            }
        return {"recordsets": [[]], **_SESSION_IDENTITY}

    return DataAccess(authority={}, read=read)


def _observed_graph_facts(
    monkeypatch: pytest.MonkeyPatch, root_execution_id: str | None = None
) -> list[Mapping[str, Any]]:
    observed: list[Mapping[str, Any]] = []

    def resolve_mechanic(
        binding: Mapping[str, Any], sda_root: object, *, invocation: str = "configuration"
    ) -> Callable[..., object]:
        def compile_mechanic(configuration: object, state: object, port_context: object) -> object:
            return {
                **(state if isinstance(state, Mapping) else {}),
                "canonicalGraph": copy.deepcopy(_CANONICAL_GRAPH),
                "canonicalGraphDigest": _CANONICAL_DIGEST,
            }

        return compile_mechanic

    def scheduler_providers(sda_root: object, host: Mapping[str, Any]) -> dict[str, Any]:
        return {}

    monkeypatch.setattr(declared_operation_carrier, "resolve_platform_mechanic", resolve_mechanic)
    monkeypatch.setattr(
        declared_operation_carrier, "resolve_scheduler_providers", scheduler_providers
    )
    invoke_declared_capability_in_session(
        request={"object": "capability", "verb": "invoke", "subject": "say-hello-world"},
        read_query=lambda statement, options=None: {},
        data_access=_graph_data_access(),
        sda_root=REPOSITORY_ROOT,
        session_evidence=ReadSessionEvidence(),
        on_observation=observed.append,
        stop_when_state_member="canonicalGraph",
        root_execution_id=root_execution_id,
        output_context={"json": True},
    )
    return [
        value for value in observed if value.get("observationType") == "execution-graph-captured.v1"
    ]


def test_emitted_captured_graph_carries_the_declared_envelope(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    records = _observed_graph_facts(monkeypatch)
    assert len(records) == 1
    record = records[0]
    assert record["observationType"] == "execution-graph-captured.v1"
    assert record["graphId"] == "graph:say-hello-world"
    assert record["kind"] == _declared_kind("execution-graph-captured.v1")
    assert _RFC3339_UTC.match(record["occurredAt"])
    assert record["rootExecutionId"] == "execution:graph:say-hello-world"
    for member in (*_HOST_STAMPED, *_NEVER_SYNTHESIZED):
        assert member not in record, member


def test_nested_captured_graph_keeps_its_distinct_root_identity(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    nested_root = (
        "nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1"
    )
    records = _observed_graph_facts(monkeypatch, root_execution_id=nested_root)
    assert len(records) == 1
    record = records[0]
    assert record["kind"] == _declared_kind("execution-graph-captured.v1")
    assert record["rootExecutionId"] == nested_root
    assert record["rootExecutionId"] != "execution:graph:say-hello-world"
