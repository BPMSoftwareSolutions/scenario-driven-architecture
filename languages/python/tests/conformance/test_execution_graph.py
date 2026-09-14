from __future__ import annotations

import json
from pathlib import Path

from scenario_kernel.platform.execution_graph import GraphExecutionContext, JsonValue, SemanticExecutionGraphScheduler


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
