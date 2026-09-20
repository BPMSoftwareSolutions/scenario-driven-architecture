"""Target-native scheduler for sda-semantic-execution-graph.v1.

The module deliberately receives only immutable plan-v3 data and provider callables.
It never reinterprets capability, scenario, transition, or transformation authority.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
from dataclasses import dataclass
from datetime import datetime, timezone
from hashlib import sha256
import json
import re
import time
from typing import Any, Literal, cast

JsonValue = None | bool | int | float | str | list["JsonValue"] | dict[str, "JsonValue"]
Disposition = Literal["completed", "rejected", "failed", "cancelled", "held"]
Provider = Callable[[JsonValue, "GraphExecutionContext"], JsonValue | Mapping[str, Any]]
BindingProjector = Callable[[str, JsonValue], JsonValue]


def canonical_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def digest(value: object) -> str:
    return f"sha256:{sha256(canonical_json(value).encode('utf-8')).hexdigest()}"


def normalize_overlay(overlay: Mapping[str, Any]) -> dict[str, Any]:
    """The overlay's canonical member order: bindings and physical cells by identity."""

    normalized = dict(overlay)
    if isinstance(normalized.get("providerBindings"), list):
        normalized["providerBindings"] = sorted(
            normalized["providerBindings"], key=lambda item: str(item.get("slotId", ""))
        )
    if isinstance(normalized.get("physicalCells"), list):
        normalized["physicalCells"] = sorted(
            normalized["physicalCells"], key=lambda item: str(item.get("cellId", ""))
        )
    if isinstance(normalized.get("physicalEdges"), list):
        normalized["physicalEdges"] = sorted(
            normalized["physicalEdges"], key=lambda item: str(item.get("edgeId", ""))
        )
    return normalized


def realized_graph_digest(canonical_graph_digest: str, overlay: Mapping[str, Any]) -> str:
    """The realized identity: the canonical graph plus its canonical overlay."""

    return digest({"canonicalGraphDigest": canonical_graph_digest, "overlay": normalize_overlay(overlay)})


def _utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def _monotonic_milliseconds() -> float:
    """The default monotonic clock in the testimony's declared unit."""

    return time.perf_counter() * 1000.0


_PROVIDER_EVIDENCE_TOKEN = re.compile(r"^[A-Za-z0-9][A-Za-z0-9._:-]*$")


def _provider_evidence(outcome: JsonValue) -> dict[str, JsonValue] | None:
    if not isinstance(outcome, Mapping):
        return None
    evidence: dict[str, JsonValue] = {}
    reached_stage = outcome.get("reachedStage")
    if isinstance(reached_stage, str) and _PROVIDER_EVIDENCE_TOKEN.fullmatch(reached_stage):
        evidence["reachedStage"] = reached_stage
    exchange_count = outcome.get("exchangeCount")
    if isinstance(exchange_count, int) and not isinstance(exchange_count, bool) and exchange_count >= 0:
        evidence["exchangeCount"] = exchange_count
    transport_disposition = outcome.get("transportDisposition")
    if isinstance(transport_disposition, str) and _PROVIDER_EVIDENCE_TOKEN.fullmatch(transport_disposition):
        evidence["transportDisposition"] = transport_disposition
    redaction_verified = outcome.get("redactionVerified")
    if isinstance(redaction_verified, bool):
        evidence["redactionVerified"] = redaction_verified
    http_status = outcome.get("httpStatus")
    if isinstance(http_status, int) and not isinstance(http_status, bool) and http_status >= 0:
        evidence["httpStatus"] = http_status
    return evidence or None


def _outcome_classification(cell: Mapping[str, Any], variant: str) -> str | None:
    classifications = cast(Mapping[str, Any], cell["outcome"]).get("variantClassifications")
    if not isinstance(classifications, Mapping):
        return None
    declared = classifications.get(variant)
    return declared if declared in ("success", "failure") else None


# The declared display entry status. A declared classification wins; only an
# undeclared variant falls back to the mechanical disposition. The kernel
# states the status token, never a glyph.
def _entry_status(classification: str | None, disposition: object) -> str:
    if classification == "success":
        return "completed"
    if classification == "failure":
        return "failed"
    if not isinstance(disposition, str) or disposition == "":
        return "unobserved"
    return "completed" if disposition == "completed" else "failed"


