"""Generic authority-driven host for projected Python consumer seams."""

from __future__ import annotations

import asyncio
import copy
import json
import sys
from collections.abc import Callable
from dataclasses import asdict
from pathlib import Path
from typing import Any, Mapping, Sequence, TypedDict, cast

from ..adapters import (
    InMemoryExecutionAuthorityResolver,
    InMemoryExecutionObserver,
    InMemorySemanticExecutor,
    JsonSchemaContractValidator,
    PredicateContractValidator,
    SemanticTransformationEngine,
)
from ..adapters.core import _matches_schema
from ..contracts import ContractReference, Scenario, ScenarioEvent, ScenarioInput, ScenarioOutcome
from ..execution import ContractValidator
from ..kernel import DispositionResolver, ExecuteOptions, ScenarioKernel
from .execution_graph import GraphExecutionContext, JsonValue, Provider, SemanticExecutionGraphScheduler
from .governed_effect_ports import PLATFORM_EFFECT_PORTS, create_governed_effect_context

ConsumerHandler = Callable[[object], object]


class _KernelHolder(TypedDict):
    kernel: ScenarioKernel | None


class _ExecutionContext(TypedDict):
    execution_id: str | None


def _read_object(path: Path) -> dict[str, object]:
    value = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(value, dict):
        raise TypeError(f"Authority document '{path}' is not an object")
    return value


def _load_application(binding_path: Path) -> dict[str, dict[str, object]]:
    binding = _read_object(binding_path)
    def read_reference(name: str) -> dict[str, object]:
        return _read_object((binding_path.parent / str(binding[name])).resolve())
    if binding.get("bindingType") == "projected-consumer-application-binding.v3":
        return {
            "plan": read_reference("executionPlan"),
            "fixtures": read_reference("fixtures"),
            "mechanicalSterility": read_reference("mechanicalSterility"),
        }
    return {
        "capability": read_reference("capability"),
        "query": read_reference("query"),
        "fixtures": read_reference("fixtures"),
    }


def _scenario_id_for_cell(graph: Mapping[str, object], cell_id: str) -> str | None:
    cells_value = graph.get("cells")
    if not isinstance(cells_value, list):
        raise TypeError("Projected graph cells are invalid")
    cells = {str(item["cellId"]): item for item in cells_value if isinstance(item, dict)}
    cell = cells.get(cell_id)
    while isinstance(cell, dict) and cell.get("altitude") != "scenario":
        parent = cell.get("parentCellId")
        cell = cells.get(str(parent)) if parent is not None else None
    if not isinstance(cell, dict):
        return None
    return str(cell["semanticAddress"]).split("/scenario/")[-1]


def _fixture_terminal_cells(graph: Mapping[str, object]) -> dict[str, str]:
    cells = graph.get("cells")
    decompositions_value = graph.get("decompositions")
    if not isinstance(cells, list) or not isinstance(decompositions_value, list):
        raise TypeError("Projected graph decomposition is invalid")
    decompositions = {
        str(item["parentCellId"]): item for item in decompositions_value if isinstance(item, dict)
    }
    result: dict[str, str] = {}
    for cell in cells:
        if not isinstance(cell, dict) or cell.get("altitude") != "scenario":
            continue
        cursor = str(cell["cellId"])
        decomposition = decompositions.get(cursor)
        if isinstance(decomposition, dict):
            exits = decomposition.get("exitCellIds")
            if isinstance(exits, list) and exits:
                cursor = str(exits[-1])
        scenario_id = _scenario_id_for_cell(graph, str(cell["cellId"]))
        if scenario_id is not None:
            result[cursor] = scenario_id
    return result


def _resolve_fixture_graph_value(
    value: object, catalog: Mapping[str, object], stack: tuple[str, ...] = (),
) -> object:
    if isinstance(value, list):
        return [_resolve_fixture_graph_value(item, catalog, stack) for item in value]
    if not isinstance(value, dict):
        return copy.deepcopy(value)
    if len(value) == 1 and isinstance(value.get("$fixtureRef"), str):
        reference = str(value["$fixtureRef"])
        if reference not in catalog:
            raise RuntimeError(f"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '{reference}'")
        if reference in stack:
            chain = " -> ".join((*stack, reference))
            raise RuntimeError(f"FIXTURE_GRAPH_OUTCOME_REFERENCE_CYCLE: '{chain}'")
        return _resolve_fixture_graph_value(catalog[reference], catalog, (*stack, reference))
    return {
        str(key): _resolve_fixture_graph_value(item, catalog, stack)
        for key, item in value.items()
    }


