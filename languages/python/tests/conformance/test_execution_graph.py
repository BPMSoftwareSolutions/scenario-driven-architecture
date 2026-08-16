from __future__ import annotations

import json
from pathlib import Path

from scenario_kernel.platform.execution_graph import GraphExecutionContext, SemanticExecutionGraphScheduler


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
