from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from scenario_kernel.platform.execution_graph import GraphExecutionContext, JsonValue, SemanticExecutionGraphScheduler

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
