from __future__ import annotations

import asyncio
import hashlib


from scenario_kernel.adapters import load_memory_scenario


def _digest(content: str) -> str:
    return "sha256:" + hashlib.sha256(content.encode("utf-8")).hexdigest()


def _file(relative_path: str, content: str) -> dict[str, str]:
    return {"relativePath": relative_path, "content": content, "digest": _digest(content)}


BASE = "embodiments/cap-one/scenarios/demo-scenario/python"
BODY = BASE + "/body"


def _plan() -> dict[str, object]:
    return {
        "files": [
            _file(
                BODY + "/composition.py",
                "from .scenario import SCENARIO\n\n\ndef create_scenario(context):\n    return {'scenario': SCENARIO, 'context': context}\n",
            ),
            _file(BODY + "/scenario.py", "SCENARIO = 'demo'\n"),
        ],
        "receipts": [{"base": BASE, "plan": {"scenarioId": "demo"}}],
        "selectedScenarioId": "demo",
    }


def test_load_memory_scenario_compiles_a_body_from_the_resource_map() -> None:
    result = asyncio.run(load_memory_scenario(_plan()))
    assert result["create_scenario"]({"observer": None}) == {"scenario": "demo", "context": {"observer": None}}
    assert [access["id"] for access in result["accesses"]] == [
        "sidefx-memory://body/" + BODY + "/composition.py",
        "sidefx-memory://body/" + BODY + "/scenario.py",
    ]
    assert {module["id"] for module in result["modules"]} == {
        "sidefx-memory://body/" + BODY + "/composition.py",
        "sidefx-memory://body/" + BODY + "/scenario.py",
    }
    assert result["external_dependencies"] == []


