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
from scenario_kernel.kernel.bootstrap.invocation_boot import (
    execution_correlation_capture_record,
    execution_ingress_capture_record,
    invoke_declared_capability_in_session,
)
from scenario_kernel.kernel.bootstrap.observation import (
    create_observation_filter,
    create_testimony_sink,
    execution_fact_kind,
    stamp_execution_fact,
)
from scenario_kernel.kernel.bootstrap.trusted_invocation_authority import (
    TRUSTED_INVOCATION_CONTEXT_VERSION,
    seal_trusted_invocation_context,
    trusted_invocation_request_digest,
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


def _observed_boot_facts(
    monkeypatch: pytest.MonkeyPatch,
    root_execution_id: str | None = None,
    request: Mapping[str, Any] | None = None,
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
        request=request
        if request is not None
        else {"object": "capability", "verb": "invoke", "subject": "say-hello-world"},
        read_query=lambda statement, options=None: {},
        data_access=_graph_data_access(),
        sda_root=REPOSITORY_ROOT,
        session_evidence=ReadSessionEvidence(),
        on_observation=observed.append,
        stop_when_state_member="canonicalGraph",
        root_execution_id=root_execution_id,
        output_context={"json": True},
    )
    return observed


def _observed_graph_facts(
    monkeypatch: pytest.MonkeyPatch, root_execution_id: str | None = None
) -> list[Mapping[str, Any]]:
    return [
        value
        for value in _observed_boot_facts(monkeypatch, root_execution_id)
        if value.get("observationType") == "execution-graph-captured.v1"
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


# R3/R4: the process surface's own admission evidence. A root invocation emits
# its ingress capture (and, under a verified trusted context, its session
# correlation capture) flat, immediately before the graph-capture observation;
# a nested child emits neither - its admission is the provider-seam
# nested-capability-invocation fact.

_INGRESS_MEMBERS = (
    "surface",
    "receiptRef",
    "authenticatedClientRef",
    "classification",
    "classificationBasis",
    "callerSuppliedLabel",
)
_PROCESS_SURFACE = "cli:process-delivery"
_PROCESS_CLASSIFICATION_BASIS = (
    "direct process delivery: no authenticated client and no caller-supplied label "
    "are captured at this surface"
)
_TRUSTED_CHANNEL_KEY = "conformance-runtime-facts-channel-0001"
_TRUSTED_KEY_ID = "conformance-runtime-facts"
_TRUSTED_SESSION = "session:runtime-facts:alpha"


def _sealed_graph_request() -> dict[str, Any]:
    request: dict[str, Any] = {
        "object": "capability",
        "verb": "invoke",
        "subject": "say-hello-world",
    }
    claim: dict[str, Any] = {
        "contextRef": "context:runtime-facts:alpha",
        "version": TRUSTED_INVOCATION_CONTEXT_VERSION,
        "subject": "subject:alpha",
        "session": _TRUSTED_SESSION,
        "issuer": "https://identity.example.test",
        "audience": "sda-kernel-conformance",
        "issuedAt": "2026-10-14T00:00:00.000Z",
        "expiresAt": "2099-01-01T00:00:00.000Z",
        "scope": {
            "namespace": None,
            "capabilityId": "say-hello-world",
            "scenarioId": "say-hello-world",
            "operation": "invoke",
        },
        "authority": {
            "generation": _SESSION_IDENTITY["snapshotId"],
            "requestDigest": trusted_invocation_request_digest(request),
        },
        "budgets": {"effects": 1, "steps": 10, "timeMs": 60000},
        "policy": {"policyId": "policy:conformance", "revision": "1"},
        "delegation": None,
    }
    request["trustedContext"] = seal_trusted_invocation_context(
        claim, _TRUSTED_CHANNEL_KEY, key_id=_TRUSTED_KEY_ID
    )
    return request


def test_root_ingress_admission_precedes_the_graph_capture_with_the_declared_members_and_kind(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    observed = _observed_boot_facts(monkeypatch)
    types = [value.get("observationType") for value in observed]
    assert types.count("execution-ingress-capture.v1") == 1
    assert types.count("execution-graph-captured.v1") == 1
    assert types.count("execution-correlation-capture.v1") == 0
    assert types.index("execution-ingress-capture.v1") + 1 == types.index(
        "execution-graph-captured.v1"
    )
    admission = observed[types.index("execution-ingress-capture.v1")]
    assert set(admission) == {
        "observationType",
        "rootExecutionId",
        *_INGRESS_MEMBERS,
        "kind",
        "occurredAt",
    }
    assert admission["kind"] == _declared_kind("execution-ingress-capture.v1") == "admission"
    assert admission["rootExecutionId"] == "execution:graph:say-hello-world"
    assert admission["surface"] == _PROCESS_SURFACE
    assert admission["receiptRef"] is None
    assert admission["authenticatedClientRef"] is None
    assert admission["classification"] == "UNKNOWN"
    assert admission["classificationBasis"] == _PROCESS_CLASSIFICATION_BASIS
    assert admission["callerSuppliedLabel"] is None
    assert _RFC3339_UTC.match(admission["occurredAt"])
    for member in (*_HOST_STAMPED, *_NEVER_SYNTHESIZED):
        assert member not in admission, member


def test_nested_children_emit_no_process_ingress_or_correlation_capture(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    nested_root = (
        "nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1"
    )
    observed = _observed_boot_facts(monkeypatch, root_execution_id=nested_root)
    types = [value.get("observationType") for value in observed]
    assert "execution-ingress-capture.v1" not in types
    assert "execution-correlation-capture.v1" not in types
    assert types.count("execution-graph-captured.v1") == 1


def test_a_verified_trusted_context_emits_the_session_correlation_capture(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", _TRUSTED_CHANNEL_KEY)
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_KEY_ID", _TRUSTED_KEY_ID)
    observed = _observed_boot_facts(monkeypatch, request=_sealed_graph_request())
    types = [value.get("observationType") for value in observed]
    assert types.count("execution-ingress-capture.v1") == 1
    assert types.count("execution-correlation-capture.v1") == 1
    assert types.index("execution-ingress-capture.v1") + 1 == types.index(
        "execution-correlation-capture.v1"
    )
    assert types.index("execution-correlation-capture.v1") + 1 == types.index(
        "execution-graph-captured.v1"
    )
    correlation = observed[types.index("execution-correlation-capture.v1")]
    assert set(correlation) == {
        "observationType",
        "rootExecutionId",
        "correlationRef",
        "kind",
        "occurredAt",
    }
    assert correlation["kind"] == _declared_kind("execution-correlation-capture.v1") == "correlation"
    assert correlation["rootExecutionId"] == "execution:graph:say-hello-world"
    assert correlation["correlationRef"] == _TRUSTED_SESSION
    assert _RFC3339_UTC.match(correlation["occurredAt"])
    for member in (*_HOST_STAMPED, *_NEVER_SYNTHESIZED):
        assert member not in correlation, member


def test_a_nested_child_holding_a_verified_context_emits_no_correlation_capture(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_CHANNEL_KEY", _TRUSTED_CHANNEL_KEY)
    monkeypatch.setenv("SDA_TRUSTED_INVOCATION_KEY_ID", _TRUSTED_KEY_ID)
    nested_root = (
        "nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1"
    )
    observed = _observed_boot_facts(
        monkeypatch, root_execution_id=nested_root, request=_sealed_graph_request()
    )
    types = [value.get("observationType") for value in observed]
    assert "execution-ingress-capture.v1" not in types
    assert "execution-correlation-capture.v1" not in types


def test_the_ingress_and_correlation_capture_members_survive_the_declared_allowlist() -> None:
    authority = {
        "observationFields": [
            "observationType",
            "kind",
            "occurredAt",
            "rootExecutionId",
            *_INGRESS_MEMBERS,
            "correlationRef",
        ],
        "entryFields": ["status"],
        "objectFields": {"display": ["entry"], "providerEvidence": []},
    }
    apply_filter = create_observation_filter(authority)
    ingress = stamp_execution_fact(execution_ingress_capture_record("execution:graph:say-hello-world"))
    assert apply_filter(ingress) == ingress
    correlation = execution_correlation_capture_record(
        "execution:graph:say-hello-world", {"disposition": "allow", "session": _TRUSTED_SESSION}
    )
    assert correlation is not None
    correlation_fact = stamp_execution_fact(correlation)
    assert apply_filter(correlation_fact) == correlation_fact


# R8: the invocation's declared outcome resolved and captured. The boot emits
# the return fact once at outcome resolution - root and nested child each under
# their own root - carrying only the members it genuinely holds. Every failure
# path throws before the seam and the compile-only stop resolves no outcome, so
# neither emits; process exit, idle time and disconnection have no path here.

_DECLARED_OUTCOME: dict[str, Any] = {
    "disposition": "completed",
    "outcome": {"contractId": "hello-world-greeting.v1", "payload": {"message": "Hello, World!"}},
    "outcomeVariant": "TERMINAL",
    "cellTestimony": [],
    "edgeTestimony": [],
}


def _resolved_mechanic(
    resolved: Mapping[str, Any], fail_execution: bool
) -> Callable[..., Callable[..., object]]:
    def resolve_mechanic(
        binding: Mapping[str, Any], sda_root: object, *, invocation: str = "configuration"
    ) -> Callable[..., object]:
        def execute_mechanic(configuration: object, state: object, port_context: object) -> object:
            if fail_execution:
                raise RuntimeError("DECLARED_GRAPH_EXECUTION_FAILED")
            return {
                **(state if isinstance(state, Mapping) else {}),
                "canonicalGraph": copy.deepcopy(_CANONICAL_GRAPH),
                "canonicalGraphDigest": _CANONICAL_DIGEST,
                **copy.deepcopy(dict(resolved)),
            }

        return execute_mechanic

    return resolve_mechanic


def _observed_invocation_facts(
    monkeypatch: pytest.MonkeyPatch,
    *,
    root_execution_id: str | None = None,
    resolved: Mapping[str, Any] | None = None,
    fail_execution: bool = False,
    observed: list[Mapping[str, Any]] | None = None,
) -> list[Mapping[str, Any]]:
    facts: list[Mapping[str, Any]] = observed if observed is not None else []

    def scheduler_providers(sda_root: object, host: Mapping[str, Any]) -> dict[str, Any]:
        return {}

    monkeypatch.setattr(
        declared_operation_carrier,
        "resolve_platform_mechanic",
        _resolved_mechanic(_DECLARED_OUTCOME if resolved is None else resolved, fail_execution),
    )
    monkeypatch.setattr(declared_operation_carrier, "resolve_scheduler_providers", scheduler_providers)
    invoke_declared_capability_in_session(
        request={"object": "capability", "verb": "invoke", "subject": "say-hello-world"},
        read_query=lambda statement, options=None: {},
        data_access=_graph_data_access(),
        sda_root=REPOSITORY_ROOT,
        session_evidence=ReadSessionEvidence(),
        on_observation=facts.append,
        root_execution_id=root_execution_id,
        output_context={"json": True},
    )
    return facts


def _return_facts(facts: list[Mapping[str, Any]]) -> list[Mapping[str, Any]]:
    return [
        fact for fact in facts if fact.get("observationType") == "execution-outcome-returned.v1"
    ]


def test_the_declared_outcome_resolution_emits_exactly_one_return_fact_for_the_root_instance(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    returns = _return_facts(_observed_invocation_facts(monkeypatch))
    assert len(returns) == 1, "a resolved instance emits exactly one return fact"
    fact = returns[0]
    assert fact["kind"] == _declared_kind("execution-outcome-returned.v1") == "return"
    assert fact["rootExecutionId"] == "execution:graph:say-hello-world"
    assert fact["outcomeContractId"] == "hello-world-greeting.v1", (
        "the outcome contract identity comes from the resolved outcome's own declared contract"
    )
    assert fact["disposition"] == "completed"
    assert fact["outcomeVariant"] == "TERMINAL"
    assert _RFC3339_UTC.match(fact["occurredAt"])
    assert set(fact) == {
        "observationType",
        "rootExecutionId",
        "outcomeContractId",
        "disposition",
        "outcomeVariant",
        "kind",
        "occurredAt",
    }, "the fact carries exactly the declared members it holds and no host stamp"
    for member in (*_HOST_STAMPED, *_NEVER_SYNTHESIZED):
        assert member not in fact, member


def test_a_nested_child_instance_emits_its_own_return_fact_under_its_nested_root(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    nested_root = (
        "nested:execution:graph:parent-capability:cell:scenario:parent-capability:invoke-child:1"
    )
    returns = _return_facts(_observed_invocation_facts(monkeypatch, root_execution_id=nested_root))
    assert len(returns) == 1
    assert returns[0]["kind"] == "return"
    assert returns[0]["rootExecutionId"] == nested_root, (
        "the child carries its own nested root, never the run default root"
    )
    assert returns[0]["rootExecutionId"] != "execution:graph:say-hello-world"
    assert returns[0]["outcomeContractId"] == "hello-world-greeting.v1"


def test_members_the_resolved_outcome_does_not_hold_are_omitted_never_synthesized(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    returns = _return_facts(_observed_invocation_facts(monkeypatch, resolved={}))
    assert len(returns) == 1
    assert set(returns[0]) == {
        "observationType",
        "rootExecutionId",
        "kind",
        "occurredAt",
    }, "a contract, disposition or variant the runtime does not hold stays absent"


def test_an_invocation_that_never_resolves_its_outcome_emits_no_return_fact(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    facts: list[Mapping[str, Any]] = []
    with pytest.raises(RuntimeError) as failure:
        _observed_invocation_facts(monkeypatch, fail_execution=True, observed=facts)
    assert str(failure.value) == "DECLARED_GRAPH_EXECUTION_FAILED"
    assert _return_facts(facts) == [], "a failure path emits no return fact"


def test_a_compile_only_stop_emits_no_return_fact(monkeypatch: pytest.MonkeyPatch) -> None:
    facts = _observed_boot_facts(monkeypatch)
    assert any(
        fact.get("observationType") == "execution-graph-captured.v1" for fact in facts
    )
    assert _return_facts(facts) == [], "no outcome was resolved, so no return fact exists"


def test_the_return_fact_survives_the_declared_observation_allowlist(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    authority = {
        "observationFields": [
            "observationType",
            "kind",
            "occurredAt",
            "rootExecutionId",
            "outcomeContractId",
            "disposition",
            "outcomeVariant",
        ],
        "entryFields": ["status"],
        "objectFields": {"display": ["entry"], "providerEvidence": []},
    }
    apply_filter = create_observation_filter(authority)
    returns = _return_facts(_observed_invocation_facts(monkeypatch))
    assert len(returns) == 1
    assert apply_filter(returns[0]) == returns[0]
