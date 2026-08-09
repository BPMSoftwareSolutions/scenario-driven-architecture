"""Projected from kernel/schemas/scenario-execution-vector-fixture.schema.json
and scenario-execution-vector-expectation.schema.json.

Python has no built-in JSON-to-dataclass deserializer (unlike C#'s
System.Text.Json or a TypeScript type assertion), so the nested Scenario
graph is constructed by hand below via small typed accessor helpers —
language mechanics forced by the absence of a deserializer, not a
semantic decision. The one truly unprovable boundary (parsed JSON has no
static shape) is cast once in load_fixture(); everything beneath that is
narrowed explicitly so a malformed fixture fails with a clear message
rather than a confusing downstream type error.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from pathlib import Path
from typing import Literal, cast

from scenario_kernel.contracts import (
    ContractReference,
    Disposition,
    Scenario,
    ScenarioEvent,
    ScenarioInput,
    ScenarioOutcome,
)

AdmissionOutcome = Literal["admit", "reject"]
ExecutionOutcome = Literal["succeed", "throw"]


@dataclass(frozen=True)
class AdmissionBehavior:
    outcome: AdmissionOutcome
    admitted_value: object = None


@dataclass(frozen=True)
class ExecutionBehavior:
    outcome: ExecutionOutcome
    candidate_outcome: object = None


@dataclass(frozen=True)
class ExecutionVectorFixture:
    fixture_id: str
    expectation_id: str
    scenario: Scenario
    input: object
    admit_input: AdmissionBehavior
    execute_event_authority: ExecutionBehavior | None
    admit_outcome: AdmissionBehavior | None
    description: str | None = None


@dataclass(frozen=True)
class ExpectedResult:
    disposition: Disposition


@dataclass(frozen=True)
class ExecutionVectorExpectation:
    expectation_id: str
    fixture_id: str
    expected: ExpectedResult


def _get_str(data: dict[str, object], key: str) -> str:
    value = data[key]
    assert isinstance(value, str), f"expected '{key}' to be a string, got {type(value)!r}"
    return value


def _get_optional_str(data: dict[str, object], key: str) -> str | None:
    value = data.get(key)
    if value is None:
        return None
    assert isinstance(value, str), f"expected '{key}' to be a string, got {type(value)!r}"
    return value


def _get_dict(data: dict[str, object], key: str) -> dict[str, object]:
    value = data[key]
    assert isinstance(value, dict), f"expected '{key}' to be an object, got {type(value)!r}"
    return value


def _get_optional_dict(data: dict[str, object], key: str) -> dict[str, object] | None:
    value = data.get(key)
    if value is None:
        return None
    assert isinstance(value, dict), f"expected '{key}' to be an object, got {type(value)!r}"
    return value


def _get_optional_bool(data: dict[str, object], key: str) -> bool | None:
    value = data.get(key)
    if value is None:
        return None
    assert isinstance(value, bool), f"expected '{key}' to be a bool, got {type(value)!r}"
    return value


def _admission_outcome_from_json(value: str) -> AdmissionOutcome:
    if value == "admit":
        return "admit"
    if value == "reject":
        return "reject"
    raise ValueError(f"unknown admission outcome '{value}'")


def _execution_outcome_from_json(value: str) -> ExecutionOutcome:
    if value == "succeed":
        return "succeed"
    if value == "throw":
        return "throw"
    raise ValueError(f"unknown execution outcome '{value}'")


def _disposition_from_json(value: str) -> Disposition:
    if value == "completed":
        return "completed"
    if value == "terminated":
        return "terminated"
    if value == "rejected":
        return "rejected"
    if value == "failed":
        return "failed"
    raise ValueError(f"unknown disposition '{value}'")


def _contract_from_json(data: dict[str, object]) -> ContractReference:
    return ContractReference(contract_id=_get_str(data, "contractId"))


def _scenario_input_from_json(data: dict[str, object]) -> ScenarioInput:
    return ScenarioInput(
        input_id=_get_str(data, "inputId"),
        contract=_contract_from_json(_get_dict(data, "contract")),
    )


def _scenario_event_from_json(data: dict[str, object]) -> ScenarioEvent:
    return ScenarioEvent(
        event_id=_get_str(data, "eventId"),
        execution_authority_id=_get_str(data, "executionAuthorityId"),
    )


def _scenario_outcome_from_json(data: dict[str, object]) -> ScenarioOutcome:
    return ScenarioOutcome(
        outcome_id=_get_str(data, "outcomeId"),
        contract=_contract_from_json(_get_dict(data, "contract")),
        terminal=_get_optional_bool(data, "terminal"),
    )


def _scenario_from_json(data: dict[str, object]) -> Scenario:
    return Scenario(
        scenario_id=_get_str(data, "scenarioId"),
        input=_scenario_input_from_json(_get_dict(data, "input")),
        event=_scenario_event_from_json(_get_dict(data, "event")),
        outcome=_scenario_outcome_from_json(_get_dict(data, "outcome")),
    )


def _admission_behavior_from_json(data: dict[str, object]) -> AdmissionBehavior:
    return AdmissionBehavior(
        outcome=_admission_outcome_from_json(_get_str(data, "outcome")),
        admitted_value=data.get("admittedValue"),
    )


def _execution_behavior_from_json(data: dict[str, object]) -> ExecutionBehavior:
    return ExecutionBehavior(
        outcome=_execution_outcome_from_json(_get_str(data, "outcome")),
        candidate_outcome=data.get("candidateOutcome"),
    )


def _fixture_from_json(data: dict[str, object]) -> ExecutionVectorFixture:
    execute_event_authority_data = _get_optional_dict(data, "executeEventAuthority")
    admit_outcome_data = _get_optional_dict(data, "admitOutcome")
    return ExecutionVectorFixture(
        fixture_id=_get_str(data, "fixtureId"),
        expectation_id=_get_str(data, "expectationId"),
        scenario=_scenario_from_json(_get_dict(data, "scenario")),
        input=data["input"],
        admit_input=_admission_behavior_from_json(_get_dict(data, "admitInput")),
        execute_event_authority=(
            _execution_behavior_from_json(execute_event_authority_data)
            if execute_event_authority_data is not None
            else None
        ),
        admit_outcome=(_admission_behavior_from_json(admit_outcome_data) if admit_outcome_data is not None else None),
        description=_get_optional_str(data, "description"),
    )


def _expected_result_from_json(data: dict[str, object]) -> ExpectedResult:
    return ExpectedResult(disposition=_disposition_from_json(_get_str(data, "disposition")))


def _expectation_from_json(data: dict[str, object]) -> ExecutionVectorExpectation:
    return ExecutionVectorExpectation(
        expectation_id=_get_str(data, "expectationId"),
        fixture_id=_get_str(data, "fixtureId"),
        expected=_expected_result_from_json(_get_dict(data, "expected")),
    )


def load_fixture(path: Path) -> ExecutionVectorFixture:
    raw = json.loads(path.read_text(encoding="utf-8"))
    return _fixture_from_json(cast(dict[str, object], raw))


def load_expectation(path: Path) -> ExecutionVectorExpectation:
    raw = json.loads(path.read_text(encoding="utf-8"))
    return _expectation_from_json(cast(dict[str, object], raw))