_PLATFORM_SEMANTIC_VALUE_CONTRACT_ID = "semantic-value.v1"


def _plan_contract_admission(plan: Mapping[str, object]) -> Callable[[str, object], bool] | None:
    catalog = plan.get("contractCatalog")
    contracts = catalog.get("contracts") if isinstance(catalog, dict) else None
    if not isinstance(contracts, dict):
        raise RuntimeError("MISSING_SDA_PLATFORM_CAPABILITY: contract schema authority is absent.")
    schemas: dict[str, dict[str, object]] = {}
    documents: dict[str, dict[str, object]] = {}
    for contract_id, entry in contracts.items():
        if not isinstance(entry, dict) or not isinstance(entry.get("schema"), dict):
            continue
        schema = cast(dict[str, object], entry["schema"])
        schemas[str(contract_id)] = schema
        for alias in (entry.get("schemaRef"), entry.get("schemaId"), schema.get("$id")):
            if isinstance(alias, str) and alias != "":
                documents.setdefault(alias, schema)
                name = alias.rsplit("/", 1)[-1]
                if name != "":
                    documents.setdefault(name, schema)

    def admits(contract_id: str, value: object) -> bool:
        if contract_id == _PLATFORM_SEMANTIC_VALUE_CONTRACT_ID:
            return True
        schema = schemas.get(contract_id)
        if schema is None:
            raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: schema '{contract_id}' is unavailable")
        try:
            return _matches_schema(schema, value, documents=documents)
        except NotImplementedError:
            return False

    return admits


def _graph_providers(
    plan: Mapping[str, object], root_input: JsonValue, graph_outcomes: object,
    graph_outcome_catalog: Mapping[str, object], port_outcomes: object,
) -> dict[str, Provider]:
    graph = plan["canonicalGraph"]
    overlay = plan["realizationOverlay"]
    if not isinstance(graph, dict) or not isinstance(overlay, dict):
        raise TypeError("Projected graph plan is invalid")
    terminals = _fixture_terminal_cells(graph)
    cells_value = graph.get("cells")
    bindings_value = overlay.get("providerBindings")
    if not isinstance(cells_value, list) or not isinstance(bindings_value, list):
        raise TypeError("Projected graph realization is invalid")
    cells = {str(item["cellId"]): item for item in cells_value if isinstance(item, dict)}
    scenario_occurrences: dict[str, int] = {}
    collection_occurrences: dict[str, int] = {}
    # Imported lazily: the adapter package reaches the platform package through
    # the graph execution provider, so a top-level import here is circular.
    from ..adapters.semantic_execution_graph_effect_provider import create_platform_effect_provider

    effect_context = create_governed_effect_context()
    effect_provider = create_platform_effect_provider({
        "effects": dict(PLATFORM_EFFECT_PORTS),
        "effectContext": effect_context,
        "options": {"rootExecutionId": f"execution:{graph['graphId']}"},
    })

    def provider(input_value: JsonValue, context: GraphExecutionContext) -> JsonValue | Mapping[str, Any]:
        cell = cells[context.cell_id]
        scenario_id = terminals.get(context.cell_id)
        semantic_address = str(cell.get("semanticAddress", ""))
        configuration = context.configuration
        port_id = (
            str(configuration["portId"])
            if isinstance(configuration, dict)
            and configuration.get("kind") == "invoke-port"
            and isinstance(configuration.get("portId"), str)
            else semantic_address.split("#/")[0]
        )
        declared = graph_outcomes.get(scenario_id) if isinstance(graph_outcomes, dict) and scenario_id else None
        if declared is None and isinstance(port_outcomes, dict) and port_id in port_outcomes:
            port_value = _port_outcome_override(port_outcomes, port_id, input_value)
            if port_value is not None:
                declared = {"outcomeValue": port_value}
        if declared is not None:
            occurrence = scenario_occurrences.get(str(scenario_id), 0)
            scenario_occurrences[str(scenario_id)] = occurrence + 1
            selected = declared[min(occurrence, len(declared) - 1)] if isinstance(declared, list) else declared
            if not isinstance(selected, dict):
                raise RuntimeError(f"FIXTURE_GRAPH_OUTCOME_INVALID: '{scenario_id}'")
            referenced_value = None
            outcome_reference = selected.get("outcomeRef")
            if isinstance(outcome_reference, str):
                if outcome_reference not in graph_outcome_catalog:
                    raise RuntimeError(f"FIXTURE_GRAPH_OUTCOME_REFERENCE_MISSING: '{outcome_reference}'")
                referenced_value = graph_outcome_catalog[outcome_reference]
            fixture_value = selected.get("outcomeValue")
            if fixture_value is None:
                fixture_value = referenced_value
            if fixture_value is None:
                fixture_value = copy.deepcopy(root_input)
                if isinstance(fixture_value, dict) and isinstance(selected.get("outcomeVariant"), str):
                    fixture_value["outcomeVariant"] = selected["outcomeVariant"]
                elif fixture_value is None:
                    fixture_value = copy.deepcopy(input_value)
            fixture_value = _resolve_fixture_graph_value(fixture_value, graph_outcome_catalog)
            return {
                "outcomeValue": copy.deepcopy(fixture_value),
                **({"outcomeVariant": selected["outcomeVariant"]} if selected.get("outcomeVariant") else {}),
                **({"disposition": selected["disposition"]} if selected.get("disposition") else {}),
            }
        effect_binding = configuration.get("binding") if isinstance(configuration, dict) else None
        mechanic_id = effect_binding.get("platformCapabilityId") if isinstance(effect_binding, dict) else None
        if isinstance(mechanic_id, str) and mechanic_id in PLATFORM_EFFECT_PORTS:
            return effect_provider(input_value, context)
        expression: object = configuration
        if isinstance(configuration, dict):
            binding = configuration.get("binding")
            if isinstance(binding, dict) and isinstance(binding.get("configuration"), dict):
                expression = binding["configuration"].get("expression", configuration)
        if isinstance(expression, dict) and isinstance(expression.get("op"), str):
            try:
                transformation_input = context.decomposition_input if context.decomposition_input is not None else input_value
                outcome = SemanticTransformationEngine().transform(expression, transformation_input, context.root_input)
                if outcome is None:
                    raise ValueError("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE")
                if expression["op"] in {"map", "flat-map", "filter", "find", "some", "every"}:
                    occurrence = collection_occurrences.get(context.cell_id, 0)
                    collection_occurrences[context.cell_id] = occurrence + 1
                    source = SemanticTransformationEngine().transform(expression.get("from", {}), transformation_input, context.root_input)
                    iterations = len(source) if isinstance(source, list) else 0
                    return {"outcomeValue": outcome, "outcomeVariant": "CONTINUE" if occurrence < iterations else "STOP"}
                return {"outcomeValue": outcome}
            except (KeyError, TypeError, ValueError):
                return {"outcomeValue": copy.deepcopy(input_value), "outcomeVariant": "VALUE"}
        return copy.deepcopy(input_value)

    profiles = {
        str(item["providerProfileId"])
        for item in bindings_value if isinstance(item, dict)
    }
    return {profile: provider for profile in profiles}


