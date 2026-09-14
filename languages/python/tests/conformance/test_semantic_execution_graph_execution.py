from __future__ import annotations

import copy
import json
from pathlib import Path

from scenario_kernel.adapters import create_mechanic_provider, execute_semantic_execution_graph
from scenario_kernel.platform.execution_graph import GraphExecutionContext


def test_pure_mechanic_provider_evaluates_scheduler_shaped_cells() -> None:
    provider = create_mechanic_provider()
    read = provider(
        {"carrier": {"value": 7}},
        GraphExecutionContext("g", "cell:path", "e", "re", None, {"op": "path", "from": "input", "path": "carrier.value"}),
    )
    assert read["outcomeValue"] == 7  # type: ignore[index]
    built = provider(
        {"value": 2},
        GraphExecutionContext(
            "g", "cell:object", "e", "re", None,
            {"op": "object", "fields": {"doubled": {"op": "path", "from": "input", "path": "value"}}},
            decomposition_input={"value": 2}, root_input={"value": 2},
        ),
    )
    assert built["outcomeValue"] == {"doubled": 2}  # type: ignore[index]
    identity = provider({"kept": True}, GraphExecutionContext("g", "cell:identity", "e", "re", None, None))
    assert identity["outcomeValue"] == {"kept": True}  # type: ignore[index]


def test_carrier_callable_entry_executes_a_declared_graph() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())

    def body(element: object, _context: object) -> dict[str, object]:
        assert isinstance(element, dict)
        return {"outcomeValue": {"caseId": element["caseId"], "actual": element["actual"], "expected": element["expected"]}}

    def compare(results: object, _context: object) -> dict[str, object]:
        assert isinstance(results, list)
        return {
            "outcomeValue": {
                "passed": all(item["actual"] == item["expected"] for item in results),
                "cases": [item["caseId"] for item in results],
            }
        }

    result = execute_semantic_execution_graph(
        {},
        {"plan": fixture["plan"], "input": fixture["input"]},
        {
            "providers": {"provider:parity.fold:body": body, "provider:parity.compare": compare},
            "rootExecutionId": fixture["rootExecutionId"],
        },
    )

    assert result["disposition"] == "completed"
    assert result["outcome"] == {"passed": True, "cases": ["alpha", "beta", "gamma"]}
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


def test_execute_entry_backfills_a_missing_overlay_digest() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())
    plan = copy.deepcopy(fixture["plan"])
    del plan["realizationOverlay"]["canonicalGraphDigest"]
    configuration = {
        "rootExecutionId": fixture["rootExecutionId"],
        "providers": [
            {"providerProfileId": "provider:parity.fold:body", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "fold_body"},
            {"providerProfileId": "provider:parity.compare", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "compare"},
        ],
    }

    result = execute_semantic_execution_graph(
        configuration, {"plan": plan, "input": fixture["input"]}, {"sdaRoot": str(repository_root)}
    )

    assert result["disposition"] == "completed"
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"


def test_carrier_callable_entry_resolves_providers_declared_in_the_configuration() -> None:
    repository_root = Path(__file__).resolve().parents[4]
    fixture = json.loads((
        repository_root / "conformance/execution-graph/fixtures/for-each-parity.plan.v3.json"
    ).read_text())
    configuration = {
        "rootExecutionId": fixture["rootExecutionId"],
        "providers": [
            {"providerProfileId": "provider:parity.fold:body", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "fold_body"},
            {"providerProfileId": "provider:parity.compare", "module": "conformance/execution-graph/providers/parity_providers.py", "export": "compare"},
        ],
    }

    result = execute_semantic_execution_graph(
        configuration,
        {"plan": fixture["plan"], "input": fixture["input"]},
        {"sdaRoot": str(repository_root)},
    )

    assert result["disposition"] == "completed"
    assert result["outcome"] == {"passed": True, "cases": ["alpha", "beta", "gamma"]}
    assert result["observedPathDigest"] == "sha256:ce3a29784a10bc8414694afd727555a099c43247a9bbd8e8f9d414eb5a58fa8c"
