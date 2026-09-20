from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from scenario_kernel.platform.execution_graph import GraphExecutionContext, JsonValue, SemanticExecutionGraphScheduler, digest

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