def _execute_graph(
    application: dict[str, dict[str, object]], input_value: object,
    graph_outcomes: object = None, graph_outcome_catalog: Mapping[str, object] | None = None,
    port_outcomes: object = None,
) -> dict[str, object]:
    plan = application["plan"]
    graph = plan["canonicalGraph"]
    if not isinstance(graph, dict):
        raise TypeError("Projected graph plan is invalid")
    json_input = cast(JsonValue, input_value)
    admit = _plan_contract_admission(plan)
    binding_authorities = {
        str(item["id"]): item
        for item in cast(list[dict[str, Any]], plan.get("bindingAuthorities", []))
    }

    def project_binding(binding_authority_id: str, edge_input: JsonValue) -> JsonValue:
        authority = binding_authorities.get(binding_authority_id)
        if authority is None:
            raise RuntimeError(f"EDGE_BINDING_AUTHORITY_MISSING: '{binding_authority_id}'")
        binding = authority.get("binding")
        configuration = binding.get("configuration") if isinstance(binding, dict) else None
        expression = configuration.get("expression") if isinstance(configuration, dict) else None
        if not isinstance(expression, dict):
            raise RuntimeError(f"EDGE_BINDING_REALIZATION_MISSING: '{binding_authority_id}'")
        try:
            return cast(JsonValue, SemanticTransformationEngine().transform(expression, edge_input, json_input))
        except (KeyError, TypeError, ValueError) as error:
            raise RuntimeError(f"EDGE_BINDING_EXECUTION_FAILED: '{binding_authority_id}': {error}") from error

    result = SemanticExecutionGraphScheduler(
        plan,
        _graph_providers(plan, json_input, graph_outcomes, graph_outcome_catalog or {}, port_outcomes),
        project_binding,
        admit,
    ).execute(copy.deepcopy(json_input))
    executions: list[dict[str, object]] = []
    for testimony in result["cellTestimony"]:
        if not isinstance(testimony, dict):
            continue
        cells_value = graph.get("cells")
        if not isinstance(cells_value, list):
            raise TypeError("Projected graph cells are invalid")
        cell = next((item for item in cells_value if isinstance(item, dict) and item.get("cellId") == testimony.get("cellId")), None)
        if not isinstance(cell, dict) or cell.get("altitude") != "scenario":
            continue
        executions.append({
            "executionId": testimony["cellExecutionId"],
            "rootExecutionId": f"execution:{graph['graphId']}",
            "parentExecutionId": None,
            "scenarioId": _scenario_id_for_cell(graph, str(testimony["cellId"])),
            "disposition": testimony["disposition"],
            "outcome": None,
        })
    return {
        "disposition": "terminated" if result["disposition"] == "completed" else result["disposition"],
        "outcome": copy.deepcopy(result["outcome"]),
        "executions": executions,
        "observations": [],
        "graphExecution": result,
    }


