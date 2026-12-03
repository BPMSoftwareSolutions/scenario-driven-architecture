"""The scenario kernel at a JSON boundary.

execute_scenario(scenario, options, admit, resolve, execute, observe=None, clock=None)
runs the canonical execution vector over a scenario declared as JSON and answers the
ScenarioExecution as JSON; execute_generated_scenario does the same through the
projected kernel. The three adapter-variable ports are plain callables over JSON
values, so any host (or a declared stub) can serve them:

- admit(contract, value) answers the admitted value. A refusal whose leading
  code is CONTRACT_ADMISSION_REJECTED is the contract's rejection; any other
  refusal is not an admission outcome and propagates.
- resolve(event) answers the execution authority: an object whose
  executionAuthorityId names it. The executor receives exactly that answer.
- execute(authority, admittedInput) answers the candidate outcome.

A contract reference crosses as {contractId, schemaId?, version?, digest?} and
an event as {eventId, executionAuthorityId, executionAuthorityVersion?,
executionAuthorityDigest?}: the members the scenario declares, nothing else.
"""

from __future__ import annotations

import inspect
import re
from collections.abc import Callable, Mapping
from typing import Any

from ..contracts import ContractReference, Scenario, ScenarioEvent, ScenarioExecution, ScenarioInput, ScenarioOutcome
from ..execution import ContractAdmissionError, ExecutionAuthority, ExecutionStepObservation
from ..generated_execution.disposition_resolver import DispositionResolver as GeneratedDispositionResolver
from ..generated_execution.execution_ports import ExecuteOptions as GeneratedExecuteOptions
from ..generated_execution.scenario_kernel_execution import ScenarioKernel as GeneratedScenarioKernel
from .disposition_resolver import DispositionResolver
from .scenario_kernel import ExecuteOptions, ScenarioKernel

ADMISSION_REJECTED = "CONTRACT_ADMISSION_REJECTED"
_LEADING_CODE = re.compile(r"^[A-Z][A-Z0-9_]*")

Port = Callable[..., Any]


def _present(members: Mapping[str, Any]) -> dict[str, Any]:
    return {name: value for name, value in members.items() if value is not None}


def _contract(data: Mapping[str, Any]) -> ContractReference:
    return ContractReference(
        contract_id=data["contractId"],
        schema_id=data.get("schemaId"),
        version=data.get("version"),
        digest=data.get("digest"),
    )


def _contract_json(contract: ContractReference) -> dict[str, Any]:
    return _present({"contractId": contract.contract_id, "schemaId": contract.schema_id,
                     "version": contract.version, "digest": contract.digest})


def _event_json(event: ScenarioEvent) -> dict[str, Any]:
    return _present({"eventId": event.event_id, "executionAuthorityId": event.execution_authority_id,
                     "executionAuthorityVersion": event.execution_authority_version,
                     "executionAuthorityDigest": event.execution_authority_digest})


def _scenario(data: Mapping[str, Any]) -> Scenario:
    declared_input, event, outcome = data["input"], data["event"], data["outcome"]
    return Scenario(
        scenario_id=data["scenarioId"],
        input=ScenarioInput(input_id=declared_input["inputId"], contract=_contract(declared_input["contract"]),
                            semantic_type=declared_input.get("semanticType")),
        event=ScenarioEvent(event_id=event["eventId"], execution_authority_id=event["executionAuthorityId"],
                            execution_authority_version=event.get("executionAuthorityVersion"),
                            execution_authority_digest=event.get("executionAuthorityDigest")),
        outcome=ScenarioOutcome(outcome_id=outcome["outcomeId"], contract=_contract(outcome["contract"]),
                                semantic_type=outcome.get("semanticType"), terminal=outcome.get("terminal")),
        name=data.get("name"),
        description=data.get("description"),
    )


async def _settled(value: Any) -> Any:
    return await value if inspect.isawaitable(value) else value


class _Ports:
    """The kernel's ports over the JSON callables."""

    def __init__(self, admit: Port, resolve: Port, execute: Port, observe: Port | None) -> None:
        self._admit, self._resolve, self._execute, self._observe = admit, resolve, execute, observe

    async def admit(self, contract: ContractReference, value: object) -> object:
        try:
            return await _settled(self._admit(_contract_json(contract), value))
        except Exception as error:
            code = getattr(error, "code", None)
            leading = _LEADING_CODE.match(str(error))
            if code == ADMISSION_REJECTED or (leading is not None and leading.group(0) == ADMISSION_REJECTED):
                raise ContractAdmissionError(str(error)) from error
            raise

    async def resolve(self, scenario_event: ScenarioEvent) -> ExecutionAuthority:
        authority = await _settled(self._resolve(_event_json(scenario_event)))
        identity = authority.get("executionAuthorityId") if isinstance(authority, Mapping) else None
        return ExecutionAuthority(execution_authority_id=str(identity), handler=authority)

    async def execute(self, authority: ExecutionAuthority, admitted_input: object) -> object:
        return await _settled(self._execute(authority.handler, admitted_input))

    def observe(self, observation: ExecutionStepObservation) -> None:
        if self._observe is not None:
            self._observe({
                "observationType": observation.observation_type,
                "executionId": observation.execution_id,
                "rootExecutionId": observation.root_execution_id,
                "parentExecutionId": observation.parent_execution_id,
                "scenarioId": observation.scenario_id,
                "stepId": observation.step_id,
                "sequence": observation.sequence,
                "status": observation.status,
                "observedAt": observation.observed_at,
            })


def _execution_json(execution: ScenarioExecution) -> dict[str, Any]:
    return {
        "executionId": execution.execution_id,
        "scenarioId": execution.scenario_id,
        "rootExecutionId": execution.root_execution_id,
        "parentExecutionId": execution.parent_execution_id,
        "input": execution.input,
        "event": _event_json(execution.event),
        "outcome": execution.outcome,
        "disposition": execution.disposition,
    }


async def execute_scenario(
    scenario: Mapping[str, Any],
    options: Mapping[str, Any],
    admit: Port,
    resolve: Port,
    execute: Port,
    observe: Port | None = None,
    clock: Callable[[], str] | None = None,
) -> dict[str, Any]:
    ports = _Ports(admit, resolve, execute, observe)
    kernel = ScenarioKernel(contracts=ports, authority_resolver=ports, executor=ports,
                            dispositions=DispositionResolver(), observer=ports, clock=clock)
    execution = await kernel.execute(_scenario(scenario), ExecuteOptions(
        execution_id=options["executionId"], root_execution_id=options["rootExecutionId"],
        input=options.get("input"), parent_execution_id=options.get("parentExecutionId")))
    return _execution_json(execution)


async def execute_generated_scenario(
    scenario: Mapping[str, Any],
    options: Mapping[str, Any],
    admit: Port,
    resolve: Port,
    execute: Port,
    observe: Port | None = None,
    clock: Callable[[], str] | None = None,
) -> dict[str, Any]:
    ports = _Ports(admit, resolve, execute, observe)
    kernel = GeneratedScenarioKernel(contracts=ports, authority_resolver=ports, executor=ports,
                                     dispositions=GeneratedDispositionResolver(), observer=ports, clock=clock)
    execution = await kernel.execute(_scenario(scenario), GeneratedExecuteOptions(
        execution_id=options["executionId"], root_execution_id=options["rootExecutionId"],
        input=options.get("input"), parent_execution_id=options.get("parentExecutionId")))
    return _execution_json(execution)
