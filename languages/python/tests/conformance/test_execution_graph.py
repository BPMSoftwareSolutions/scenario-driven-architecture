from __future__ import annotations

import asyncio
import copy
import json
import time
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.adapters import (
    SemanticExecutionGraphCompiler,
    canonical_graph_digest,
    execute_semantic_execution_graph,
)
from scenario_kernel.adapters.semantic_execution_graph_compilation_provider import compilation_sources
from scenario_kernel.platform.execution_graph import (
    GraphExecutionContext,
    JsonValue,
    DispatchProvider,
    SemanticExecutionGraphScheduler,
    digest,
)
from scenario_kernel.platform.graph_dispatch_policy import admit_dispatch, admit_join, plan_dispatch, reduce_completion

_CROSS_TARGET_NOW = [
    "2026-09-14T12:00:00.000000+00:00",
    "2026-09-14T12:00:00.500000+00:00",
    "2026-09-14T12:00:01.000000+00:00",
    "2026-09-14T12:00:01.250000+00:00",
    "2026-09-14T12:00:02.000000+00:00",
    "2026-09-14T12:00:02.500000+00:00",
]
_CROSS_TARGET_MONO = [0.0, 0.5, 1.0, 1.25, 2.0, 2.5]


def _cross_target_fixture() -> dict[str, Any]:
    repository_root = Path(__file__).resolve().parents[4]
    fixture: dict[str, Any] = json.loads(
        (repository_root / "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json").read_text()
    )
    return fixture


def _cross_target_providers() -> dict[str, Any]:
    def choose(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": value, "outcomeVariant": value["route"]}

    def left(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"selected": "LEFT", "requestId": value["requestId"]}}

    def right(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"selected": "RIGHT", "requestId": value["requestId"]}}

    return {"portable:cell:choose": choose, "portable:cell:left": left, "portable:cell:right": right}


def test_plan_v3_executes_the_shared_canonical_path() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((repository_root / "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json").read_text())

    def choose(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": value, "outcomeVariant": value["route"]}

    def left(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"selected": "LEFT", "requestId": value["requestId"]}}

    def right(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"selected": "RIGHT", "requestId": value["requestId"]}}

    result = SemanticExecutionGraphScheduler(fixture["plan"], {
        "portable:cell:choose": choose,
        "portable:cell:left": left,
        "portable:cell:right": right,
    }).execute(fixture["input"], fixture["rootExecutionId"])

    assert result["outcome"] == fixture["expected"]["outcome"]
    assert result["observedPathDigest"] == fixture["expected"]["observedPathDigest"]
    assert [item["cellId"] for item in result["cellTestimony"]] == fixture["expected"]["selectedCellIds"]
    assert [item["edgeId"] for item in result["edgeTestimony"]] == fixture["expected"]["selectedEdgeIds"]


def test_decomposed_recurrence_restores_the_enclosing_join_scope() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/decomposed-recurrence-rejoin.plan.v3.json"
    ).read_text())

    def root(value: JsonValue, _: GraphExecutionContext) -> JsonValue:
        return value

    def loop(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        count = int(value["count"])
        return {
            "outcomeValue": {"count": count + 1},
            "outcomeVariant": "CONTINUE" if count == 0 else "STOP",
        }

    def done(_: object, __: GraphExecutionContext) -> dict[str, object]:
        return {"findings": []}

    def review(_: object, __: GraphExecutionContext) -> dict[str, object]:
        return {"review": "AGREE"}

    result = SemanticExecutionGraphScheduler(fixture["plan"], {
        "portable:cell:scope-root": root,
        "portable:cell:scope-loop": loop,
        "portable:cell:scope-done": done,
        "portable:cell:scope-review": review,
        "portable:cell:scope-joined": root,
    }).execute(fixture["input"])

    assert result["outcome"] == fixture["expected"]["outcome"]
    assert [
        item["admissionDisposition"]
        for item in result["edgeTestimony"]
        if str(item["edgeId"]).startswith("edge:scope-join:")
    ] == ["buffered", "admitted"]


def test_for_each_parity_fixture_folds_the_case_set_across_targets() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())

    def body(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, dict)
        return {"outcomeValue": {"caseId": value["caseId"], "actual": value["actual"], "expected": value["expected"]}}

    def compare(value: object, _: GraphExecutionContext) -> dict[str, object]:
        assert isinstance(value, list)
        return {
            "outcomeValue": {
                "passed": all(item["actual"] == item["expected"] for item in value),
                "cases": [item["caseId"] for item in value],
            }
        }

    result = SemanticExecutionGraphScheduler(fixture["plan"], {
        "provider:parity.fold:body": body,
        "provider:parity.compare": compare,
    }).execute(fixture["input"], fixture["rootExecutionId"])

    assert result["disposition"] == fixture["expected"]["disposition"]
    assert result["outcome"] == fixture["expected"]["outcome"]
    assert result["observedPathDigest"] == fixture["expected"]["observedPathDigest"]
    assert [item["cellId"] for item in result["cellTestimony"]] == fixture["expected"]["selectedCellIds"]
    assert [item["edgeId"] for item in result["edgeTestimony"]] == fixture["expected"]["selectedEdgeIds"]


def test_cell_and_edge_testimony_carry_injected_timing() -> None:
    fixture = _cross_target_fixture()
    clock_now = iter(_CROSS_TARGET_NOW)
    clock_mono = iter(_CROSS_TARGET_MONO)

    result = SemanticExecutionGraphScheduler(
        fixture["plan"],
        _cross_target_providers(),
        now=lambda: next(clock_now),
        monotonic=lambda: next(clock_mono),
    ).execute(fixture["input"], fixture["rootExecutionId"])

    cells = result["cellTestimony"]
    edges = result["edgeTestimony"]
    assert (cells[0]["cellAltitude"], cells[0]["startedAt"], cells[0]["completedAt"], cells[0]["durationMilliseconds"]) == (
        "mechanic", _CROSS_TARGET_NOW[0], _CROSS_TARGET_NOW[1], 0.5,
    )
    assert (edges[0]["edgeId"], edges[0]["startedAt"], edges[0]["completedAt"], edges[0]["durationMilliseconds"]) == (
        "edge:left", _CROSS_TARGET_NOW[2], _CROSS_TARGET_NOW[3], 0.25,
    )
    assert (cells[1]["startedAt"], cells[1]["completedAt"], cells[1]["durationMilliseconds"]) == (
        _CROSS_TARGET_NOW[4], _CROSS_TARGET_NOW[5], 0.5,
    )


def test_observation_sink_receives_cell_and_edge_testimony_in_append_order() -> None:
    fixture = _cross_target_fixture()
    observed: list[dict[str, Any]] = []

    SemanticExecutionGraphScheduler(
        fixture["plan"], _cross_target_providers(), on_testimony=observed.append,
    ).execute(fixture["input"], fixture["rootExecutionId"])

    assert [entry.get("cellId") or entry.get("edgeId") for entry in observed] == [
        "cell:choose", "edge:left", "cell:left",
    ]
    assert [entry["cellAltitude"] for entry in observed if "cellId" in entry] == ["mechanic", "mechanic"]
    assert [entry["edgeId"] for entry in observed if "edgeId" in entry] == ["edge:left"]
    assert [entry["logicalOrder"] for entry in observed] == [0, 1, 2]