def _resolve_schema_references(value: object, contracts: Mapping[str, object]) -> object:
    if isinstance(value, list):
        return [_resolve_schema_references(item, contracts) for item in value]
    if not isinstance(value, dict):
        return copy.deepcopy(value)
    reference = value.get("$ref")
    if isinstance(reference, str):
        for entry_value in contracts.values():
            if not isinstance(entry_value, dict):
                continue
            schema_ref = str(entry_value.get("schemaRef", ""))
            schema = entry_value.get("schema")
            schema_id = schema.get("$id") if isinstance(schema, dict) else None
            if reference in {schema_ref, Path(schema_ref).name, schema_id} or Path(reference).name == Path(schema_ref).name:
                return _resolve_schema_references(schema, contracts)
        raise KeyError(f"MISSING_SDA_PLATFORM_CAPABILITY: schema reference '{reference}' is unresolved")
    return {key: _resolve_schema_references(item, contracts) for key, item in value.items()}


def _contract_validator(graph: dict[str, object], scenarios: Sequence[Scenario]) -> ContractValidator:
    authorities = graph.get("contractAuthorities")
    if not isinstance(authorities, dict):
        return PredicateContractValidator({
            contract_id: lambda _value: True
            for scenario in scenarios
            for contract_id in (scenario.input.contract.contract_id, scenario.outcome.contract.contract_id)
        })
    contracts = authorities.get("contracts")
    if not isinstance(contracts, dict):
        raise KeyError("Contract authority catalog is absent")
    schemas: dict[str, Mapping[str, object]] = {}
    for contract_id, entry in contracts.items():
        if not isinstance(entry, dict):
            raise TypeError(f"Contract authority '{contract_id}' is invalid")
        resolved = _resolve_schema_references(entry.get("schema"), contracts)
        if not isinstance(resolved, dict):
            raise TypeError(f"Schema authority '{contract_id}' is invalid")
        schemas[contract_id] = resolved
    return JsonSchemaContractValidator(schemas)


def _parse_scenario(value: object) -> Scenario:
    if not isinstance(value, dict):
        raise TypeError("Scenario authority is invalid")
    input_value = value["input"]
    event_value = value["event"]
    outcome_value = value["outcome"]
    if not all(isinstance(item, dict) for item in (input_value, event_value, outcome_value)):
        raise TypeError("Scenario member authority is invalid")
    return Scenario(
        scenario_id=str(value["scenarioId"]),
        input=ScenarioInput(
            input_id=str(input_value["inputId"]),
            contract=ContractReference(contract_id=str(input_value["contract"]["contractId"])),
        ),
        event=ScenarioEvent(
            event_id=str(event_value["eventId"]),
            execution_authority_id=str(event_value["executionAuthorityId"]),
        ),
        outcome=ScenarioOutcome(
            outcome_id=str(outcome_value["outcomeId"]),
            contract=ContractReference(contract_id=str(outcome_value["contract"]["contractId"])),
            terminal=bool(outcome_value.get("terminal", False)),
        ),
        name=str(value["name"]) if "name" in value else None,
    )


