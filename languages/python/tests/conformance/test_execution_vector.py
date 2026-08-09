"""Runs every canonical fixture under conformance/corpus/execution/
through the real ScenarioKernel and the real DispositionResolver — only
the three adapter-variable steps (admit-input, execute-event-authority,
admit-outcome) are test doubles, driven strictly by what each fixture
prescribes. This is the same shared corpus the C# and Node embodiments
consume; nothing here is Python-specific except the harness running it.
"""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from scenario_kernel.kernel import DispositionResolver, ExecuteOptions, ScenarioKernel

from .expectation_catalog import resolve_expectation
from .fixture import ExecutionBehavior, load_fixture
from .fixture_driven_contract_validator import FixtureDrivenContractValidator
from .fixture_driven_semantic_executor import FixtureDrivenSemanticExecutor
from .passthrough_execution_authority_resolver import PassthroughExecutionAuthorityResolver
from .repository_paths import CORPUS_EXECUTION_DIRECTORY

FIXTURE_PATHS = sorted(CORPUS_EXECUTION_DIRECTORY.glob("*.json"))


@pytest.mark.parametrize("fixture_path", FIXTURE_PATHS, ids=lambda p: p.name)
def test_fixture_produces_the_expected_disposition(fixture_path: Path) -> None:
    fixture = load_fixture(fixture_path)
    expectation = resolve_expectation(fixture.expectation_id)
    assert fixture.fixture_id == expectation.fixture_id

    admission_behaviors = [fixture.admit_input]
    if fixture.admit_outcome is not None:
        admission_behaviors.append(fixture.admit_outcome)

    kernel = ScenarioKernel(
        contracts=FixtureDrivenContractValidator(admission_behaviors),
        authority_resolver=PassthroughExecutionAuthorityResolver(),
        executor=FixtureDrivenSemanticExecutor(fixture.execute_event_authority or ExecutionBehavior(outcome="succeed")),
        dispositions=DispositionResolver(),
    )

    result = asyncio.run(
        kernel.execute(
            fixture.scenario,
            ExecuteOptions(
                execution_id=f"{fixture.fixture_id}.execution",
                root_execution_id=f"{fixture.fixture_id}.execution",
                input=fixture.input,
            ),
        )
    )

    assert result.disposition == expectation.expected.disposition