def test_observed_path_digest_is_unchanged_by_timing() -> None:
    fixture = _cross_target_fixture()
    fixed = SemanticExecutionGraphScheduler(
        fixture["plan"],
        _cross_target_providers(),
        now=lambda: "2000-01-01T00:00:00+00:00",
        monotonic=lambda: 0.0,
    ).execute(fixture["input"], fixture["rootExecutionId"])
    default = SemanticExecutionGraphScheduler(
        fixture["plan"], _cross_target_providers(),
    ).execute(fixture["input"], fixture["rootExecutionId"])

    assert fixed["observedPathDigest"] == fixture["expected"]["observedPathDigest"]
    assert default["observedPathDigest"] == fixture["expected"]["observedPathDigest"]


_PROVIDER_EVIDENCE = {
    "reachedStage": "response-complete",
    "exchangeCount": 1,
    "transportDisposition": "completed",
    "redactionVerified": True,
    "httpStatus": 429,
}
_PROVIDER_OUTCOME_SECRETS = {
    "authorization": "Bearer super-secret-credential",
    "safeHeaders": {"x-api-key": "super-secret-credential"},
    "requestBodyText": "super-secret-credential",
    "responseBodyBytes": "c3VwZXItc2VjcmV0",
    "opaqueCredentialBinding": {"bindingId": "opaque-credential-binding:fixed"},
}


def _altitude_plan(
    classifications: dict[str, dict[str, str]] | None = None,
    variants: dict[str, list[str]] | None = None,
) -> dict[str, Any]:
    authority_digest = "sha256:" + "b" * 64

    def cell(cell_id: str, altitude: str, *, terminal: bool = False) -> dict[str, Any]:
        outcome: dict[str, Any] = {
            "portId": f"{cell_id}:outcome",
            "contractId": "provider-evidence.v1",
            "variants": (variants or {}).get(cell_id, ["SUCCESS"]),
        }
        if classifications and cell_id in classifications:
            outcome["variantClassifications"] = classifications[cell_id]
        return {
            "cellId": cell_id,
            "semanticAddress": f"fixture/{cell_id}",
            "altitude": altitude,
            "parentCellId": None,
            "input": {"portId": f"{cell_id}:input", "contractId": "provider-evidence.v1"},
            "execution": {
                "kind": altitude,
                "authorityId": f"authority:{cell_id}",
                "authorityDigest": authority_digest,
                "protocolRef": "cell-execution-protocol.v1",
                "providerSlotId": f"slot:{cell_id}",
            },
            "outcome": outcome,
            "sourcePointers": [f"fixture.json#/{cell_id}"],
            "sourceAuthorityDigests": [authority_digest],
            **({"terminal": True} if terminal else {}),
        }

    def edge(edge_id: str, source: str, destination: str) -> dict[str, Any]:
        return {
            "edgeId": edge_id,
            "kind": "sequence",
            "from": {"cellId": source, "portId": f"{source}:outcome"},
            "to": {"cellId": destination, "portId": f"{destination}:input"},
            "edgeContractId": "provider-evidence.v1",
            "authorityDigest": authority_digest,
            "sourcePointers": [f"fixture.json#/{edge_id}"],
        }

    graph: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v1",
        "graphId": "graph:provider-evidence",
        "graphVersion": "1.0.0",
        "rootCellId": "cell:mechanic",
        "authority": {"capabilityId": "provider-evidence", "authorityDigest": authority_digest, "sourceRefs": ["fixture.json"]},
        "cells": [
            cell("cell:mechanic", "mechanic"),
            cell("cell:provider", "provider"),
            cell("cell:physical", "physical", terminal=True),
        ],
        "edges": [
            edge("edge:mechanic-to-provider", "cell:mechanic", "cell:provider"),
            edge("edge:provider-to-physical", "cell:provider", "cell:physical"),
        ],
        "decompositions": [],
        "edgeGroups": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": [],
    }
    graph_digest = digest(graph)
    return {
        "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3",
        "canonicalGraph": graph,
        "canonicalGraphDigest": graph_digest,
        "realizationOverlay": {
            "overlayType": "execution-graph-realization-overlay.v1",
            "overlayId": "overlay:graph:provider-evidence:python",
            "graphId": "graph:provider-evidence",
            "canonicalGraphDigest": graph_digest,
            "targetId": "python",
            "providerBindings": [
                {
                    "slotId": f"slot:{cell_id}",
                    "cellId": cell_id,
                    "mechanicId": cell_id,
                    "providerProfileId": f"provider:{cell_id}",
                    "providerProfileDigest": digest({}),
                    "implementationRef": "fixture-provider",
                }
                for cell_id in ("cell:mechanic", "cell:provider", "cell:physical")
            ],
            "physicalCells": [],
            "physicalEdges": [],
        },
    }


def _altitude_providers() -> dict[str, Any]:
    def mechanic(_: object, __: GraphExecutionContext) -> dict[str, object]:
        return {"outcomeValue": {**_PROVIDER_EVIDENCE, **_PROVIDER_OUTCOME_SECRETS, "stage": "mechanic"}}

    def provider(_: object, __: GraphExecutionContext) -> dict[str, object]:
        return {"outcomeValue": {**_PROVIDER_EVIDENCE, **_PROVIDER_OUTCOME_SECRETS, "stage": "provider"}}

    def physical(_: object, __: GraphExecutionContext) -> dict[str, object]:
        return {**_PROVIDER_EVIDENCE, **_PROVIDER_OUTCOME_SECRETS, "stage": "physical"}

    return {
        "provider:cell:mechanic": mechanic,
        "provider:cell:provider": provider,
        "provider:cell:physical": physical,
    }


def test_provider_and_physical_testimony_carries_bounded_redacted_provider_evidence() -> None:
    observed: list[dict[str, Any]] = []
    result = SemanticExecutionGraphScheduler(
        _altitude_plan(), _altitude_providers(), on_testimony=observed.append,
    ).execute({"request": 1})

    cells = result["cellTestimony"]
    assert [item["cellAltitude"] for item in cells] == ["mechanic", "provider", "physical"]
    assert "providerEvidence" not in cells[0]
    assert cells[1]["providerEvidence"] == _PROVIDER_EVIDENCE
    assert cells[2]["providerEvidence"] == _PROVIDER_EVIDENCE
    assert [entry.get("providerEvidence") for entry in observed if "cellId" in entry] == [
        None, _PROVIDER_EVIDENCE, _PROVIDER_EVIDENCE,
    ]

    serialized = json.dumps(cells)
    assert "super-secret-credential" not in serialized
    for forbidden in _PROVIDER_OUTCOME_SECRETS:
        assert forbidden not in serialized


def test_provider_evidence_drops_empty_and_malformed_fields() -> None:
    providers = _altitude_providers()
    providers["provider:cell:provider"] = lambda _value, _context: {
        "outcomeValue": {
            "reachedStage": {"credential": "super-secret-credential"},
            "transportDisposition": "bad value!",
            "exchangeCount": 2,
            "redactionVerified": True,
            "headers": {"authorization": "super-secret-credential"},
        }
    }
    providers["provider:cell:physical"] = lambda _value, _context: {"exchangeCount": True}
    result = SemanticExecutionGraphScheduler(_altitude_plan(), providers).execute({"request": 1})

    cells = result["cellTestimony"]
    assert cells[1]["providerEvidence"] == {"exchangeCount": 2, "redactionVerified": True}
    assert "providerEvidence" not in cells[2]
    assert "super-secret-credential" not in json.dumps(cells)