def _port_outcome_override(port_outcomes: object, port_id: str, input_value: object) -> object:
    if not isinstance(port_outcomes, dict):
        return None
    declared = port_outcomes.get(port_id)
    if not isinstance(declared, dict):
        return None
    carrier: object = declared
    by_carrier = declared.get("byCarrierType")
    if isinstance(by_carrier, dict):
        carrier_type = None
        if isinstance(input_value, dict):
            carrier_type = input_value.get("carrierType")
        matched = by_carrier.get(str(carrier_type))
        if isinstance(matched, dict):
            carrier = matched
    if not isinstance(carrier, dict):
        return None
    if carrier.get("status") == "FAILURE":
        error = carrier.get("error")
        code = error.get("code") if isinstance(error, dict) else None
        raise RuntimeError(f"FIXTURE_PORT_FAILURE: '{port_id}'" + (f":{code}" if code else ""))
    if "output" in carrier:
        return copy.deepcopy(carrier["output"])
    if "status" not in carrier:
        return copy.deepcopy(carrier)
    raise RuntimeError(f"FIXTURE_PORT_OUTPUT_MISSING: '{port_id}'")


def _port_handlers(
    graph: dict[str, object],
    root_input: object,
    port_outcomes: object | None = None,
) -> dict[str, ConsumerHandler]:
    interface = graph["interfaceAuthority"]
    if not isinstance(interface, dict) or not isinstance(interface.get("portBindings"), list):
        raise TypeError("Interface port authority is invalid")
    handlers: dict[str, ConsumerHandler] = {}
    for binding_value in interface["portBindings"]:
        if not isinstance(binding_value, dict):
            raise TypeError("Port binding is invalid")
        binding = copy.deepcopy(binding_value)
        capability = str(binding["platformCapabilityId"])
        configuration = binding["configuration"]
        if not isinstance(configuration, dict):
            raise TypeError("Port configuration is invalid")
        handler: ConsumerHandler
        if capability == "sda-declarative-value-port.v1":
            declared_outcome = copy.deepcopy(configuration.get("outcome"))

            def return_declared_outcome(_input: object, outcome: object = declared_outcome) -> object:
                return copy.deepcopy(outcome)

            handler = return_declared_outcome
        elif capability == "sda-authority-transformation-port.v1":
            expression = configuration.get("expression")
            if not isinstance(expression, dict):
                raise TypeError("Transformation expression is invalid")
            transformation_authority = copy.deepcopy(expression)

            def transform(
                input_value: object,
                authority: dict[str, object] = transformation_authority,
            ) -> object:
                return SemanticTransformationEngine().transform(authority, input_value, root_input)

            handler = transform
        else:
            raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'")
        port_id = str(binding["portId"])
        override = port_outcomes.get(port_id) if isinstance(port_outcomes, dict) else None

        async def guarded(
            input_value: object,
            inner: ConsumerHandler = handler,
            override_value: object = override,
            outcome_authority: object = port_outcomes,
            bound_port_id: str = port_id,
        ) -> object:
            if override_value is not None:
                outcome = _port_outcome_override(outcome_authority, bound_port_id, input_value)
                if outcome is not None:
                    return copy.deepcopy(outcome)
            result = inner(input_value)
            return await result if asyncio.iscoroutine(result) else result

        handlers[port_id] = guarded
    return handlers


def _nested_scenario_invoker(
    scenario_id: str,
    scenarios_by_id: Mapping[str, Scenario],
    kernel_holder: _KernelHolder,
    root_execution_id: str,
    context: _ExecutionContext,
) -> ConsumerHandler:
    def invoke(input_value: object) -> object:
        kernel = kernel_holder["kernel"]
        if kernel is None:
            raise RuntimeError("Scenario composition kernel is not attached")
        scenario = scenarios_by_id.get(scenario_id)
        if scenario is None:
            raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: composed scenario '{scenario_id}' is not declared")
        parent_execution_id = context["execution_id"]
        nested_execution_id = f"{root_execution_id}.{scenario_id}"
        previous = context["execution_id"]
        context["execution_id"] = nested_execution_id

        async def invoke_async() -> object:
            try:
                nested = await kernel.execute(scenario, ExecuteOptions(
                    execution_id=nested_execution_id,
                    root_execution_id=root_execution_id,
                    parent_execution_id=parent_execution_id,
                    input=copy.deepcopy(input_value),
                ))
                if nested.disposition in {"failed", "rejected"}:
                    raise RuntimeError(f"CONSUMER_EXECUTION_PLAN_NESTED_{nested.disposition.upper()}")
                return copy.deepcopy(nested.outcome)
            finally:
                context["execution_id"] = previous

        return invoke_async()

    return invoke


