"""The observation trace of each canonical execution-vector run.

Every fixture's execution, its disposition and the calls its ports receive are
held on every kernel by conformance/suites/scenario-execution*.v1.json. What
stays here is the trace the kernel emits through its observer (step order,
lineage, sequence, terminal status): every observation carries observedAt, a
reading of the kernel's own clock, so it waits on the clock becoming a host
port. The ports answer as each fixture prescribes, through the same JSON entry
the suites bind.
"""

from __future__ import annotations

import asyncio
import json
from pathlib import Path
from typing import Any

import pytest

from scenario_kernel.kernel.scenario_execution_entry import (
    ADMISSION_REJECTED,
    execute_generated_scenario,
    execute_scenario,
)

from .repository_paths import CORPUS_EXECUTION_DIRECTORY

FIXTURE_PATHS = sorted(CORPUS_EXECUTION_DIRECTORY.glob("*.json"))

# Mirrors kernel/contracts/execution/scenario-kernel-execution-vector.json.
CANONICAL_STEP_ORDER = [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition",
]


def _ports(fixture: dict[str, Any]) -> tuple[Any, Any, Any]:
    admissions = [fixture["admitInput"], *([fixture["admitOutcome"]] if "admitOutcome" in fixture else [])]

    def admit(_contract: object, _value: object) -> object:
        behavior = admissions.pop(0)
        if behavior["outcome"] == "reject":
            raise RuntimeError(f"{ADMISSION_REJECTED}: fixture-prescribed rejection")
        return behavior.get("admittedValue")

    def resolve(event: dict[str, Any]) -> object:
        return {"executionAuthorityId": event["executionAuthorityId"]}

    def execute(_authority: object, admitted_input: object) -> object:
        behavior = fixture.get("executeEventAuthority") or {"outcome": "succeed", "candidateOutcome": admitted_input}
        if behavior["outcome"] == "throw":
            raise RuntimeError("EXECUTION_FAILED: fixture-prescribed execution failure")
        return behavior.get("candidateOutcome")

    return admit, resolve, execute


@pytest.mark.parametrize("entry", [execute_scenario, execute_generated_scenario], ids=["kernel", "generated"])
@pytest.mark.parametrize("fixture_path", FIXTURE_PATHS, ids=lambda p: p.name)
def test_fixture_run_emits_a_canonical_trace(fixture_path: Path, entry: Any) -> None:
    fixture = json.loads(fixture_path.read_text(encoding="utf-8"))
    observations: list[Any] = []
    execution_id = f"{fixture['fixtureId']}.execution"
    asyncio.run(entry(
        fixture["scenario"],
        {"executionId": execution_id, "rootExecutionId": execution_id, "input": fixture["input"]},
        *_ports(fixture),
        observations.append,
    ))

    # The trace is an exact, gap-free prefix of the canonical vector, in
    # canonical order, every observation sharing this execution's lineage
    # (governance rules K011-K013, scenario-execution-observation.schema.json).
    observed_step_ids = [observation.step_id for observation in observations]
    assert len(observed_step_ids) > 0
    assert observed_step_ids == CANONICAL_STEP_ORDER[: len(observed_step_ids)]
    for index, observation in enumerate(observations):
        assert observation.execution_id == execution_id
        assert observation.root_execution_id == execution_id
        assert observation.scenario_id == fixture["scenario"]["scenarioId"]
        assert observation.sequence == index
        stopped_early = index == len(observations) - 1 and len(observed_step_ids) < len(CANONICAL_STEP_ORDER)
        assert (observation.status != "observed") if stopped_early else (observation.status == "observed")