def test_declared_variant_classification_attaches_without_inference() -> None:
    plan = _altitude_plan(
        classifications={"cell:mechanic": {"FAILURE": "failure"}, "cell:physical": {"SUCCESS": "success"}},
        variants={"cell:mechanic": ["SUCCESS", "FAILURE"], "cell:provider": ["SUCCESS", "FAILURE"]},
    )
    providers = _altitude_providers()
    providers["provider:cell:mechanic"] = lambda _value, _context: {
        "outcomeValue": {"stage": "mechanic"},
        "outcomeVariant": "FAILURE",
    }
    providers["provider:cell:provider"] = lambda _value, _context: {
        "outcomeValue": {"stage": "provider"},
        "outcomeVariant": "FAILURE",
    }

    result = SemanticExecutionGraphScheduler(plan, providers).execute({"request": 1})

    cells = result["cellTestimony"]
    assert result["disposition"] == "completed"
    assert (cells[0]["outcomeVariant"], cells[0]["disposition"], cells[0]["outcomeClassification"]) == (
        "FAILURE", "completed", "failure",
    )
    assert cells[1]["outcomeVariant"] == "FAILURE"
    assert "outcomeClassification" not in cells[1]
    assert cells[2]["outcomeClassification"] == "success"


def test_declared_semantic_address_and_display_entry_attach_to_testimony() -> None:
    plan = _altitude_plan(
        classifications={"cell:mechanic": {"FAILURE": "failure"}},
        variants={"cell:mechanic": ["SUCCESS", "FAILURE"]},
    )
    providers = _altitude_providers()
    providers["provider:cell:mechanic"] = lambda _value, _context: {
        "outcomeValue": {"stage": "mechanic"},
        "outcomeVariant": "FAILURE",
    }

    result = SemanticExecutionGraphScheduler(plan, providers).execute({"request": 1})

    cells = result["cellTestimony"]
    assert [entry["semanticAddress"] for entry in cells] == [
        "fixture/cell:mechanic", "fixture/cell:provider", "fixture/cell:physical",
    ]
    assert cells[0]["display"]["entry"] == {
        "status": "failed", "text": "fixture/cell:mechanic",
    }
    assert cells[1]["display"]["entry"]["status"] == "completed"
    assert cells[2]["display"]["entry"]["status"] == "completed"
    for entry in cells:
        assert entry["display"]["entry"]["text"] == entry["semanticAddress"]
    assert result["edgeTestimony"][0]["semanticAddress"] == "fixture/cell:provider"
    assert result["edgeTestimony"][0]["display"]["entry"] == {
        "status": "completed", "text": "fixture/cell:provider", "admission": "admitted",
    }


def test_observational_physical_cell_passes_the_provider_outcome_without_a_second_call() -> None:
    provider_outcome = {
        "stage": "provider",
        "reachedStage": "response-complete",
        "exchangeCount": 1,
        "transportDisposition": "completed",
        "redactionVerified": True,
        "httpStatus": 429,
    }
    calls: list[str] = []
    now = [0.0]

    def provider(_: object, __: GraphExecutionContext) -> dict[str, object]:
        now[0] += 50
        calls.append("provider")
        return {"outcomeValue": dict(provider_outcome), "outcomeVariant": "SUCCESS"}

    def mechanic(_: object, __: GraphExecutionContext) -> dict[str, object]:
        calls.append("mechanic")
        return {"outcomeValue": {"stage": "mechanic"}}

    def physical(_: object, __: GraphExecutionContext) -> dict[str, object]:
        calls.append("physical")
        return {"outcomeValue": {"stage": "physical"}}

    plan = _altitude_plan(classifications={"cell:physical": {"SUCCESS": "success"}})
    graph = plan["canonicalGraph"]
    graph["decompositions"] = [{
        "parentCellId": "cell:mechanic",
        "entryCellIds": ["cell:provider"],
        "exitCellIds": ["cell:physical"],
        "returnBindingAuthorityId": "binding:return:cell:mechanic",
    }]
    physical_cell = next(cell for cell in graph["cells"] if cell["cellId"] == "cell:physical")
    physical_cell["parentCellId"] = "cell:provider"
    physical_cell["execution"]["observational"] = True
    del physical_cell["terminal"]
    graph["edges"] = [edge for edge in graph["edges"] if edge["edgeId"] != "edge:mechanic-to-provider"]
    graph["edges"].append({
        "edgeId": "edge:return:physical-to-mechanic",
        "kind": "return",
        "from": {"cellId": "cell:physical", "portId": "cell:physical:outcome"},
        "to": {"cellId": "cell:mechanic", "portId": "cell:mechanic:outcome"},
        "edgeContractId": "provider-evidence.v1",
        "authorityDigest": "sha256:" + "b" * 64,
        "sourcePointers": ["fixture.json#/edge:return:physical-to-mechanic"],
    })
    plan["canonicalGraphDigest"] = digest(graph)
    plan["realizationOverlay"]["canonicalGraphDigest"] = plan["canonicalGraphDigest"]

    result = SemanticExecutionGraphScheduler(plan, {
        "provider:cell:mechanic": mechanic,
        "provider:cell:provider": provider,
        "provider:cell:physical": physical,
    }, monotonic=lambda: now[0]).execute({"request": 1})

    assert calls == ["provider"]
    assert result["outcome"] == provider_outcome
    assert result["outcomeVariant"] == "SUCCESS"
    assert [item["cellId"] for item in result["cellTestimony"]] == [
        "cell:provider", "cell:physical", "cell:mechanic",
    ]
    physical_testimony = result["cellTestimony"][1]
    assert physical_testimony["providerEvidence"] == {
        "reachedStage": "response-complete",
        "exchangeCount": 1,
        "transportDisposition": "completed",
        "redactionVerified": True,
        "httpStatus": 429,
    }
    assert physical_testimony["outcomeClassification"] == "success"

    assert result["cellTestimony"][0]["durationMilliseconds"] == 50
    assert result["cellTestimony"][2]["durationMilliseconds"] == 50


# ---- concurrent dispatch (graph v2 / plan v4) ----

_DISPATCH_DIGEST = "sha256:" + "f" * 64
_ZERO_DIGEST = "sha256:" + "0" * 64


def _dispatch_vector(vector_id: str) -> dict[str, Any]:
    repository_root = Path(__file__).resolve().parents[4]
    corpus = json.loads((repository_root / "conformance/corpus/sej/graph-dispatch.v1.json").read_text())
    # The graph-dispatch suite's vector, as the scheduler fixtures read it.
    step = next(vector for vector in corpus["vectors"] if vector["vectorId"] == vector_id)["steps"][0]
    return {"id": vector_id, "entry": step["input"]["entry"], "input": step["input"]["input"],
            "expected": step["expected"].get("value"), "refused": step["expected"].get("refusal")}


