"""How a value-graph cell answers its evaluated expression.

conformance/execution-graph/value-graph-cell-outcomes.v1.json, replayed by every
kernel: a null value is the cell's outcome and never a refusal; only a literal
with no value member is refused.
"""

from __future__ import annotations

import json
from typing import Any

import pytest

from scenario_kernel.adapters.semantic_execution_graph_mechanic_provider import create_mechanic_provider
from scenario_kernel.platform.execution_graph import GraphExecutionContext

from .repository_paths import REPOSITORY_ROOT

_FIXTURE: dict[str, Any] = json.loads(
    (REPOSITORY_ROOT / "conformance" / "execution-graph" / "value-graph-cell-outcomes.v1.json").read_text(encoding="utf-8")
)


@pytest.mark.parametrize("case", _FIXTURE["cases"], ids=[case["label"] for case in _FIXTURE["cases"]])
def test_a_value_graph_cell_answers_its_expression(case: dict[str, Any]) -> None:
    mechanic = case.get("cell") == "mechanic"
    context = GraphExecutionContext(
        "graph:fixture", "cell:fixture", "cell-execution:fixture", "execution:fixture",
        "sda-semantic-value-graph-provider.v1",
        case["expression"] if mechanic else {"binding": {"configuration": {"expression": case["expression"]}}},
        decomposition_input=case["input"] if mechanic else None,
        root_input=case["input"],
    )
    provider = create_mechanic_provider()
    if "notAdmitted" in case["outcome"]:
        with pytest.raises(Exception, match="^" + case["outcome"]["notAdmitted"] + "$"):
            provider(case["input"], context)
        return
    answered = provider(case["input"], context)
    assert answered["outcomeValue"] == case["outcome"]["value"]