def _admission_status(admission: object) -> str:
    if admission == "admitted":
        return "completed"
    if admission in ("rejected", "cancelled"):
        return "failed"
    return "unobserved"


def _js_boolean(value: JsonValue) -> bool:
    """JavaScript Boolean() over JSON, so the boolean-selection route agrees
    with the Node scheduler for every carrier a JSON envelope can hold."""

    if value is None or value is False:
        return False
    if value is True:
        return True
    if isinstance(value, (int, float)):
        return value != 0
    if isinstance(value, str):
        return value != ""
    return True


# The declared per-event display entry: the declared status token and the
# declared semantic address as its text. No prose is composed here.
def _display_entry(status: str, text: str, admission: str | None = None) -> dict[str, Any]:
    entry: dict[str, Any] = {"status": status, "text": text}
    if admission is not None:
        entry["admission"] = admission
    return {"entry": entry}


@dataclass(frozen=True)
class GraphExecutionContext:
    graph_id: str
    cell_id: str
    cell_execution_id: str
    root_execution_id: str
    provider_profile_id: str | None
    configuration: Mapping[str, JsonValue] | None
    decomposition_input: JsonValue | None = None
    fold_index: int | None = None
    root_input: JsonValue | None = None

    def invoke_physical_effect(
        self,
        primitive_profile_id: str,
        admitted_primitive_profile_id: str | None,
        effect: Callable[[], JsonValue],
    ) -> JsonValue:
        if admitted_primitive_profile_id != primitive_profile_id or self.provider_profile_id is None:
            raise RuntimeError(f"UNDECLARED_PHYSICAL_EFFECT: '{primitive_profile_id}'")
        return effect()


