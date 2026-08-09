"""Runs the exact same shared fixtures used to prove the hand-written
kernel (test_execution_vector.py) through the PROJECTED kernel instead —
tools/projection/projects-python-execution-vector.js's output. The
existing fixture-driven test doubles are reused completely unmodified:
Python's structural Protocol typing means a class satisfying the
hand-written ContractValidator/SemanticExecutor/ExecutionAuthorityResolver
Protocols also satisfies the generated ones, as long as the shapes
genuinely match.

Marked `generated` and excluded from the admission-blocking behavioral
conformance run via `-m "not generated"` (see
observes-behavioral-conformance.js's python RUNNERS entry) — projection
conformance is a separate, non-admission-gating proof plane.
"""

from __future__ import annotations

import asyncio
from pathlib import Path

import pytest

from scenario_kernel.generated_execution.disposition_resolver import DispositionResolver
from scenario_kernel.generated_execution.execution_ports import ExecuteOptions
from scenario_kernel.generated_execution.scenario_kernel_execution import ScenarioKernel

from .expectation_catalog import resolve_expectation
from .fixture import ExecutionBehavior, load_fixture
from .fixture_driven_contract_validator import FixtureDrivenContractValidator
from .fixture_driven_semantic_executor import FixtureDrivenSemanticExecutor
from .in_memory_execution_observer import InMemoryExecutionObserver
from .passthrough_execution_authority_resolver import PassthroughExecutionAuthorityResolver
from .repository_paths import CORPUS_EXECUTION_DIRECTORY

FIXTURE_PATHS = sorted(CORPUS_EXECUTION_DIRECTORY.glob("*.json"))


@pytest.mark.generated
@pytest.mark.parametrize("fixture_path", FIXTURE_PATHS, ids=lambda p: p.name)
def test_generated_kernel_fixture_produces_the_expected_disposition(fixture_path: Path) -> None:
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
    assert len(observer.observations) > 0