def _dispatch_cell(
    cell_id: str,
    *,
    altitude: str = "mechanic",
    parent_cell_id: str | None = None,
    kind: str = "mechanic",
    authority_id: str | None = None,
    with_provider: bool = True,
    variants: tuple[str, ...] = ("SUCCESS", "FAILURE"),
) -> dict[str, Any]:
    return {
        "cellId": cell_id,
        "semanticAddress": f"fixture/{cell_id}",
        "altitude": altitude,
        "parentCellId": parent_cell_id,
        "input": {"portId": f"{cell_id}:input", "contractId": "semantic-value.v1"},
        "execution": {
            "kind": kind,
            "authorityId": authority_id or f"operation:{cell_id}",
            "authorityDigest": _DISPATCH_DIGEST,
            "protocolRef": "cell-execution-protocol.v1",
            **({"providerSlotId": f"slot:{cell_id}"} if with_provider else {}),
        },
        "outcome": {"portId": f"{cell_id}:outcome", "contractId": "semantic-value.v1", "variants": list(variants)},
        "sourcePointers": [f"fixture.json#/{cell_id}"],
        "sourceAuthorityDigests": [_DISPATCH_DIGEST],
    }


def _dispatch_edge(
    edge_id: str,
    kind: str,
    from_cell_id: str,
    to_cell_id: str,
    *,
    group_id: str | None = None,
    join_slot_id: str | None = None,
) -> dict[str, Any]:
    return {
        "edgeId": edge_id,
        "kind": kind,
        "from": {"cellId": from_cell_id, "portId": f"{from_cell_id}:outcome"},
        "to": {"cellId": to_cell_id, "portId": f"{to_cell_id}:outcome" if kind == "return" else f"{to_cell_id}:input"},
        "edgeContractId": "semantic-value.v1",
        "authorityDigest": _DISPATCH_DIGEST,
        "sourcePointers": [f"fixture.json#/{edge_id}"],
        **({"groupId": group_id} if group_id else {}),
        **({"joinSlotId": join_slot_id} if join_slot_id else {}),
    }


def _dispatch_plan(graph: dict[str, Any], *, plan_type: str = "consumer-execution-embodiment-plan.v4") -> dict[str, Any]:
    graph_digest = digest(graph)
    return {
        "executionEmbodimentPlanType": plan_type,
        "target": "python",
        "canonicalGraph": graph,
        "canonicalGraphDigest": graph_digest,
        "realizationOverlay": {
            "overlayType": "execution-graph-realization-overlay.v1",
            "overlayId": f"overlay:{graph['graphId']}:python",
            "graphId": graph["graphId"],
            "canonicalGraphDigest": graph_digest,
            "targetId": "python",
            "providerBindings": [
                {
                    "slotId": slot["slotId"],
                    "cellId": slot["cellId"],
                    "mechanicId": slot["mechanicId"],
                    "providerProfileId": f"provider:{slot['cellId']}",
                    "providerProfileDigest": _ZERO_DIGEST,
                    "implementationRef": "fixture-provider",
                }
                for slot in graph["requiredProviderSlots"]
            ],
            "physicalCells": [],
            "physicalEdges": [],
        },
    }


def _required_provider_slots(cells: list[dict[str, Any]]) -> list[dict[str, Any]]:
    return [
        {
            "slotId": cell["execution"]["providerSlotId"],
            "cellId": cell["cellId"],
            "mechanicId": "fixture-provider",
            "profileConstraints": ["profile-bound"],
        }
        for cell in cells
        if "providerSlotId" in cell["execution"]
    ]


def _build_dispatch_plan(
    legs: list[str],
    *,
    mode: str = "concurrent",
    capacity: int = 2,
    effect_permits: int = 2,
    deadline_ms: int | None = None,
    plan_type: str = "consumer-execution-embodiment-plan.v4",
) -> dict[str, Any]:
    cells = [_dispatch_cell("cell:root")]
    edges: list[dict[str, Any]] = []
    broadcast_edges: list[str] = []
    join_edges: list[str] = []
    for leg in legs:
        cells.append(_dispatch_cell(f"cell:{leg}"))
        broadcast_edges.append(f"enter-{leg}")
        join_edges.extend([f"settle-{leg}", f"fail-{leg}"])
        edges.append(_dispatch_edge(f"enter-{leg}", "broadcast", "cell:root", f"cell:{leg}", group_id="dispatch-pair"))
        edges.append(_dispatch_edge(f"settle-{leg}", "join", f"cell:{leg}", "cell:join", group_id="collect-pair", join_slot_id=leg))
        edges.append(_dispatch_edge(f"fail-{leg}", "failure", f"cell:{leg}", "cell:join", group_id="collect-pair", join_slot_id=leg))
    cells.append(_dispatch_cell("cell:join"))
    budget: dict[str, Any] = {"maximumInFlightEffects": effect_permits}
    if deadline_ms is not None:
        budget["deadlineMs"] = deadline_ms
    graph: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v2",
        "graphId": "graph:concurrent-dispatch",
        "graphVersion": "2.0.0",
        "rootCellId": "cell:root",
        "authority": {"capabilityId": "concurrent-dispatch", "authorityDigest": _DISPATCH_DIGEST, "sourceRefs": ["fixture.json"]},
        "requiredExecutionFeatures": ["declared-concurrent-dispatch.v1"],
        "readyArbitration": "causal-activation-order.v1",
        "executionBudget": budget,
        "dispatchAuthorities": [{
            "dispatchAuthorityId": "dispatch-pair.v1",
            "mode": mode,
            "legCount": len(legs),
            "maximumActiveBranches": capacity,
            "maximumInFlightEffects": effect_permits,
            "readyOrder": "declared-edge-order",
            "branchFailure": "collect",
            "ownership": "join-before-return",
        }],
        "edgeGroups": [
            {
                "groupId": "dispatch-pair",
                "kind": "broadcast",
                "policy": "all",
                "edgeIds": broadcast_edges,
                "dispatchAuthorityId": "dispatch-pair.v1",
                "completionJoinGroupId": "collect-pair",
            },
            {
                "groupId": "collect-pair",
                "kind": "join",
                "policy": "all-required",
                "edgeIds": join_edges,
                "joinCellId": "cell:join",
                "requiredSlotIds": list(legs),
            },
        ],
        "cells": cells,
        "edges": edges,
        "decompositions": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": _required_provider_slots(cells),
    }
    return _dispatch_plan(graph, plan_type=plan_type)


