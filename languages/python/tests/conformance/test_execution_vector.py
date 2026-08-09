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
from .in_memory_execution_observer import InMemoryExecutionObserver
from .passthrough_execution_authority_resolver import PassthroughExecutionAuthorityResolver
from .repository_paths import CORPUS_EXECUTION_DIRECTORY

FIXTURE_PATHS = sorted(CORPUS_EXECUTION_DIRECTORY.glob("*.json"))

# Mirrors kernel/contracts/execution/scenario-kernel-execution-vector.json.
# Kept as a local literal rather than read from disk: this module already
# proves kernel BEHAVIOR against that same canonical instance via the
# fixture corpus, so re-deriving step order here is a second, independent
# check that the emitted trace agrees with what the fixture corpus already
# proved about disposition.
CANONICAL_STEP_ORDER = [
    "admit-input",
    "resolve-event-authority",
    "execute-event-authority",
    "admit-outcome",
    "resolve-disposition",
]


@pytest.mark.parametrize("fixture_path", FIXTURE_PATHS, ids=lambda p: p.name)
def test_fixture_produces_the_expected_disposition(fixture_path: Path) -> None:
    fixture = load_fixture(fixture_path)
    expectation = resolve_expectation(fixture.expectation_id)
    assert fixture.fixture_id == expectation.fixture_id

    admission_behaviors = [fixture.admit_input]
    if fixture.admit_outcome is not None:
        admission_behaviors.append(fixture.admit_outcome)

    observer = InMemoryExecutionObserver()
    kernel = ScenarioKernel(
        contracts=FixtureDrivenContractValidator(admission_behaviors),
        authority_resolver=PassthroughExecutionAuthorityResolver(),
        executor=FixtureDrivenSemanticExecutor(fixture.execute_event_authority or ExecutionBehavior(outcome="succeed")),
        dispositions=DispositionResolver(),
        observer=observer,
    )

    execution_id = f"{fixture.fixture_id}.execution"
    result = asyncio.run(
        kernel.execute(
            fixture.scenario,
            ExecuteOptions(
                execution_id=execution_id,
                root_execution_id=execution_id,
                input=fixture.input,
            ),
        )
    )

    assert result.disposition == expectation.expected.disposition

    # Execution closure: the observed trace must be an exact, gap-free
    # prefix of the canonical vector, in canonical order, with every
    # observation sharing this execution's lineage. See governance rules
    # K011-K013 and kernel/schemas/scenario-execution-observation.schema.json.
    observed_step_ids = [o.step_id for o in observer.observations]
    expected_step_ids = CANONICAL_STEP_ORDER[: len(observed_step_ids)]
    assert observed_step_ids == expected_step_ids
    assert len(observed_step_ids) > 0

    for index, observation in enumerate(observer.observations):
        assert observation.execution_id == execution_id
        assert observation.root_execution_id == execution_id
        assert observation.scenario_id == fixture.scenario.scenario_id
        assert observation.sequence == index

        is_final_observation = index == len(observer.observations) - 1
        if is_final_observation and len(observed_step_ids) < len(CANONICAL_STEP_ORDER):
            assert observation.status != "observed"
        else:
            assert observation.status == "observed"