def _execution_handlers(
    graph: dict[str, object],
    ports: Mapping[str, ConsumerHandler],
    scenarios_by_id: Mapping[str, Scenario],
    kernel_holder: _KernelHolder,
    root_execution_id: str,
    context: _ExecutionContext,
) -> dict[str, ConsumerHandler]:
    authorities = graph.get("executionAuthorities")
    if not isinstance(authorities, list):
        raise TypeError("Execution authority catalog is invalid")
    handlers: dict[str, ConsumerHandler] = {}
    for authority in authorities:
        if not isinstance(authority, dict) or not isinstance(authority.get("operations"), list):
            raise TypeError("Execution authority is invalid")
        operation_handlers: list[ConsumerHandler] = []
        for operation in authority["operations"]:
            if not isinstance(operation, dict):
                continue
            if operation.get("kind") == "invoke-scenario":
                operation_handlers.append(_nested_scenario_invoker(
                    str(operation["scenarioId"]),
                    scenarios_by_id,
                    kernel_holder,
                    root_execution_id,
                    context,
                ))
            else:
                operation_handlers.append(ports[str(operation["portId"])])
        async def execute(
            input_value: object,
            admitted_handlers: Sequence[ConsumerHandler] = operation_handlers,
        ) -> object:
            outcome = input_value
            for handler in admitted_handlers:
                result = handler(outcome)
                outcome = await result if asyncio.iscoroutine(result) else result
            return outcome
        handlers[str(authority["id"])] = execute
    return handlers


def _project_transition(graph: dict[str, object], transition: dict[str, object], outcome: object, root_input: object) -> object:
    from_value = transition["from"]
    to_value = transition["to"]
    if not isinstance(from_value, dict) or not isinstance(to_value, dict):
        raise TypeError("Transition authority is invalid")
    if from_value["contractId"] == to_value["contractId"]:
        return copy.deepcopy(outcome)
    binding_id = str(transition["bindingAuthorityId"])
    interface = graph["interfaceAuthority"]
    if not isinstance(interface, dict) or not isinstance(interface.get("projectionBindings"), list):
        raise TypeError("Projection binding authority is invalid")
    binding = next(item for item in interface["projectionBindings"] if isinstance(item, dict) and item.get("projectionId") == binding_id)
    configuration = binding["configuration"]
    if not isinstance(configuration, dict):
        raise TypeError("Projection configuration is invalid")
    capability = binding["platformCapabilityId"]
    if capability == "sda-declarative-state-projection.v1":
        return copy.deepcopy(configuration.get("output"))
    if capability == "sda-authority-state-projection.v1":
        expression = configuration.get("expression")
        if not isinstance(expression, dict):
            raise TypeError("Projection expression is invalid")
        return SemanticTransformationEngine().transform(expression, outcome, root_input)
    raise RuntimeError(f"MISSING_SDA_PLATFORM_CAPABILITY: '{capability}'")