# A graph-v2 broadcast whose legs are scenario cells: each leg decomposes into
# a provider entry plus a descendant junction, and the leg scenario routes its
# declared join settlement after the descendant return. The provider therefore
# starts inside a decomposition, not on the direct broadcast leg token.
def _build_decomposed_dispatch_plan(
    legs: list[str],
    *,
    mode: str = "concurrent",
    capacity: int = 2,
    effect_permits: int = 2,
) -> dict[str, Any]:
    cells = [_dispatch_cell("cell:root")]
    edges: list[dict[str, Any]] = []
    decompositions: list[dict[str, Any]] = []
    broadcast_edges: list[str] = []
    join_edges: list[str] = []
    for leg in legs:
        cells.append(_dispatch_cell(
            f"cell:scenario:{leg}", altitude="scenario", kind="scenario",
            authority_id=f"operation:cell:scenario:{leg}", with_provider=False,
        ))
        cells.append(_dispatch_cell(f"cell:{leg}", parent_cell_id=f"cell:scenario:{leg}"))
        cells.append(_dispatch_cell(
            f"cell:tail:{leg}", parent_cell_id=f"cell:scenario:{leg}", kind="junction",
            authority_id="junction:single-route.v1", with_provider=False, variants=("SUCCESS",),
        ))
        broadcast_edges.append(f"enter-{leg}")
        join_edges.extend([f"settle-{leg}", f"fail-{leg}"])
        decompositions.append({
            "parentCellId": f"cell:scenario:{leg}",
            "entryCellIds": [f"cell:{leg}"],
            "exitCellIds": [f"cell:tail:{leg}"],
            "returnBindingAuthorityId": f"binding:return:cell:scenario:{leg}",
        })
        edges.append(_dispatch_edge(f"enter-{leg}", "broadcast", "cell:root", f"cell:scenario:{leg}", group_id="dispatch-pair"))
        edges.append(_dispatch_edge(f"work-{leg}", "sequence", f"cell:{leg}", f"cell:tail:{leg}"))
        edges.append(_dispatch_edge(f"return-{leg}", "return", f"cell:tail:{leg}", f"cell:scenario:{leg}"))
        edges.append(_dispatch_edge(f"settle-{leg}", "join", f"cell:scenario:{leg}", "cell:join", group_id="collect-pair", join_slot_id=leg))
        edges.append(_dispatch_edge(f"fail-{leg}", "failure", f"cell:{leg}", "cell:join", group_id="collect-pair", join_slot_id=leg))
    cells.append(_dispatch_cell("cell:join"))
    graph: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v2",
        "graphId": "graph:decomposed-dispatch",
        "graphVersion": "2.0.0",
        "rootCellId": "cell:root",
        "authority": {"capabilityId": "decomposed-dispatch", "authorityDigest": _DISPATCH_DIGEST, "sourceRefs": ["fixture.json"]},
        "requiredExecutionFeatures": ["declared-concurrent-dispatch.v1"],
        "readyArbitration": "causal-activation-order.v1",
        "executionBudget": {"maximumInFlightEffects": effect_permits},
        "dispatchAuthorities": [{
            "dispatchAuthorityId": "dispatch-pair.v1",
            "mode": mode,
            "legCount": len(legs),
            "maximumActiveBranches": capacity,
            "maximumInFlightEffects": effect_permits,
            "readyOrder": "declared-edge-order",
            "branchFailure": "collect",
            "ownership": "join-before-return",
        }],
        "edgeGroups": [
            {
                "groupId": "dispatch-pair",
                "kind": "broadcast",
                "policy": "all",
                "edgeIds": broadcast_edges,
                "dispatchAuthorityId": "dispatch-pair.v1",
                "completionJoinGroupId": "collect-pair",
            },
            {
                "groupId": "collect-pair",
                "kind": "join",
                "policy": "all-required",
                "edgeIds": join_edges,
                "joinCellId": "cell:join",
                "requiredSlotIds": list(legs),
            },
        ],
        "cells": cells,
        "edges": edges,
        "decompositions": decompositions,
        "recurrenceAuthorities": [],
        "requiredProviderSlots": _required_provider_slots(cells),
    }
    return _dispatch_plan(graph)


def _build_provider_descent_plan(legs: list[str]) -> dict[str, Any]:
    cells = [_dispatch_cell("cell:root")]
    edges: list[dict[str, Any]] = []
    broadcast_edges: list[str] = []
    join_edges: list[str] = []
    for leg in legs:
        cells.append(_dispatch_cell(f"cell:provider:{leg}", altitude="provider", authority_id=f"provider:{leg}"))
        cells.append(_dispatch_cell(
            f"cell:physical:{leg}", altitude="physical",
            parent_cell_id=f"cell:provider:{leg}", authority_id=f"physical:{leg}",
        ))
        broadcast_edges.append(f"enter-{leg}")
        join_edges.extend([f"settle-{leg}", f"fail-{leg}"])
        edges.append(_dispatch_edge(f"enter-{leg}", "broadcast", "cell:root", f"cell:provider:{leg}", group_id="dispatch-pair"))
        edges.append(_dispatch_edge(f"descent-{leg}", "sequence", f"cell:provider:{leg}", f"cell:physical:{leg}"))
        edges.append(_dispatch_edge(f"settle-{leg}", "join", f"cell:physical:{leg}", "cell:join", group_id="collect-pair", join_slot_id=leg))
        edges.append(_dispatch_edge(f"fail-{leg}", "failure", f"cell:provider:{leg}", "cell:join", group_id="collect-pair", join_slot_id=leg))
    cells.append(_dispatch_cell("cell:join"))
    graph: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v2",
        "graphId": "graph:provider-descent-dispatch",
        "graphVersion": "2.0.0",
        "rootCellId": "cell:root",
        "authority": {"capabilityId": "provider-descent-dispatch", "authorityDigest": _DISPATCH_DIGEST, "sourceRefs": ["fixture.json"]},
        "requiredExecutionFeatures": ["declared-concurrent-dispatch.v1"],
        "readyArbitration": "causal-activation-order.v1",
        "executionBudget": {"maximumInFlightEffects": 2},
        "dispatchAuthorities": [{
            "dispatchAuthorityId": "dispatch-pair.v1",
            "mode": "concurrent",
            "legCount": len(legs),
            "maximumActiveBranches": 2,
            "maximumInFlightEffects": 2,
            "readyOrder": "declared-edge-order",
            "branchFailure": "collect",
            "ownership": "join-before-return",
        }],
        "edgeGroups": [
            {
                "groupId": "dispatch-pair",
                "kind": "broadcast",
                "policy": "all",
                "edgeIds": broadcast_edges,
                "dispatchAuthorityId": "dispatch-pair.v1",
                "completionJoinGroupId": "collect-pair",
            },
            {
                "groupId": "collect-pair",
                "kind": "join",
                "policy": "all-required",
                "edgeIds": join_edges,
                "joinCellId": "cell:join",
                "requiredSlotIds": list(legs),
            },
        ],
        "cells": cells,
        "edges": edges,
        "decompositions": [],
        "recurrenceAuthorities": [],
        "requiredProviderSlots": _required_provider_slots(cells),
    }
    return _dispatch_plan(graph)


def _v2_compilation_sources(**extra: Any) -> dict[str, Any]:
    sources: dict[str, Any] = {
        "graphType": "sda-semantic-execution-graph.v2",
        "capability": {"capabilityId": "dispatch-v2", "rootScenarioId": "root"},
        "requiredExecutionFeatures": ["declared-concurrent-dispatch.v1"],
        "readyArbitration": "causal-activation-order.v1",
        "executionBudget": {"maximumInFlightEffects": 2},
        "scenarios": [{
            "scenarioId": "root",
            "input": {"inputId": "in", "contract": {"contractId": "in.v1"}},
            "event": {"eventId": "event", "executionAuthorityId": "root.v1"},
            "outcome": {"outcomeId": "out", "contract": {"contractId": "out.v1"}, "terminal": True},
        }],
        "transitions": [],
        "executionAuthorities": [{
            "id": "root.v1",
            "owningScenarioId": "root",
            "operations": [{
                "kind": "invoke-port",
                "operationId": "root.op",
                "cellId": "cell:root.op",
                "portId": "transform-port",
                "providerSlotId": "slot:root.op",
                "inputContractId": "in.v1",
                "outcomeContractId": "out.v1",
            }],
        }],
        "interfaceAuthority": {
            "interfaceAuthorityType": "consumer-interface-authority.v1",
            "portBindings": [{
                "portId": "transform-port",
                "platformCapabilityId": "sda-declarative-value-port.v1",
                "configuration": {"outcome": {"carrierType": "out.v1"}},
            }],
        },
    }
    sources.update(extra)
    return sources