class SemanticExecutionGraphScheduler:
    """Deterministic token scheduler with the graph-v1 route/join/recurrence laws."""

    def __init__(
        self,
        plan: Mapping[str, Any],
        providers: Mapping[str, Provider],
        project_binding: BindingProjector | None = None,
        admit_contract: Callable[[str, object], bool] | None = None,
        on_testimony: Callable[[dict[str, Any]], None] | None = None,
        now: Callable[[], str] | None = None,
        monotonic: Callable[[], float] | None = None,
    ) -> None:
        if plan.get("executionEmbodimentPlanType") != "consumer-execution-embodiment-plan.v3":
            raise ValueError("GRAPH_SCHEDULER_REQUIRES_PLAN_V3")
        self._graph = cast(Mapping[str, Any], plan["canonicalGraph"])
        self._overlay = cast(Mapping[str, Any], plan["realizationOverlay"])
        if self._graph.get("graphType") != "sda-semantic-execution-graph.v1":
            raise ValueError("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1")
        if digest(self._graph) != plan.get("canonicalGraphDigest"):
            raise ValueError("CANONICAL_TOPOLOGY_DIVERGENCE")
        if self._overlay.get("canonicalGraphDigest") != plan.get("canonicalGraphDigest"):
            raise ValueError("CANONICAL_TOPOLOGY_DIVERGENCE")
        self._providers = providers
        self._project_binding = project_binding
        self._admit_contract = admit_contract
        self._on_testimony = on_testimony
        self._now = now if now is not None else _utc_now
        self._monotonic = monotonic if monotonic is not None else _monotonic_milliseconds
        self._root_input: JsonValue | None = None
        self._scenario_input_by_execution: dict[str, JsonValue] = {}
        self._parent_execution_by_execution: dict[str, str | None] = {}
        self._cell_id_by_execution: dict[str, str] = {}
        self._scenario_ancestor_by_cell: dict[str, str] = {}
        self._port_input_by_provider_cell: dict[str, JsonValue] = {}
        self._provider_outcome_by_parent_execution: dict[str, tuple[JsonValue, str, Disposition]] = {}
        self._cells = {str(item["cellId"]): item for item in cast(list[dict[str, Any]], self._graph["cells"])}
        self._edges: dict[str, list[dict[str, Any]]] = {}
        for item in cast(list[dict[str, Any]], self._graph["edges"]):
            self._edges.setdefault(str(item["from"]["cellId"]), []).append(item)
        for values in self._edges.values():
            values.sort(key=lambda item: str(item["edgeId"]))
        self._groups = {str(item["groupId"]): item for item in cast(list[dict[str, Any]], self._graph["edgeGroups"])}
        self._recurrences = {str(item["recurrenceAuthorityId"]): item for item in cast(list[dict[str, Any]], self._graph["recurrenceAuthorities"])}
        self._decompositions = {str(item["parentCellId"]): item for item in cast(list[dict[str, Any]], self._graph["decompositions"])}
        self._bindings = {str(item["slotId"]): item for item in cast(list[dict[str, Any]], self._overlay["providerBindings"])}
        for cell in cast(list[Mapping[str, Any]], self._graph["cells"]):
            cursor: Mapping[str, Any] | None = cell
            while cursor is not None and cursor.get("altitude") != "scenario":
                parent = cursor.get("parentCellId")
                cursor = self._cells.get(str(parent)) if parent is not None else None
            if cursor is not None:
                self._scenario_ancestor_by_cell[str(cell["cellId"])] = str(cursor["cellId"])

    def _admit(self, contract_id: str, value: JsonValue) -> bool:
        if self._admit_contract is None:
            return True
        return self._admit_contract(contract_id, value)

    def _emit(self, entry: dict[str, Any]) -> None:
        if self._on_testimony is not None:
            self._on_testimony(entry)

    def execute(self, input_value: JsonValue, root_execution_id: str | None = None) -> dict[str, Any]:
        root_id = root_execution_id or f"execution:{self._graph['graphId']}"
        self._root_input = input_value
        queue: list[dict[str, Any]] = [{"cellId": self._graph["rootCellId"], "input": input_value, "parent": None}]
        occurrences: dict[str, int] = {}
        recurrence_counts: dict[str, int] = {}
        recurrence_limits: dict[str, int] = {}
        for authority_id, authority in self._recurrences.items():
            limit = int(authority["maximumIterations"])
            budget_path = authority.get("budgetValuePath")
            if authority.get("budgetContractId") and isinstance(budget_path, str):
                if not self._admit(str(authority["budgetContractId"]), input_value):
                    raise RuntimeError(f"RECURRENCE_BUDGET_CONTRACT_REJECTED: '{authority_id}'")
                declared = self._at_path(input_value, budget_path)
                if not isinstance(declared, int) or isinstance(declared, bool) or declared < 1:
                    raise RuntimeError(f"RECURRENCE_BUDGET_VALUE_REJECTED: '{authority_id}' at '{budget_path}'")
                limit = min(limit, declared)
            recurrence_limits[authority_id] = limit
        joins: dict[str, dict[str, JsonValue]] = {}
        completed_first_joins: set[str] = set()
        cell_testimony: list[dict[str, Any]] = []
        edge_testimony: list[dict[str, Any]] = []
        logical_order = 0
        final: tuple[Disposition, JsonValue, str] | None = None
        pending_timings: dict[str, tuple[str, float]] = {}
        while queue:
            token = queue.pop(0)
            cell_id = str(token["cellId"])
            cell = self._cells[cell_id]
            occurrences[cell_id] = occurrences.get(cell_id, 0) + 1
            execution_id = str(token.get("resume") or f"{root_id}:{cell_id}:{occurrences[cell_id]}")
            parent_execution_id = str(token["parent"]) if token.get("parent") is not None else None
            if execution_id not in self._parent_execution_by_execution:
                self._parent_execution_by_execution[execution_id] = parent_execution_id
            if execution_id not in self._cell_id_by_execution:
                self._cell_id_by_execution[execution_id] = cell_id
            if cell.get("altitude") == "scenario" and "resume" not in token:
                self._scenario_input_by_execution[execution_id] = token["input"]
            started_at = self._now()
            started_mono = self._monotonic()
            if "resume" in token and execution_id in pending_timings:
                started_at, started_mono = pending_timings.pop(execution_id)
            decomposition = self._decompositions.get(cell_id)
            if decomposition is not None and "resume" not in token:
                if not self._admit(str(cell["input"]["contractId"]), token["input"]):
                    classification = _outcome_classification(cell, "INPUT_REJECTED")
                    semantic_address = str(cell["semanticAddress"])
                    cell_testimony.append({
                        "testimonyType": "cell-execution-testimony.v1",
                        "cellId": cell_id,
                        "cellAltitude": cell.get("altitude"),
                        "cellExecutionId": execution_id,
                        "rootExecutionId": root_id,
                        "parentCellExecutionId": parent_execution_id,
                        "occurrenceId": execution_id,
                        "outcomeVariant": "INPUT_REJECTED",
                        "outcomeContractId": cell["outcome"]["contractId"],
                        "disposition": "rejected",
                        "selectedEdgeIds": [],
                        "logicalOrder": logical_order,
                        "startedAt": started_at,
                        "completedAt": self._now(),
                        "durationMilliseconds": self._monotonic() - started_mono,
                        "semanticAddress": semantic_address,
                        "display": _display_entry(_entry_status(classification, "rejected"), semantic_address),
                        **({"outcomeClassification": classification} if classification is not None else {}),
                    })
                    self._emit(cell_testimony[-1])
                    logical_order += 1
                    final = ("rejected", token["input"], "INPUT_REJECTED")
                    continue
                pending_timings[execution_id] = (started_at, started_mono)
                for entry in sorted(cast(list[str], decomposition["entryCellIds"])):
                    queue.append({
                        "cellId": entry, "input": token["input"], "parent": execution_id,
                        "returnIterations": [*token.get("returnIterations", []), token.get("iteration")],
                        "decompositionInputs": [*token.get("decompositionInputs", []), token["input"]],
                        **({"iteration": token["iteration"]} if token.get("iteration") else {}),
                    })
                continue

            outcome: JsonValue
            variant: str
            disposition: Disposition
            profile: str | None
            if "resume" in token and cell["execution"].get("authorityId") == "operation:sda-authority-transformation-port.v1":
                entering_input = cast(JsonValue, token.get("resumeInput", token["input"]))
                outcome, variant, disposition, profile = self._execute_cell(
                    cell,
                    entering_input,
                    execution_id,
                    root_id,
                    entering_input,
                    self._scenario_root_input(cell_id, parent_execution_id),
                )
            elif "resume" in token:
                return_source = self._cells.get(str(token.get("returnSourceCellId")))
                provider_parent = (
                    self._cells.get(str(return_source.get("parentCellId")))
                    if return_source is not None and return_source.get("altitude") == "physical"
                    else None
                )
                descent_outcome = (
                    self._provider_outcome_by_parent_execution.get(str(token["resume"]))
                    if provider_parent is not None and provider_parent.get("altitude") == "provider"
                    else None
                )
                if descent_outcome is not None:
                    outcome, variant, disposition = descent_outcome
                else:
                    outcome, variant, disposition = token["input"], self._variant(token["input"], cell), "completed"
                profile = None
            elif not self._admit(str(cell["input"]["contractId"]), token["input"]):
                outcome, variant, disposition, profile = token["input"], "INPUT_REJECTED", "rejected", None
            else:
                outcome, variant, disposition, profile = self._execute_cell(
                    cell,
                    token["input"],
                    execution_id,
                    root_id,
                    token.get("decompositionInputs", [None])[-1],
                    token["input"] if cell.get("altitude") == "scenario" and "resume" not in token
                    else self._scenario_root_input(cell_id, parent_execution_id),
                )
            if not self._admit(str(cell["outcome"]["contractId"]), outcome) and disposition == "completed":
                variant, disposition = "OUTCOME_REJECTED", "rejected"
            if cell.get("altitude") == "provider" and token.get("parent"):
                self._provider_outcome_by_parent_execution[str(token["parent"])] = (outcome, variant, disposition)
            selected = self._select_edges(cell_id, variant, disposition, recurrence_counts, recurrence_limits)
            classification = _outcome_classification(cell, variant)
            semantic_address = str(cell["semanticAddress"])
            cell_entry: dict[str, Any] = {
                "testimonyType": "cell-execution-testimony.v1",
                "cellId": cell_id,
                "cellAltitude": cell.get("altitude"),
                "cellExecutionId": execution_id,
                "rootExecutionId": root_id,
                "parentCellExecutionId": parent_execution_id,
                "occurrenceId": execution_id,
                "outcomeVariant": variant,
                "outcomeContractId": cell["outcome"]["contractId"],
                "disposition": disposition,
                "selectedEdgeIds": [edge["edgeId"] for edge in selected],
                "logicalOrder": logical_order,
                "startedAt": started_at,
                "completedAt": self._now(),
                "durationMilliseconds": self._monotonic() - started_mono,
                "semanticAddress": semantic_address,
                "display": _display_entry(_entry_status(classification, disposition), semantic_address),
            }
            if profile is not None:
                cell_entry["providerProfileId"] = profile
            if classification is not None:
                cell_entry["outcomeClassification"] = classification
            if cell.get("altitude") in ("provider", "physical"):
                evidence = _provider_evidence(outcome)
                if evidence is not None:
                    cell_entry["providerEvidence"] = evidence
            cell_testimony.append(cell_entry)
            self._emit(cell_entry)
            logical_order += 1
            if not selected:
                final = (disposition, outcome, variant)
                continue
            for edge in selected:
                edge_started_at = self._now()
                edge_started_mono = self._monotonic()
                edge_input = outcome
                binding_authority_id = edge.get("bindingAuthorityId")
                if isinstance(binding_authority_id, str):
                    if self._project_binding is None:
                        raise RuntimeError(f"UNDECLARED_EDGE_BINDING_MECHANIC: '{binding_authority_id}'")
                    edge_input = self._project_binding(binding_authority_id, edge_input)
                admission = "admitted"
                if edge["kind"] == "join":
                    key = f"{edge['groupId']}:{edge['to']['cellId']}:{token.get('iteration') or root_id}"
                    group = self._groups[str(edge["groupId"])]
                    if group.get("policy") == "first-admitted" and key in completed_first_joins:
                        admission = "cancelled"
                    else:
                        buffer = joins.setdefault(key, {})
                        buffer[str(edge["joinSlotId"])] = edge_input
                        ready = group.get("policy") == "first-admitted" or all(str(slot) in buffer for slot in group.get("requiredSlotIds", []))
                        if not ready:
                            admission = "buffered"
                        else:
                            edge_input = dict(sorted(buffer.items()))
                            del joins[key]
                            if group.get("policy") == "first-admitted":
                                completed_first_joins.add(key)
                target_address = str(self._cells[str(edge["to"]["cellId"])]["semanticAddress"])
                edge_testimony.append({
                    "testimonyType": "edge-execution-testimony.v1",
                    "edgeId": edge["edgeId"],
                    "sourceCellExecutionId": execution_id,
                    "destinationCellId": edge["to"]["cellId"],
                    **({"groupId": edge["groupId"]} if edge.get("groupId") else {}),
                    "admissionDisposition": admission,
                    "logicalOrder": logical_order,
                    "semanticAddress": target_address,
                    "display": _display_entry(_admission_status(admission), target_address, admission),
                    "startedAt": edge_started_at,
                    "completedAt": self._now(),
                    "durationMilliseconds": self._monotonic() - edge_started_mono,
                })
                self._emit(edge_testimony[-1])
                logical_order += 1
                if admission != "admitted":
                    continue
                iteration = (
                    f"iteration:{edge['recurrenceAuthorityId']}:{recurrence_counts[str(edge['recurrenceAuthorityId'])]}"
                    if edge["kind"] == "recurrence" else token.get("iteration")
                )
                return_iterations = token.get("returnIterations", [])
                decomposition_inputs = token.get("decompositionInputs", [])
                destination_iteration = return_iterations[-1] if edge["kind"] == "return" and return_iterations else iteration
                destination_return_iterations = return_iterations[:-1] if edge["kind"] == "return" else return_iterations
                destination_decomposition_inputs = decomposition_inputs[:-1] if edge["kind"] == "return" else decomposition_inputs
                next_token: dict[str, Any] = {"cellId": edge["to"]["cellId"], "input": edge_input, "parent": token.get("parent")}
                if destination_return_iterations:
                    next_token["returnIterations"] = destination_return_iterations
                if destination_decomposition_inputs:
                    next_token["decompositionInputs"] = destination_decomposition_inputs
                if destination_iteration:
                    next_token["iteration"] = destination_iteration
                if edge["kind"] == "return":
                    next_token["returnSourceCellId"] = cell_id
                    next_token["resume"] = token.get("parent") or f"{root_id}:{edge['to']['cellId']}:1"
                    if decomposition_inputs:
                        next_token["resumeInput"] = decomposition_inputs[-1]
                queue.append(next_token)
        if final is None:
            pending = [
                {"key": key, "receivedSlotIds": sorted(buffer)}
                for key, buffer in sorted(joins.items())
            ]
            raise RuntimeError(f"GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME: {canonical_json({'pendingJoins': pending})}")
        disposition, outcome, variant = final
        path_subject = {
            "cells": [{key: item[key] for key in ("cellId", "occurrenceId", "outcomeVariant", "disposition")} | {"iterationId": None} for item in cell_testimony],
            "edges": [{key: item[key] for key in ("edgeId", "admissionDisposition")} | {"iterationId": None} for item in edge_testimony],
        }
        return {
            "disposition": disposition,
            "outcome": outcome,
            "outcomeVariant": variant,
            "cellTestimony": cell_testimony,
            "edgeTestimony": edge_testimony,
            "observedPathDigest": digest(path_subject),
        }

    def _scenario_root_input(self, cell_id: str, parent_execution_id: str | None) -> JsonValue:
        expected_scenario_cell_id = self._scenario_ancestor_by_cell.get(cell_id)
        cursor = parent_execution_id
        while cursor is not None:
            if (
                cursor in self._scenario_input_by_execution
                and self._cell_id_by_execution.get(cursor) == expected_scenario_cell_id
            ):
                return self._scenario_input_by_execution[cursor]
            cursor = self._parent_execution_by_execution.get(cursor)
        return self._root_input

    def _execute_cell(
        self,
        cell: Mapping[str, Any],
        input_value: JsonValue,
        execution_id: str,
        root_id: str,
        decomposition_input: JsonValue | None,
        scenario_root: JsonValue | None,
    ) -> tuple[JsonValue, str, Disposition, str | None]:
        execution = cast(Mapping[str, Any], cell["execution"])
        if execution.get("authorityId") == "operation:for-each":
            return self._execute_fold(cell, input_value, execution_id, root_id, scenario_root)
        slot = execution.get("providerSlotId")
        if slot is None and execution.get("kind") == "junction":
            if execution.get("authorityId") == "junction:boolean-selection.v1":
                return input_value, ("TRUE" if _js_boolean(input_value) else "FALSE"), "completed", None
            return input_value, self._variant(input_value, cell), "completed", None
        binding = self._bindings.get(str(slot))
        if cell.get("altitude") == "physical" and execution.get("observational") is True:
            if slot is not None and binding is None:
                raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{slot}'")
            return input_value, self._variant(input_value, cell), "completed", None
        if binding is None:
            raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{slot}'")
        profile = str(binding["providerProfileId"])
        provider = self._providers.get(profile)
        if provider is None:
            raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{profile}'")
        physical_input = input_value
        if cell.get("altitude") == "provider":
            self._port_input_by_provider_cell[str(cell["cellId"])] = input_value
        elif cell.get("altitude") == "physical" and cell.get("parentCellId") is not None:
            physical_input = self._port_input_by_provider_cell.get(str(cell["parentCellId"]), input_value)
        context = GraphExecutionContext(
            graph_id=str(self._graph["graphId"]), cell_id=str(cell["cellId"]), cell_execution_id=execution_id,
            root_execution_id=root_id, provider_profile_id=profile,
            configuration=cast(Mapping[str, JsonValue] | None, execution.get("configuration")),
            decomposition_input=decomposition_input,
            root_input=scenario_root,
        )
        raw = provider(physical_input, context)
        if isinstance(raw, Mapping) and "outcomeValue" in raw:
            outcome = cast(JsonValue, raw["outcomeValue"])
            variant = str(raw.get("outcomeVariant") or self._variant(outcome, cell))
            disposition = cast(Disposition, raw.get("disposition") or "completed")
            return outcome, variant, disposition, profile
        outcome = cast(JsonValue, raw)
        return outcome, self._variant(outcome, cell), "completed", profile

    def _execute_fold(
        self,
        cell: Mapping[str, Any],
        input_value: JsonValue,
        execution_id: str,
        root_id: str,
        scenario_root: JsonValue | None,
    ) -> tuple[JsonValue, str, Disposition, str | None]:
        """Kernel-native `for-each`: the scheduler owns iteration, ordering and bound."""
        execution = cast(Mapping[str, Any], cell["execution"])
        configuration = cast(Mapping[str, Any], execution.get("configuration") or {})
        collection = self._at_path(input_value, str(configuration.get("collectionValuePath", "")))
        if not isinstance(collection, list):
            return (
                {"code": "FOR_EACH_COLLECTION_REJECTED", "path": configuration.get("collectionValuePath")},
                "FAILURE",
                "failed",
                None,
            )
        collection_contract = configuration.get("collectionContractId")
        if isinstance(collection_contract, str) and not self._admit(collection_contract, collection):
            return input_value, "INPUT_REJECTED", "rejected", None
        maximum = configuration.get("maximumIterations")
        if not isinstance(maximum, int) or isinstance(maximum, bool) or maximum < 1 or len(collection) > maximum:
            raise RuntimeError(f"FOR_EACH_BOUND_EXCEEDED: '{cell['cellId']}'")
        slot = execution.get("providerSlotId")
        binding = self._bindings.get(str(slot))
        if binding is None:
            raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{slot}'")
        profile = str(binding["providerProfileId"])
        provider = self._providers.get(profile)
        if provider is None:
            raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{profile}'")
        results: list[JsonValue] = []
        element_contract = configuration.get("elementContractId")
        for index, element in enumerate(collection):
            if isinstance(element_contract, str) and not self._admit(element_contract, element):
                return input_value, "INPUT_REJECTED", "rejected", None
            context = GraphExecutionContext(
                graph_id=str(self._graph["graphId"]), cell_id=str(cell["cellId"]), cell_execution_id=execution_id,
                root_execution_id=root_id, provider_profile_id=profile,
                configuration=cast(Mapping[str, JsonValue] | None, execution.get("configuration")),
                fold_index=index,
                root_input=scenario_root,
            )
            raw = provider(element, context)
            results.append(cast(JsonValue, raw["outcomeValue"]) if isinstance(raw, Mapping) and "outcomeValue" in raw else cast(JsonValue, raw))
        return cast(JsonValue, results), "SUCCESS", "completed", profile

    def _variant(self, value: JsonValue, cell: Mapping[str, Any]) -> str:
        if isinstance(value, bool):
            return "TRUE" if value else "FALSE"
        variants = cast(Mapping[str, Any], cell["outcome"]).get("variants", [])
        if isinstance(value, str) and value in variants:
            return value
        if isinstance(value, dict):
            for key in ("outcomeVariant", "variant", "route", "disposition", "status", "kind"):
                if isinstance(value.get(key), str):
                    return cast(str, value[key])
        return str(variants[0]) if len(variants) == 1 else "SUCCESS"

    def _select_edges(self, cell_id: str, variant: str, disposition: Disposition,
                      recurrence_counts: dict[str, int], recurrence_limits: Mapping[str, int]) -> list[dict[str, Any]]:
        edges = list(self._edges.get(cell_id, []))
        if disposition in ("failed", "rejected"):
            edges = [edge for edge in edges if edge["kind"] == "failure" or (edge["kind"] == "selection" and edge.get("selectsVariant") == variant)]
        elif disposition == "cancelled":
            edges = [edge for edge in edges if edge["kind"] == "cancellation"]
        else:
            edges = [edge for edge in edges if edge["kind"] not in ("failure", "cancellation")]
        selections = [edge for edge in edges if edge["kind"] == "selection"]
        if selections:
            matched = [edge for edge in selections if edge.get("selectsVariant") == variant]
            group = self._groups.get(str(selections[0].get("groupId")))
            fallback = next((edge for edge in selections if group and edge["edgeId"] == group.get("defaultEdgeId")), None)
            edges = matched or ([fallback] if fallback else [edge for edge in edges if edge["kind"] != "selection"])
        recurrence = [edge for edge in edges if edge["kind"] == "recurrence" and edge.get("selectsVariant") == variant]
        result = recurrence or [edge for edge in edges if edge["kind"] != "recurrence"]
        for edge in result:
            if edge["kind"] != "recurrence":
                continue
            authority_id = str(edge["recurrenceAuthorityId"])
            recurrence_counts[authority_id] = recurrence_counts.get(authority_id, 0) + 1
            if recurrence_counts[authority_id] > recurrence_limits[authority_id]:
                raise RuntimeError(f"RECURRENCE_BOUND_EXCEEDED: '{authority_id}'")
        return sorted(result, key=lambda item: str(item["edgeId"]))

    @staticmethod
    def _at_path(value: JsonValue, declared_path: str) -> JsonValue | None:
        segments = declared_path[1:].split("/") if declared_path.startswith("/") else declared_path.split(".")
        current: JsonValue | None = value
        for raw in filter(None, segments):
            segment = raw.replace("~1", "/").replace("~0", "~")
            if isinstance(current, list) and segment.isdigit():
                current = current[int(segment)]
            elif isinstance(current, dict):
                current = current.get(segment)
            else:
                return None
        return current