async def _execute(
    application: dict[str, dict[str, object]],
    input_value: object,
    port_outcomes: object | None = None,
) -> dict[str, object]:
    capability = application["capability"]
    query = application["query"]
    graph = query["authorityGraph"]
    if not isinstance(graph, dict) or not isinstance(graph.get("scenarios"), list):
        raise TypeError("Projected authority graph is invalid")
    scenarios = [_parse_scenario(value) for value in graph["scenarios"]]
    scenarios_by_id = {scenario.scenario_id: scenario for scenario in scenarios}
    transitions = graph.get("transitions")
    if not isinstance(transitions, list):
        raise TypeError("Transition catalog is invalid")
    transitions_by_scenario = {
        str(transition["from"]["scenarioId"]): transition
        for transition in transitions
        if isinstance(transition, dict) and isinstance(transition.get("from"), dict)
    }
    root_input = copy.deepcopy(input_value)
    observer = InMemoryExecutionObserver()
    root_execution_id = f"{capability['capabilityId']}.execution"
    context: _ExecutionContext = {"execution_id": None}
    kernel_holder: _KernelHolder = {"kernel": None}
    ports = _port_handlers(graph, root_input, port_outcomes)
    handlers = _execution_handlers(graph, ports, scenarios_by_id, kernel_holder, root_execution_id, context)
    kernel = ScenarioKernel(
        _contract_validator(graph, scenarios),
        InMemoryExecutionAuthorityResolver(handlers),
        InMemorySemanticExecutor(),
        DispositionResolver(),
        observer,
    )
    kernel_holder["kernel"] = kernel
    scenario_id: str | None = str(capability["rootScenarioId"])
    parent_execution_id: str | None = None
    admitted_input = copy.deepcopy(input_value)
    executions: list[dict[str, object]] = []
    visited: set[str] = set()
    while scenario_id is not None:
        if scenario_id in visited:
            raise RuntimeError(f"Consumer execution cycle reached '{scenario_id}'")
        visited.add(scenario_id)
        scenario = scenarios_by_id[scenario_id]
        execution_id = root_execution_id if parent_execution_id is None else f"{root_execution_id}.{scenario_id}"
        context["execution_id"] = execution_id
        execution = await kernel.execute(scenario, ExecuteOptions(
            execution_id=execution_id,
            root_execution_id=root_execution_id,
            parent_execution_id=parent_execution_id,
            input=admitted_input,
        ))
        executions.append({
            "executionId": execution.execution_id,
            "rootExecutionId": execution.root_execution_id,
            "parentExecutionId": execution.parent_execution_id,
            "scenarioId": execution.scenario_id,
            "disposition": execution.disposition,
            "outcome": copy.deepcopy(execution.outcome),
        })
        if execution.disposition in {"rejected", "failed"}:
            return _result(str(execution.disposition), execution.outcome, executions, observer)
        transition = transitions_by_scenario.get(scenario_id)
        if transition is None:
            return _result(str(execution.disposition), execution.outcome, executions, observer)
        admitted_input = _project_transition(graph, transition, execution.outcome, root_input)
        parent_execution_id = execution_id
        scenario_id = str(transition["to"]["scenarioId"])
    raise RuntimeError("Consumer scenario circuit has no terminal outcome")


def _result(disposition: str, outcome: object, executions: list[dict[str, object]], observer: InMemoryExecutionObserver) -> dict[str, object]:
    return {
        "disposition": disposition,
        "outcome": copy.deepcopy(outcome),
        "executions": executions,
        "observations": [asdict(observation) for observation in observer.observations],
    }


def _at_path(source: object, path: str) -> object:
    value = source
    for segment in filter(None, path.split(".")):
        if isinstance(value, list) and segment.isdigit():
            value = value[int(segment)]
        elif isinstance(value, dict):
            value = value.get(segment)
        else:
            return None
    return value


def _contains(actual: object, expected: object) -> bool:
    if isinstance(actual, list):
        return expected in actual
    if isinstance(actual, str):
        return str(expected) in actual
    return False


def _fixture_findings(result: dict[str, object], expected: dict[str, object], graph_native: bool = False) -> list[str]:
    findings: list[str] = []
    if result["disposition"] != expected["disposition"]:
        findings.append("DISPOSITION_MISMATCH")
    executions_value = result.get("executions")
    observations = result.get("observations")
    if not isinstance(executions_value, list) or not isinstance(observations, list):
        raise TypeError("Consumer result lineage is invalid")
    executions = [execution for execution in executions_value if isinstance(execution, dict)]
    actual_sequence = [execution["scenarioId"] for execution in executions]
    expected_sequence = expected["scenarioSequence"]
    graph_sequence_matches = (
        graph_native and isinstance(expected_sequence, list) and len(expected_sequence) == 1
        and bool(actual_sequence) and actual_sequence[0] == expected_sequence[0]
    )
    if not graph_sequence_matches and actual_sequence != expected_sequence:
        findings.append("SCENARIO_SEQUENCE_MISMATCH")
    for execution in [] if graph_native else executions:
        count = sum(1 for observation in observations if isinstance(observation, dict) and observation.get("execution_id") == execution["executionId"])
        if count != 5:
            findings.append(f"EXECUTION_LINEAGE_GAP:{execution['executionId']}")
    assertions = expected.get("outcomeAssertions", [])
    if not isinstance(assertions, list):
        raise TypeError("Outcome assertion authority is invalid")
    for assertion in assertions:
        if not isinstance(assertion, dict):
            continue
        actual = _at_path(result["outcome"], str(assertion["path"]))
        operation = assertion["operator"]
        expected_value = assertion.get("value")
        matches = actual == expected_value if operation == "equals" else _contains(actual, expected_value)
        if operation == "not-contains":
            matches = not _contains(actual, expected_value)
        if not matches:
            findings.append(f"OUTCOME_ASSERTION_FAILED:{assertion['path']}")
    return findings