async def _wait_for(condition: Any, what: str, timeout: float = 5.0) -> None:
    deadline = time.monotonic() + timeout
    while not condition():
        if time.monotonic() > deadline:
            raise AssertionError(f"Timed out waiting for {what}.")
        await asyncio.sleep(0.005)


class _DispatchHarness:
    def __init__(self, legs: list[str], *, failing: str | None = None) -> None:
        self.starts: list[str] = []
        self.completed: set[str] = set()
        self.live = 0
        self.max_observed = 0
        self.started = {leg: asyncio.Event() for leg in legs}
        self.released = {leg: asyncio.Event() for leg in legs}
        self.settled = {leg: asyncio.Event() for leg in legs}
        self.providers: dict[str, DispatchProvider] = {
            "provider:cell:root": self._root,
            "provider:cell:join": self._join,
        }
        for leg in legs:
            self.providers[f"provider:cell:{leg}"] = self._failing(leg) if leg == failing else self._gated(leg)

    @staticmethod
    async def _root(_input: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
        return {"outcomeValue": {"branch": "root"}, "outcomeVariant": "SUCCESS"}

    @staticmethod
    async def _join(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
        return {"outcomeValue": input_value, "outcomeVariant": "SUCCESS"}

    def _gated(self, leg: str) -> DispatchProvider:
        async def provider(_input: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
            self.starts.append(leg)
            self.live += 1
            self.max_observed = max(self.max_observed, self.live)
            self.started[leg].set()
            try:
                await self.released[leg].wait()
            finally:
                self.live -= 1
                self.completed.add(leg)
                self.settled[leg].set()
            return {"outcomeValue": {"branch": leg}, "outcomeVariant": "SUCCESS"}
        return provider

    def _failing(self, leg: str) -> DispatchProvider:
        async def provider(_input: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
            self.starts.append(leg)
            self.started[leg].set()
            self.completed.add(leg)
            self.settled[leg].set()
            raise RuntimeError(f"declared failure from {leg}")
        return provider


def _settlement_slots(result: dict[str, Any]) -> list[str]:
    return [str(item["slotId"]) for item in result["outcome"]]


# ---- shared SEJ admission and refusals ----

def test_graph_v2_plan_admission_stores_the_shared_sej_ruling_before_any_provider_runs() -> None:
    plan = _build_dispatch_plan(["a", "p"])
    calls: list[JsonValue] = []

    async def provider(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
        calls.append(input_value)
        return {"outcomeValue": None, "outcomeVariant": "SUCCESS"}

    scheduler = SemanticExecutionGraphScheduler(plan, {"provider:cell:root": provider})
    assert scheduler.plan_type == "consumer-execution-embodiment-plan.v4"
    assert scheduler.dispatch_admission == _dispatch_vector("admits-concurrent-pair")["expected"]
    assert calls == []


def test_shared_dispatch_refusals_propagate_their_exact_codes() -> None:
    refusal_codes = [
        ("refuses-unknown-mode", "DISPATCH_MODE_UNSUPPORTED"),
        ("refuses-concurrent-capacity-below-two", "DISPATCH_CAPACITY_INSUFFICIENT"),
        ("refuses-serial-capacity-not-one", "DISPATCH_BOUNDS_INVALID"),
        ("refuses-ready-order-not-declared", "DISPATCH_READY_ORDER_UNSUPPORTED"),
        ("refuses-branch-failure-not-collect", "DISPATCH_BRANCH_FAILURE_UNSUPPORTED"),
        ("refuses-ownership-not-join-before-return", "DISPATCH_OWNERSHIP_UNSUPPORTED"),
    ]
    for vector_id, code in refusal_codes:
        input_value = _dispatch_vector(vector_id)["input"]
        with pytest.raises(Exception) as error:
            admit_dispatch(input_value["dispatchAuthorities"], input_value["requiredExecutionFeatures"])
        assert getattr(error.value, "code", None) == code, vector_id
    with pytest.raises(Exception) as feature_error:
        admit_dispatch(_dispatch_vector("admits-concurrent-pair")["input"]["dispatchAuthorities"], ["undeclared-feature.v1"])
    assert getattr(feature_error.value, "code", None) == "DISPATCH_FEATURE_UNSUPPORTED"
    above_ceiling = copy.deepcopy(_dispatch_vector("admits-concurrent-pair")["input"]["dispatchAuthorities"])
    above_ceiling[0]["maximumActiveBranches"] = 9
    above_ceiling[0]["maximumInFlightEffects"] = 9
    with pytest.raises(Exception) as ceiling_error:
        admit_dispatch(above_ceiling, ["declared-concurrent-dispatch.v1"])
    assert getattr(ceiling_error.value, "code", None) == "DISPATCH_CAPACITY_INSUFFICIENT"
    # The shared entries this host exposes are the pinned authority's entries.
    planned = _dispatch_vector("plans-concurrent-up-to-capacity")["input"]
    assert plan_dispatch(
        planned["dispatchAuthority"], planned["ready"], planned["activeCount"],
        planned["availableBranchPermits"], planned["availableEffectPermits"],
        planned["cancelled"], planned["deadlineExpired"],
    ) == _dispatch_vector("plans-concurrent-up-to-capacity")["expected"]
    reduced = _dispatch_vector("settles-last-required-admits")["input"]
    assert reduce_completion(
        reduced["dispatchAuthority"], reduced["joinAuthority"], reduced["completion"], reduced["state"],
    ) == _dispatch_vector("settles-last-required-admits")["expected"]
    joined = _dispatch_vector("join-admits-when-all-present")["input"]
    assert admit_join(joined["joinAuthority"], joined["slots"]) == _dispatch_vector("join-admits-when-all-present")["expected"]


def test_the_accepted_graph_and_plan_pairs_are_exact() -> None:
    v2_plan = _build_dispatch_plan(["a", "p"])
    v2_under_v3 = {**v2_plan, "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v3"}
    with pytest.raises(ValueError, match="GRAPH_SCHEDULER_REQUIRES_PLAN_V4"):
        SemanticExecutionGraphScheduler(v2_under_v3, {})
    v1_plan = _altitude_plan()
    v1_scheduler = SemanticExecutionGraphScheduler(v1_plan, _altitude_providers())
    assert v1_scheduler.plan_type == "consumer-execution-embodiment-plan.v3"
    assert v1_scheduler.dispatch_admission is None
    v1_under_v4 = {**v1_plan, "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v4"}
    with pytest.raises(ValueError, match="GRAPH_SCHEDULER_REQUIRES_PLAN_V3"):
        SemanticExecutionGraphScheduler(v1_under_v4, {})
    unknown_plan = {**v1_plan, "executionEmbodimentPlanType": "consumer-execution-embodiment-plan.v9"}
    with pytest.raises(ValueError, match="GRAPH_SCHEDULER_REQUIRES_PLAN_V3"):
        SemanticExecutionGraphScheduler(unknown_plan, {})


# ---- concurrent coordinator ----

def test_concurrent_broadcast_starts_both_branches_before_either_is_released() -> None:
    async def scenario() -> None:
        plan = _build_dispatch_plan(["a", "p"])
        harness = _DispatchHarness(["a", "p"])
        scheduler = SemanticExecutionGraphScheduler(plan, harness.providers)
        execution = asyncio.ensure_future(scheduler.execute_async({"request": 1}))

        await _wait_for(lambda: len(harness.starts) == 2, "both branches to start")
        assert harness.starts == ["a", "p"]
        assert not execution.done()

        harness.released["a"].set()
        await harness.settled["a"].wait()
        await asyncio.sleep(0.02)
        assert not execution.done()
        assert "a" in harness.completed
        assert "p" not in harness.completed
        assert harness.starts == ["a", "p"]

        harness.released["p"].set()
        result = await execution
        assert result["disposition"] == "completed"
        assert _settlement_slots(result) == ["a", "p"]
        assert all(item["settlement"]["disposition"] == "completed" and item["settlement"]["terminal"] is True for item in result["outcome"])

    asyncio.run(scenario())


def test_serial_authority_gates_decomposed_scenario_legs_until_settlement_commits() -> None:
    async def scenario() -> None:
        plan = _build_decomposed_dispatch_plan(["a", "p"], mode="serial", capacity=1, effect_permits=2)
        harness = _DispatchHarness(["a", "p"])
        settlements: list[str] = []

        def on_testimony(entry: dict[str, Any]) -> None:
            if entry.get("testimonyType") == "edge-execution-testimony.v1" and entry.get("edgeId") in ("settle-a", "settle-p"):
                settlements.append(str(entry["edgeId"]))

        scheduler = SemanticExecutionGraphScheduler(plan, harness.providers, on_testimony=on_testimony)
        execution = asyncio.ensure_future(scheduler.execute_async({"request": 1}))

        await _wait_for(lambda: len(harness.starts) == 1, "the first decomposed serial leg to start")
        assert harness.starts == ["a"]
        # Guard: a pre-fix scheduler released the leg scope when the descendant
        # provider returned, so leg P's provider would start here without leg
        # A's settlement contribution. The serial scope must still be held by A.
        await asyncio.sleep(0.15)
        assert harness.starts == ["a"]
        assert "p" not in harness.completed
        assert not execution.done()

        harness.released["a"].set()
        await _wait_for(lambda: len(harness.starts) == 2, "the next decomposed leg after settlement")
        assert harness.starts == ["a", "p"]
        assert "settle-a" in settlements
        assert "settle-p" not in settlements

        harness.released["p"].set()
        result = await execution
        assert result["disposition"] == "completed"
        assert _settlement_slots(result) == ["a", "p"]
        assert settlements == ["settle-a", "settle-p"]

    asyncio.run(scenario())


def test_concurrent_authority_overlaps_decomposed_scenario_legs_with_per_activation_input() -> None:
    async def scenario() -> None:
        plan = _build_decomposed_dispatch_plan(["a", "p"], mode="concurrent", capacity=2, effect_permits=2)
        harness = _DispatchHarness(["a", "p"])
        settlements: list[str] = []
        settle_p_committed = asyncio.Event()

        def on_testimony(entry: dict[str, Any]) -> None:
            if entry.get("testimonyType") != "edge-execution-testimony.v1":
                return
            if entry.get("edgeId") in ("settle-a", "settle-p"):
                settlements.append(str(entry["edgeId"]))
            if entry.get("edgeId") == "settle-p":
                settle_p_committed.set()

        scheduler = SemanticExecutionGraphScheduler(plan, harness.providers, on_testimony=on_testimony)
        execution = asyncio.ensure_future(scheduler.execute_async({"request": 1}))

        await _wait_for(lambda: len(harness.starts) == 2, "both decomposed branches to start")
        assert harness.starts == ["a", "p"]

        harness.released["p"].set()
        await settle_p_committed.wait()
        assert "a" not in harness.completed
        assert "settle-a" not in settlements
        harness.released["a"].set()
        result = await execution
        assert result["disposition"] == "completed"
        assert _settlement_slots(result) == ["a", "p"]
        assert settlements == ["settle-p", "settle-a"]

    asyncio.run(scenario())


def test_concurrent_dispatch_never_exceeds_the_declared_bounds_or_declared_order() -> None:
    async def scenario() -> None:
        plan = _build_dispatch_plan(["a", "b", "c"], mode="concurrent", capacity=2, effect_permits=2)
        harness = _DispatchHarness(["a", "b", "c"])
        scheduler = SemanticExecutionGraphScheduler(plan, harness.providers)
        execution = asyncio.ensure_future(scheduler.execute_async({"request": 1}))

        await _wait_for(lambda: len(harness.starts) == 2, "the declared branch capacity to fill")
        assert harness.starts == ["a", "b"]
        assert harness.max_observed == 2

        harness.released["a"].set()
        await _wait_for(lambda: len(harness.starts) == 3, "the third leg after a release")
        assert harness.starts == ["a", "b", "c"]
        assert harness.max_observed <= 2

        harness.released["b"].set()
        harness.released["c"].set()
        result = await execution
        assert harness.max_observed == 2
        assert _settlement_slots(result) == ["a", "b", "c"]

    asyncio.run(scenario())


def test_a_failed_branch_settles_collect_without_cancelling_its_sibling() -> None:
    async def scenario() -> None:
        plan = _build_dispatch_plan(["a", "p"])
        harness = _DispatchHarness(["a", "p"], failing="a")
        scheduler = SemanticExecutionGraphScheduler(plan, harness.providers)
        execution = asyncio.ensure_future(scheduler.execute_async({"request": 1}))

        await _wait_for(lambda: len(harness.starts) == 2, "both branches to start")
        harness.released["p"].set()
        result = await execution

        assert result["disposition"] == "completed"
        assert _settlement_slots(result) == ["a", "p"]
        assert result["outcome"][0]["settlement"]["disposition"] == "failed"
        assert result["outcome"][0]["settlement"]["terminal"] is True
        assert result["outcome"][1]["settlement"]["disposition"] == "completed"
        assert "p" in harness.completed

    asyncio.run(scenario())


def test_the_deadline_stops_new_starts_and_drains_started_work() -> None:
    async def scenario() -> None:
        plan = _build_dispatch_plan(["a", "b", "c"], mode="concurrent", capacity=2, effect_permits=2, deadline_ms=1)
        harness = _DispatchHarness(["a", "b", "c"])
        clock = [0.0]
        scheduler = SemanticExecutionGraphScheduler(plan, harness.providers, monotonic=lambda: clock[0])
        execution = asyncio.ensure_future(scheduler.execute_async({"request": 1}))

        await _wait_for(lambda: len(harness.starts) == 2, "the first two legs to start")
        clock[0] = 1000.0
        harness.released["a"].set()
        harness.released["b"].set()

        with pytest.raises(RuntimeError, match="GRAPH_DISPATCH_DEADLINE_EXPIRED"):
            await execution
        assert harness.starts == ["a", "b"]
        assert "c" not in harness.starts
        assert "a" in harness.completed
        assert "b" in harness.completed

    asyncio.run(scenario())


# ---- compiler and graph-v1 regression ----

def test_concurrent_dispatch_reads_the_declared_provider_port_input_by_activation() -> None:
    async def scenario() -> None:
        plan = _build_provider_descent_plan(["a", "p"])
        received: dict[str, JsonValue] = {}

        async def root(_input: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
            return {"outcomeValue": {"request": 1}, "outcomeVariant": "SUCCESS"}

        def provider(leg: str) -> DispatchProvider:
            async def invoke(_input: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
                return {"outcomeValue": {"leg": leg, "from": "broadcast"}, "outcomeVariant": "SUCCESS"}
            return invoke

        def physical(leg: str) -> DispatchProvider:
            async def invoke(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
                received[leg] = input_value
                return {"outcomeValue": {"leg": leg, "received": input_value}, "outcomeVariant": "SUCCESS"}
            return invoke

        async def join(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
            return {"outcomeValue": input_value, "outcomeVariant": "SUCCESS"}

        providers: dict[str, DispatchProvider] = {"provider:cell:root": root, "provider:cell:join": join}
        for leg in ("a", "p"):
            providers[f"provider:cell:provider:{leg}"] = provider(leg)
            providers[f"provider:cell:physical:{leg}"] = physical(leg)

        result = await SemanticExecutionGraphScheduler(plan, providers).execute_async({"request": 1})

        # The physical cell executes the provider's declared port input, not the
        # provider's outcome routed on the descent edge.
        assert received == {"a": {"request": 1}, "p": {"request": 1}}
        assert result["disposition"] == "completed"
        assert _settlement_slots(result) == ["a", "p"]

    asyncio.run(scenario())


def test_compiler_v2_preserves_the_dispatch_declaration_and_compiler_v1_stays_unchanged() -> None:
    sources = _v2_compilation_sources(
        dispatchAuthorities=copy.deepcopy(_dispatch_vector("admits-concurrent-pair")["input"]["dispatchAuthorities"]),
    )
    compiler = SemanticExecutionGraphCompiler()
    compiled = compiler.compile(sources)["graph"]
    assert compiled["graphType"] == "sda-semantic-execution-graph.v2"
    assert compiled["requiredExecutionFeatures"] == sources["requiredExecutionFeatures"]
    assert compiled["readyArbitration"] == sources["readyArbitration"]
    assert compiled["executionBudget"] == sources["executionBudget"]
    assert compiled["dispatchAuthorities"] == sources["dispatchAuthorities"]

    forwarded = compilation_sources({
        "capability": {"capabilityId": "dispatch-v2", "rootScenarioId": "root"},
        "authorityGraph": {**copy.deepcopy(sources), "rootScenarioId": "root"},
    })
    for key in ("graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures", "readyArbitration"):
        assert forwarded[key] == sources[key], key

    v1_sources = copy.deepcopy(sources)
    for key in ("graphType", "requiredExecutionFeatures", "readyArbitration", "executionBudget", "dispatchAuthorities"):
        v1_sources.pop(key, None)
    v1_graph = compiler.compile(v1_sources)["graph"]
    assert v1_graph["graphType"] == "sda-semantic-execution-graph.v1"
    for key in ("dispatchAuthorities", "requiredExecutionFeatures", "readyArbitration", "executionBudget"):
        assert key not in v1_graph

    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((repository_root / "conformance/execution-graph/fixtures/graph-compilation.sources.json").read_text())
    fixture_graph = compiler.compile(fixture["sources"])["graph"]
    assert fixture_graph["graphType"] == "sda-semantic-execution-graph.v1"
    assert canonical_graph_digest(fixture_graph) == fixture["expectedGraphDigest"]


def test_a_compiled_graph_v2_executes_after_admission() -> None:
    async def scenario() -> None:
        graph = SemanticExecutionGraphCompiler().compile(_v2_compilation_sources())["graph"]
        plan = _dispatch_plan(graph)
        calls: list[JsonValue] = []

        async def provider(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
            calls.append(input_value)
            return {"outcomeValue": {"echo": input_value}, "outcomeVariant": "SUCCESS"}

        scheduler = SemanticExecutionGraphScheduler(plan, {"provider:cell:root.op": provider})
        assert scheduler.dispatch_admission is not None
        assert scheduler.dispatch_admission["status"] == "ADMITTED"
        result = await scheduler.execute_async({"request": 1})
        assert calls == [{"request": 1}]
        assert result["disposition"] == "completed"
        assert result["outcome"] == {"echo": {"request": 1}}

    asyncio.run(scenario())


def test_the_carrier_entry_stamps_plan_v4_and_preserves_the_dispatch_declaration() -> None:
    sources = _v2_compilation_sources(
        dispatchAuthorities=copy.deepcopy(_dispatch_vector("admits-concurrent-pair")["input"]["dispatchAuthorities"]),
    )
    graph = SemanticExecutionGraphCompiler().compile(sources)["graph"]
    calls: list[JsonValue] = []

    async def provider(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
        calls.append(input_value)
        return {"outcomeValue": {"echo": input_value}, "outcomeVariant": "SUCCESS"}

    result = execute_semantic_execution_graph(
        {
            "targetId": "python",
            "overlayBindings": [{
                "mechanicId": "sda-declarative-value-port.v1",
                "providerProfileId": "provider:cell:root.op",
                "providerProfileDigest": _ZERO_DIGEST,
                "implementationRef": "fixture-provider",
            }],
        },
        {"canonicalGraph": graph, "canonicalGraphDigest": digest(graph), "input": {"request": 1}},
        {"providers": {"provider:cell:root.op": provider}},
    )
    assert calls == [{"request": 1}]
    assert result["disposition"] == "completed"
    assert result["outcome"] == {"echo": {"request": 1}}


def test_graph_v1_plans_still_execute_byte_identically_on_the_serial_token_loop() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((repository_root / "conformance/execution-graph/fixtures/graph-host-effect.plan.v3.json").read_text())

    def provider(input_value: JsonValue, _context: GraphExecutionContext) -> dict[str, Any]:
        return {"outcomeValue": input_value, "outcomeVariant": "SUCCESS"}

    scheduler = SemanticExecutionGraphScheduler(fixture["plan"], {"host:effect-provider": provider})
    assert scheduler.plan_type == "consumer-execution-embodiment-plan.v3"
    assert scheduler.dispatch_admission is None
    result = scheduler.execute(fixture["input"], fixture["rootExecutionId"])
    assert result["disposition"] == "completed"
    assert result["outcome"] == fixture["input"]
    assert result["observedPathDigest"] == fixture["expected"]["observedPathDigest"]
    assert len(result["cellTestimony"]) == 2


def test_cell_and_edge_testimony_validate_against_their_declared_schemas() -> None:
    """Every testimony record the scheduler writes is admitted by its declared
    schema, as the C# and Node kernels' conformance proves for theirs."""

    from scenario_kernel.adapters.core import _matches_schema

    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((repository_root / "conformance/execution-graph/fixtures/cross-target-selection.plan.v3.json").read_text())
    documents: dict[str, Any] = {}
    for name in ("cell-execution-testimony.schema.json", "edge-execution-testimony.schema.json",
                 "execution-display-entry.schema.json", "semantic-primitives.schema.json",
                 "execution-fact-envelope.v1.schema.json"):
        schema = json.loads((repository_root / "kernel" / "schemas" / name).read_text(encoding="utf-8"))
        documents[name] = schema
        documents[str(schema["$id"])] = schema

    result = SemanticExecutionGraphScheduler(fixture["plan"], _cross_target_providers()).execute(
        fixture["input"], fixture["rootExecutionId"])

    assert len(result["cellTestimony"]) == 2 and len(result["edgeTestimony"]) == 1
    for record in result["cellTestimony"]:
        assert _matches_schema(documents["cell-execution-testimony.schema.json"], record, documents=documents), record
    for record in result["edgeTestimony"]:
        assert _matches_schema(documents["edge-execution-testimony.schema.json"], record, documents=documents), record