async def _prove(application: dict[str, dict[str, object]]) -> dict[str, object]:
    fixtures = application["fixtures"].get("fixtures")
    if not isinstance(fixtures, list):
        raise TypeError("Fixture authority is invalid")
    results: list[dict[str, object]] = []
    admitted = True
    for fixture in fixtures:
        if not isinstance(fixture, dict) or not isinstance(fixture.get("expected"), dict):
            raise TypeError("Fixture is invalid")
        result = await _execute_fixture(application, fixture)
        graph_native = "plan" in application
        findings = _fixture_findings(result, fixture["expected"], graph_native)
        admitted = admitted and not findings
        executions = result.get("executions")
        if not isinstance(executions, list):
            raise TypeError("Consumer result execution lineage is invalid")
        results.append({
            "fixtureId": fixture["fixtureId"],
            "disposition": "PASS" if not findings else "FAIL",
            "actualDisposition": result.get("disposition"),
            "actualScenarioSequence": [e.get("scenarioId") for e in executions if isinstance(e, dict)],
            "actualOutcome": result.get("outcome"),
            "findings": findings,
        })
    query = application.get("query")
    if query is None:
        resolution, origin = "RESOLVED", "PROJECTED_ONLY"
    else:
        mechanic_resolution = query.get("mechanicResolution")
        executable_origin = query.get("executableOrigin")
        if not isinstance(mechanic_resolution, dict) or not isinstance(executable_origin, dict):
            raise TypeError("Projection admission authority is invalid")
        resolution = mechanic_resolution["disposition"]
        origin = executable_origin["disposition"]
    admitted = admitted and resolution == "RESOLVED" and origin == "PROJECTED_ONLY"
    return {
        "proofType": "projected-python-consumer-conformance.v1",
        "projectionTarget": "python",
        "mechanicResolution": resolution,
        "executableOrigin": origin,
        "fixtures": results,
        "disposition": "ADMITTED" if admitted else "REJECTED",
    }


async def _execute_fixture(
    application: dict[str, dict[str, object]], fixture: dict[str, object],
) -> dict[str, object]:
    graph_native = "plan" in application
    fixture_catalog = {
        **cast(dict[str, object], application["fixtures"].get("graphOutcomeCatalog", {})),
        **cast(dict[str, object], fixture.get("graphOutcomeCatalog", {})),
    }
    port_outcomes = {
        **cast(dict[str, object], application["fixtures"].get("portOutcomes", {})),
        **cast(dict[str, object], fixture.get("portOutcomes", {})),
    }
    resolved_input = _resolve_fixture_graph_value(fixture["input"], fixture_catalog)
    if graph_native:
        return _execute_graph(
            application,
            resolved_input,
            fixture.get("graphOutcomes"),
            fixture_catalog,
            port_outcomes,
        )
    return await _execute(application, copy.deepcopy(resolved_input), port_outcomes)


async def _run(binding_path: Path, arguments: Sequence[str]) -> int:
    application = _load_application(binding_path)
    if arguments and arguments[0] == "--test":
        proof = await _prove(application)
        print(json.dumps(proof, separators=(",", ":"), ensure_ascii=False))
        return 0 if proof["disposition"] == "ADMITTED" else 1
    if arguments and arguments[0].startswith("--fixture="):
        fixture_id = arguments[0][len("--fixture="):]
        fixtures = application["fixtures"].get("fixtures")
        if not isinstance(fixtures, list):
            raise TypeError("Fixture authority is invalid")
        fixture = next((item for item in fixtures if isinstance(item, dict) and item.get("fixtureId") == fixture_id), None)
        if fixture is None:
            raise ValueError(f"UNKNOWN_PROJECTED_FIXTURE: '{fixture_id}'")
        result = await _execute_fixture(application, fixture)
        print(json.dumps(result, separators=(",", ":"), ensure_ascii=False))
        expected = fixture.get("expected")
        return 0 if isinstance(expected, dict) and result.get("disposition") == expected.get("disposition") else 1
    if len(arguments) != 1:
        raise ValueError("Expected one JSON-encoded canonical input argument or --test")
    input_value = json.loads(arguments[0])
    result = _execute_graph(application, input_value) if "plan" in application else await _execute(application, input_value)
    print(json.dumps(result, separators=(",", ":"), ensure_ascii=False))
    return 0


def main(projected_seam: str, arguments: Sequence[str] | None = None) -> int:
    binding_path = Path(projected_seam).resolve().parent.parent / "application-binding.python.json"
    return asyncio.run(_run(binding_path, list(sys.argv[1:] if arguments is None else arguments)))
