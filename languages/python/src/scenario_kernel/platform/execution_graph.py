"""Target-native scheduler for sda-semantic-execution-graph.v1.

The module deliberately receives only immutable plan-v3 data and provider callables.
It never reinterprets capability, scenario, transition, or transformation authority.
"""

from __future__ import annotations

import asyncio
import inspect
from collections import deque
from collections.abc import Awaitable, Callable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timezone
from hashlib import sha256
import json
import re
import time
from typing import Any, Literal, cast

from ..adapters.semantic_execution_graph_compiler import SemanticExecutionGraphValidator
from .graph_dispatch_policy import (
    HOST_MAXIMUM_IN_FLIGHT_EFFECTS,
    admit_dispatch,
    admits_execution_feature,
    plan_dispatch,
    reduce_completion,
)

JsonValue = None | bool | int | float | str | list["JsonValue"] | dict[str, "JsonValue"]
Disposition = Literal["completed", "rejected", "failed", "cancelled", "held"]
ProviderResult = JsonValue | Mapping[str, Any]
Provider = Callable[[JsonValue, "GraphExecutionContext"], ProviderResult]
# A graph-v2 provider may return an awaitable as well as a plain outcome; the
# coordinator starts it as one owned operation.
DispatchProvider = Callable[[JsonValue, "GraphExecutionContext"], ProviderResult | Awaitable[ProviderResult]]
BindingProjector = Callable[[str, JsonValue], JsonValue]


def canonical_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=True)


def digest(value: object) -> str:
    return f"sha256:{sha256(canonical_json(value).encode('utf-8')).hexdigest()}"


# A settled leg's admitted outcome travels in its join settlement under the
# settling cell's declared outcome contract, so the declared join can project
# the legs' outcomes; over this bound (compact UTF-8 JSON) only the payload's
# canonical digest and byte length travel
# (conformance/suites/graph-settlement-outcome-envelope.v1.json).
SETTLEMENT_OUTCOME_PAYLOAD_BYTE_BOUND = 16 * 1024


def settlement_outcome_envelope(cell: Mapping[str, Any], outcome: Mapping[str, Any]) -> dict[str, Any]:
    contract_id = (cell.get("outcome") or {}).get("contractId") if isinstance(cell, Mapping) else None
    payload = outcome.get("outcomeValue") if isinstance(outcome, Mapping) else None
    byte_length = 0 if payload is None else len(
        json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    if byte_length > SETTLEMENT_OUTCOME_PAYLOAD_BYTE_BOUND:
        return {"contractId": contract_id, "payloadRef": {"digest": digest(payload), "byteLength": byte_length}}
    return {"contractId": contract_id, "payload": json.loads(json.dumps(payload))}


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
    # The primitive profile the scheduler admitted for the cell: what a physical effect may run.
    primitive_profile_id: str | None = None
    # The altitude of the cell the context was issued to: only a physical cell runs a physical effect.
    altitude: str | None = None
    # The declared authority of the cell's execution (for example the identity mechanic).
    authority_id: str | None = None

    def invoke_physical_effect(
        self,
        primitive_profile_id: str,
        effect: Callable[[], JsonValue],
    ) -> JsonValue:
        if self.altitude != "physical" or self.provider_profile_id is None or self.primitive_profile_id != primitive_profile_id:
            raise RuntimeError(f"UNDECLARED_PHYSICAL_EFFECT: '{primitive_profile_id}'")
        return effect()


def _initial_join_state(join_authority: Mapping[str, Any]) -> dict[str, Any]:
    """Graph-v2 join slot state: every declared required slot begins
    unresolved; the shared reduce-completion owns the update law."""

    return {"settlements": {str(slot): None for slot in cast(Sequence[str], join_authority.get("requiredSlotIds") or [])}}


def _broadcast_branch_ordinal(group: Mapping[str, Any], edge_id: str) -> int:
    declared = cast(Sequence[str], group.get("edgeIds") or [])
    for index, candidate in enumerate(declared):
        if str(candidate) == edge_id:
            return index
    raise RuntimeError(f"GRAPH_DISPATCH_BROADCAST_EDGE_UNDECLARED: '{edge_id}'")


@dataclass(frozen=True)
class _Outcome:
    """One provider (or immediate) result before coordinator commitment."""

    value: JsonValue
    variant: str
    disposition: Disposition


@dataclass
class _DispatchToken:
    """Graph-v2 activation identity. A broadcast activation key is shared by
    every leg of one declared broadcast activation and by its downstream
    tokens, so join settlements never mix separate activations of the same
    static group. Only the direct leg token carries the admitted dispatch
    authority and its declared branch ordinal, and decomposition entry tokens
    inherit both so a decomposed leg stays one admitted unit."""

    cell_id: str
    input: JsonValue
    parent_execution_id: str | None
    resume_execution_id: str | None = None
    iteration_id: str | None = None
    return_iteration_ids: list[str | None] = field(default_factory=list)
    decomposition_inputs: list[JsonValue] = field(default_factory=list)
    entering_input: JsonValue | None = None
    return_source_cell_id: str | None = None
    broadcast_activation_key: str | None = None
    dispatch_authority_id: str | None = None
    branch_ordinal: int = 0
    activation_order: int = 0
    # The provider activation whose declared port input this physical cell
    # consumes; it replaces the static-cell lookup used by graph-v1.
    provider_activation_key: str | None = None
    # Whether a return recorded entering_input, so a recorded JSON null is told
    # apart from none, as the graph-v1 loop reads its token's "resumeInput" member
    # (conformance/suites/graph-execution.v1.json,
    # a-step-entered-on-null-computes-from-null-as-graph-v2).
    has_entering_input: bool = False


@dataclass
class _PreparedCell:
    """Everything before the provider call, resolved once by the coordinator.
    An immediate outcome (fold, junction, descent, rejection) commits without
    ever holding an effect permit; a provider start becomes an owned task."""

    cell: Mapping[str, Any]
    execution_id: str
    profile: str | None
    provider_input: JsonValue
    provider: DispatchProvider | None
    context: GraphExecutionContext | None
    immediate: _Outcome | None


@dataclass
class _PendingStart:
    prepared: _PreparedCell
    token: _DispatchToken
    authority_id: str | None
    started_at: str
    started_mono: float
    start_sequence: int


@dataclass
class _InFlightOperation:
    start: _PendingStart
    operation: asyncio.Task[_Outcome]


class _DispatchInvocation:
    """Per-invocation graph-v2 state. Port input, broadcast ordinals and join
    settlements are keyed by activation identity, never by a static cell id,
    so repeated and nested activations cannot overwrite each other. Worker
    continuations never touch the ready queue, joins or testimony: only the
    coordinator mutates this frame."""

    def __init__(self) -> None:
        self.occurrences: dict[str, int] = {}
        self.port_input_by_provider_activation: dict[str, JsonValue] = {}
        self.broadcast_activation_ordinals: dict[str, int] = {}
        self.dispatch_authority_by_activation: dict[str, str] = {}
        self.join_settlement_states: dict[str, dict[str, Any]] = {}
        self.enqueued_join_activations: set[str] = set()
        self.pending_timings: dict[str, tuple[str, float]] = {}
        self.active_branch_scopes: dict[str, int] = {}
        # The branch scopes that currently hold a maximumActiveBranches slot.
        # A scope is acquired by the first admitted start inside its leg and
        # released only when that leg's settlement contribution commits, so a
        # decomposed leg keeps its slot across every descendant token.
        self.held_branch_scopes: set[str] = set()
        self.recurrence_counts: dict[str, int] = {}
        self.recurrence_limits: dict[str, int] = {}
        self.ready: deque[_DispatchToken] = deque()
        self.pending: list[_PendingStart] = []
        self.in_flight: list[_InFlightOperation] = []
        self.cell_testimony: list[dict[str, Any]] = []
        self.edge_testimony: list[dict[str, Any]] = []
        self.logical_order = 0
        self.next_activation_order = 0
        self.terminal: _Outcome | None = None


class SemanticExecutionGraphScheduler:
    """Deterministic token scheduler with the graph-v1 route/join/recurrence laws."""

    def __init__(
        self,
        plan: Mapping[str, Any],
        providers: Mapping[str, DispatchProvider],
        project_binding: BindingProjector | None = None,
        admit_contract: Callable[[str, object], bool] | None = None,
        on_testimony: Callable[[dict[str, Any]], None] | None = None,
        now: Callable[[], str] | None = None,
        monotonic: Callable[[], float] | None = None,
        cancelled: Callable[[], bool] | None = None,
    ) -> None:
        plan_type = plan.get("executionEmbodimentPlanType")
        if plan_type not in ("consumer-execution-embodiment-plan.v3", "consumer-execution-embodiment-plan.v4"):
            raise ValueError("GRAPH_SCHEDULER_REQUIRES_PLAN_V3")
        self._graph = cast(Mapping[str, Any], plan["canonicalGraph"])
        self._overlay = cast(Mapping[str, Any], plan["realizationOverlay"])
        graph_type = self._graph.get("graphType")
        self._dispatch_graph_v2 = graph_type == "sda-semantic-execution-graph.v2"
        # The accepted graph/plan pairs are exact: plan v4 carries graph v2
        # only, plan v3 carries graph v1 only. Any other pairing refuses before
        # a provider can run.
        if plan_type != ("consumer-execution-embodiment-plan.v4" if self._dispatch_graph_v2 else "consumer-execution-embodiment-plan.v3"):
            raise ValueError("GRAPH_SCHEDULER_REQUIRES_PLAN_V4" if self._dispatch_graph_v2 else "GRAPH_SCHEDULER_REQUIRES_PLAN_V3")
        if graph_type not in ("sda-semantic-execution-graph.v1", "sda-semantic-execution-graph.v2"):
            raise ValueError("GRAPH_SCHEDULER_REQUIRES_GRAPH_V1")
        if digest(self._graph) != plan.get("canonicalGraphDigest"):
            raise ValueError("CANONICAL_TOPOLOGY_DIVERGENCE")
        if self._overlay.get("canonicalGraphDigest") != plan.get("canonicalGraphDigest"):
            raise ValueError("CANONICAL_TOPOLOGY_DIVERGENCE")
        # The structural validator admits the graph and its overlay before any
        # dispatch admission or provider runs, as in every kernel.
        admission = SemanticExecutionGraphValidator().validate(self._graph, self._overlay)
        if admission["disposition"] != "ADMITTED":
            raise ValueError(f"GRAPH_SCHEDULER_ADMISSION_REJECTED: {canonical_json(admission['findings'])}")
        self._plan_type = str(plan_type)
        # The graph identity every testimony record carries
        # (cell-execution-testimony and edge-execution-testimony schemas).
        self._canonical_graph_digest = str(plan["canonicalGraphDigest"])
        self._realized_graph_digest = realized_graph_digest(self._canonical_graph_digest, self._overlay)
        # Graph-v2 admission is the shared resolver's ruling, computed from
        # host facts before any provider can run. Missing or unadmitted
        # execution features and undeclared broadcast dispatch authorities
        # refuse here; dispatch declarations the shared policy rejects
        # propagate as its refusal.
        self._dispatch_admission: dict[str, Any] | None = None
        if self._dispatch_graph_v2:
            self._dispatch_admission = self._admit_declared_dispatch(plan)
            # The first admitted profile settles declared joins with the shared
            # all-required reducer. A graph declaring any other join policy is
            # refused here, before a provider can run.
            for group in cast(Sequence[Mapping[str, Any]], self._graph["edgeGroups"]):
                if group.get("kind") == "join" and group.get("policy") != "all-required":
                    raise ValueError("GRAPH_DISPATCH_JOIN_POLICY_UNSUPPORTED")
        self._providers = providers
        self._project_binding = project_binding
        self._admit_contract = admit_contract
        self._on_testimony = on_testimony
        self._now = now if now is not None else _utc_now
        self._monotonic = monotonic if monotonic is not None else _monotonic_milliseconds
        self._cancelled = cancelled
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

    def _attach_provider_binding(self, cell_entry: dict[str, Any], cell: Mapping[str, Any], profile: str | None) -> None:
        """The binding of the cell's provider slot names its profile and digest in
        the testimony, as every target's does."""
        slot = cell.get("execution", {}).get("providerSlotId")
        binding = self._bindings.get(slot) if isinstance(slot, str) else None
        if binding is not None:
            cell_entry["providerProfileId"] = binding.get("providerProfileId")
            cell_entry["providerProfileDigest"] = binding.get("providerProfileDigest")
        elif profile is not None:
            cell_entry["providerProfileId"] = profile

    def _admit(self, contract_id: str, value: JsonValue) -> bool:
        if self._admit_contract is None:
            return True
        return self._admit_contract(contract_id, value)

    def _emit(self, entry: dict[str, Any]) -> None:
        if self._on_testimony is not None:
            self._on_testimony(entry)

    @property
    def plan_type(self) -> str:
        return self._plan_type

    @property
    def dispatch_admission(self) -> dict[str, Any] | None:
        """The admitted dispatch authorities when this scheduler owns a
        graph-v2 plan; the shared resolver's ruling is stored before any
        provider can run and is preserved for the invocation's bookkeeping."""

        return self._dispatch_admission

    def _admit_declared_dispatch(self, plan: Mapping[str, Any]) -> dict[str, Any]:
        required_execution_features = self._graph.get("requiredExecutionFeatures") or plan.get("requiredExecutionFeatures")
        if (
            not isinstance(required_execution_features, list)
            or not required_execution_features
            or any(not isinstance(feature, str) or not admits_execution_feature(feature) for feature in required_execution_features)
        ):
            raise ValueError("REQUIRED_EXECUTION_FEATURE_UNSUPPORTED")
        ready_arbitration = self._graph.get("readyArbitration") or plan.get("readyArbitration")
        if ready_arbitration != "causal-activation-order.v1":
            raise ValueError("READY_ARBITRATION_UNSUPPORTED")
        dispatch_authorities = self._graph.get("dispatchAuthorities")
        if not isinstance(dispatch_authorities, list):
            dispatch_authorities = plan.get("dispatchAuthorities")
        authorities = cast(Sequence[Mapping[str, Any]], dispatch_authorities or [])
        declared_authority_ids = {
            str(authority["dispatchAuthorityId"])
            for authority in authorities
            if isinstance(authority.get("dispatchAuthorityId"), str) and authority["dispatchAuthorityId"]
        }
        for group in cast(Sequence[Mapping[str, Any]], self._graph["edgeGroups"]):
            if group.get("kind") == "broadcast" and (
                not isinstance(group.get("dispatchAuthorityId"), str)
                or not group["dispatchAuthorityId"]
                or str(group["dispatchAuthorityId"]) not in declared_authority_ids
            ):
                raise ValueError("GRAPH_DISPATCH_AUTHORITY_NOT_DECLARED")
        return admit_dispatch(authorities, cast(Sequence[str], required_execution_features))

    def _is_cancelled(self) -> bool:
        return self._cancelled is not None and bool(self._cancelled())

    def execute(self, input_value: JsonValue, root_execution_id: str | None = None) -> dict[str, Any]:
        if self._dispatch_graph_v2:
            # A synchronous caller owns the loop at the outer boundary; code
            # already running in an event loop awaits ``execute_async``.
            return asyncio.run(self.execute_async(input_value, root_execution_id))
        return self._execute_serial_v1(input_value, root_execution_id)

    async def execute_async(self, input_value: JsonValue, root_execution_id: str | None = None) -> dict[str, Any]:
        if not self._dispatch_graph_v2:
            return self._execute_serial_v1(input_value, root_execution_id)
        return await self._execute_concurrent_v2(input_value, root_execution_id)

    # Graph-v1's exact token loop, moved verbatim. Graph-v1 digests, testimony
    # order and observed path digests must remain byte-identical, so this body
    # never consults the dispatch admission.
    def _execute_serial_v1(self, input_value: JsonValue, root_execution_id: str | None = None) -> dict[str, Any]:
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
            # A cancellation requested before a token runs: a token that entered
            # by a recurrence follows its authority's declared cancellationPolicy
            # (route-cancelled settles the cell cancelled and follows its
            # cancellation route; complete-current runs the cell, then the run
            # ends cancelled); any other token ends the run cancelled at once. A
            # token that entered by a cancellation route runs.
            recurrence_authority = self._recurrences.get(str(token["recurrence"])) if token.get("recurrence") else None
            cancellation_policy = recurrence_authority.get("cancellationPolicy") if recurrence_authority is not None else None
            cancellation_requested = not token.get("cancellationRouted") and self._is_cancelled()
            if cancellation_requested and cancellation_policy not in ("route-cancelled", "complete-current"):
                return self._serial_result(
                    "cancelled", final[1] if final is not None else token["input"], "CANCELLED", cell_testimony, edge_testimony)
            route_cancellation = cancellation_requested and cancellation_policy == "route-cancelled"
            complete_then_cancel = cancellation_requested and cancellation_policy == "complete-current"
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
            if decomposition is not None and "resume" not in token and not route_cancellation:
                if not self._admit(str(cell["input"]["contractId"]), token["input"]):
                    classification = _outcome_classification(cell, "INPUT_REJECTED")
                    semantic_address = str(cell["semanticAddress"])
                    cell_testimony.append({
                        "testimonyType": "cell-execution-testimony.v1",
                        **self._cell_identity(cell, token["input"], token["input"]),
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
            if route_cancellation:
                outcome, variant, disposition, profile = token["input"], "CANCELLED", "cancelled", None
            elif "resume" in token and cell["execution"].get("authorityId") == "operation:sda-authority-transformation-port.v1":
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
                **self._cell_identity(cell, token["input"], outcome),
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
            self._attach_provider_binding(cell_entry, cell, profile)
            if token.get("iteration"):
                cell_entry["iterationId"] = token["iteration"]
            if classification is not None:
                cell_entry["outcomeClassification"] = classification
            if cell.get("altitude") in ("provider", "physical"):
                evidence = _provider_evidence(outcome)
                if evidence is not None:
                    cell_entry["providerEvidence"] = evidence
            cell_testimony.append(cell_entry)
            self._emit(cell_entry)
            logical_order += 1
            if route_cancellation and not selected:
                raise RuntimeError(
                    f"RECURRENCE_CANCELLATION_ROUTE_MISSING: '{token['recurrence']}' from '{cell_id}'.")
            if complete_then_cancel:
                return self._serial_result("cancelled", outcome, "CANCELLED", cell_testimony, edge_testimony)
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
                iteration = (
                    f"iteration:{edge['recurrenceAuthorityId']}:{recurrence_counts[str(edge['recurrenceAuthorityId'])]}"
                    if edge["kind"] == "recurrence" else token.get("iteration")
                )
                target_address = str(self._cells[str(edge["to"]["cellId"])]["semanticAddress"])
                edge_testimony.append({
                    "testimonyType": "edge-execution-testimony.v1",
                    **self._edge_identity(edge, outcome),
                    "edgeId": edge["edgeId"],
                    "sourceCellExecutionId": execution_id,
                    "destinationCellId": edge["to"]["cellId"],
                    **({"bindingAuthorityId": binding_authority_id, "bindingResultDigest": digest(edge_input)}
                       if isinstance(binding_authority_id, str) else {}),
                    **({"groupId": edge["groupId"]} if edge.get("groupId") else {}),
                    **({"iterationId": iteration} if iteration else {}),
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
                if edge["kind"] == "recurrence":
                    next_token["recurrence"] = edge["recurrenceAuthorityId"]
                if edge["kind"] == "cancellation":
                    next_token["cancellationRouted"] = True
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
        return self._serial_result(disposition, outcome, variant, cell_testimony, edge_testimony)

    @staticmethod
    def _serial_result(
        disposition: Disposition,
        outcome: JsonValue,
        variant: str,
        cell_testimony: list[dict[str, Any]],
        edge_testimony: list[dict[str, Any]],
    ) -> dict[str, Any]:
        """The graph-v1 result: the outcome, its testimony and the digest of its
        observed path."""
        path_subject = {
            "cells": [{key: item[key] for key in ("cellId", "occurrenceId", "outcomeVariant", "disposition")} | {"iterationId": item.get("iterationId")} for item in cell_testimony],
            "edges": [{key: item[key] for key in ("edgeId", "admissionDisposition")} | {"iterationId": item.get("iterationId")} for item in edge_testimony],
        }
        return {
            "disposition": disposition,
            "outcome": outcome,
            "outcomeVariant": variant,
            "cellTestimony": cell_testimony,
            "edgeTestimony": edge_testimony,
            "observedPathDigest": digest(path_subject),
        }

    # Graph-v2 bounded concurrent dispatch. One owner loop serializes every
    # graph mutation: it starts exactly the operations the shared plan-dispatch
    # admits, awaits the next owned completion without awaiting any operation
    # inline, commits it here, enqueues its routed contribution and repeats.
    # Worker continuations never touch the ready queue, joins or testimony.
    async def _execute_concurrent_v2(self, input_value: JsonValue, supplied_root_execution_id: str | None) -> dict[str, Any]:
        root_id = supplied_root_execution_id or f"execution:{self._graph['graphId']}"
        self._root_input = input_value
        invocation = _DispatchInvocation()
        invocation.ready.append(_DispatchToken(cell_id=str(self._graph["rootCellId"]), input=input_value, parent_execution_id=None))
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
            invocation.recurrence_limits[authority_id] = limit
        declared_authorities = list(cast(Sequence[Mapping[str, Any]], self._graph.get("dispatchAuthorities") or []))
        admissions = {
            str(item["dispatchAuthorityId"]): item
            for item in cast(Sequence[Mapping[str, Any]], (self._dispatch_admission or {}).get("admissions") or [])
        }
        # Invocation-wide effect capacity is the admitted authority bound; a
        # graph with no declared authority falls back to its declared budget or
        # to the verified host ceiling.
        effect_ceiling = (
            min(int(item["effectPermits"]) for item in admissions.values())
            if admissions
            else int(cast(Mapping[str, Any], self._graph.get("executionBudget") or {}).get("maximumInFlightEffects") or HOST_MAXIMUM_IN_FLIGHT_EFFECTS)
        )
        # The declared deadline starts when the invocation enters admission. It
        # is a scheduling fact for plan-dispatch; it never cancels siblings.
        deadline_ms = cast(Mapping[str, Any], self._graph.get("executionBudget") or {}).get("deadlineMs")
        deadline_at = self._monotonic() + int(deadline_ms) if isinstance(deadline_ms, int) and not isinstance(deadline_ms, bool) else float("inf")

        def deadline_expired() -> bool:
            return self._monotonic() >= deadline_at

        start_sequence = 0
        while invocation.ready or invocation.pending or invocation.in_flight:
            cancelled = self._is_cancelled()
            expired = deadline_expired()
            if cancelled or expired:
                # Stop starting: queued and unprocessed tokens are dropped, and
                # no sibling cancellation is requested. Started operations are
                # drained before this invocation returns.
                invocation.ready.clear()
                if invocation.pending:
                    self._start_planned_operations(invocation, declared_authorities, admissions, effect_ceiling, cancelled, expired)
                invocation.pending.clear()
                if not invocation.in_flight:
                    break
                await self._await_next_completion(invocation, root_id)
                continue
            if invocation.ready:
                token = invocation.ready.popleft()
                await self._process_ready_token(invocation, token, root_id, start_sequence)
                start_sequence += 1
                continue
            if invocation.pending:
                self._start_planned_operations(invocation, declared_authorities, admissions, effect_ceiling, False, False)
                if not invocation.in_flight:
                    continue
                # A queued leg can only progress when a started operation
                # settles, so ownership returns to the completion set.
                await self._await_next_completion(invocation, root_id)
                continue
            await self._await_next_completion(invocation, root_id)
        if self._is_cancelled():
            # A cancelled command still observes and commits every started
            # operation before returning; the result is terminal cancellation.
            return self._v2_result(invocation, "cancelled", invocation.terminal.value if invocation.terminal else self._root_input, "CANCELLED")
        if deadline_expired():
            raise RuntimeError("GRAPH_DISPATCH_DEADLINE_EXPIRED")
        terminal = invocation.terminal
        if terminal is None:
            raise RuntimeError("GRAPH_SCHEDULER_NO_TERMINAL_OUTCOME")
        return self._v2_result(invocation, terminal.disposition, terminal.value, terminal.variant)

    def _v2_result(self, invocation: _DispatchInvocation, disposition: Disposition, outcome: JsonValue, variant: str) -> dict[str, Any]:
        path_subject = {
            "cells": [
                {
                    "cellId": item["cellId"],
                    "occurrenceId": item["occurrenceId"],
                    "iterationId": item.get("iterationId"),
                    "outcomeVariant": item["outcomeVariant"],
                    "disposition": item["disposition"],
                }
                for item in sorted(invocation.cell_testimony, key=lambda entry: entry["logicalOrder"])
            ],
            "edges": [
                {
                    "edgeId": item["edgeId"],
                    "iterationId": item.get("iterationId"),
                    "admissionDisposition": item["admissionDisposition"],
                }
                for item in sorted(invocation.edge_testimony, key=lambda entry: entry["logicalOrder"])
            ],
        }
        return {
            "disposition": disposition,
            "outcome": outcome,
            "outcomeVariant": variant,
            "cellTestimony": invocation.cell_testimony,
            "edgeTestimony": invocation.edge_testimony,
            "observedPathDigest": digest(path_subject),
        }

    # Resolves one ready token through the coordinator. Immediate work commits
    # inline; a provider start becomes a pending operation for the next plan.
    async def _process_ready_token(
        self,
        invocation: _DispatchInvocation,
        token: _DispatchToken,
        root_id: str,
        start_sequence: int,
    ) -> None:
        cell = self._cells[token.cell_id]
        occurrence = invocation.occurrences.get(token.cell_id, 0) + 1
        invocation.occurrences[token.cell_id] = occurrence
        execution_id = token.resume_execution_id or f"{root_id}:{token.cell_id}:{occurrence}"
        if execution_id not in self._parent_execution_by_execution:
            self._parent_execution_by_execution[execution_id] = token.parent_execution_id
        if execution_id not in self._cell_id_by_execution:
            self._cell_id_by_execution[execution_id] = token.cell_id
        if cell.get("altitude") == "scenario" and token.resume_execution_id is None:
            self._scenario_input_by_execution[execution_id] = token.input
        started_at = self._now()
        started_mono = self._monotonic()
        if token.resume_execution_id is not None and execution_id in invocation.pending_timings:
            started_at, started_mono = invocation.pending_timings.pop(execution_id)
        decomposition = self._decompositions.get(token.cell_id)
        if decomposition is not None and token.resume_execution_id is None:
            if not self._admit(str(cell["input"]["contractId"]), token.input):
                rejected = _Outcome(token.input, "INPUT_REJECTED", "rejected")
                await self._v2_commit_cell(invocation, token, cell, execution_id, root_id, rejected, None, started_at, started_mono)
                return
            invocation.pending_timings[execution_id] = (started_at, started_mono)
            for entry in sorted(str(cell_id) for cell_id in cast(Sequence[str], decomposition["entryCellIds"])):
                invocation.ready.append(_DispatchToken(
                    cell_id=entry,
                    input=token.input,
                    parent_execution_id=execution_id,
                    iteration_id=token.iteration_id,
                    return_iteration_ids=[*token.return_iteration_ids, token.iteration_id],
                    decomposition_inputs=[*token.decomposition_inputs, token.input],
                    # The branch scope identity descends with the entry tokens
                    # so the leg stays one admitted unit: its descendants are
                    # planned under the same authority, activation and branch
                    # ordinal, and only the leg's settlement releases the slot.
                    broadcast_activation_key=token.broadcast_activation_key,
                    dispatch_authority_id=token.dispatch_authority_id,
                    branch_ordinal=token.branch_ordinal,
                    activation_order=token.activation_order,
                ))
            return
        prepared: _PreparedCell
        if token.resume_execution_id is not None and cell["execution"].get("authorityId") == "operation:sda-authority-transformation-port.v1":
            entering_input = token.entering_input if token.has_entering_input else token.input
            prepared = await self._v2_prepare_cell(
                invocation, cell, entering_input, entering_input, execution_id, root_id,
                self._scenario_root_input(token.cell_id, token.parent_execution_id),
                token.provider_activation_key,
            )
        elif token.resume_execution_id is not None:
            return_source = self._cells.get(str(token.return_source_cell_id))
            provider_parent = (
                self._cells.get(str(return_source.get("parentCellId")))
                if return_source is not None and return_source.get("altitude") == "physical"
                else None
            )
            descent_outcome = (
                self._provider_outcome_by_parent_execution.get(str(token.resume_execution_id))
                if provider_parent is not None and provider_parent.get("altitude") == "provider"
                else None
            )
            if descent_outcome is not None:
                outcome = _Outcome(descent_outcome[0], descent_outcome[1], descent_outcome[2])
            else:
                outcome = _Outcome(token.input, self._variant(token.input, cell), "completed")
            prepared = _PreparedCell(cell, execution_id, None, token.input, None, None, outcome)
        elif not self._admit(str(cell["input"]["contractId"]), token.input):
            prepared = _PreparedCell(cell, execution_id, None, token.input, None, None, _Outcome(token.input, "INPUT_REJECTED", "rejected"))
        else:
            prepared = await self._v2_prepare_cell(
                invocation, cell, token.input, token.decomposition_inputs[-1] if token.decomposition_inputs else None,
                execution_id, root_id,
                token.input if cell.get("altitude") == "scenario" and token.resume_execution_id is None
                else self._scenario_root_input(token.cell_id, token.parent_execution_id),
                token.provider_activation_key,
            )
        if prepared.immediate is not None:
            await self._v2_commit_cell(invocation, token, cell, execution_id, root_id, prepared.immediate, prepared.profile, started_at, started_mono)
            return
        invocation.pending.append(_PendingStart(prepared, token, token.dispatch_authority_id, started_at, started_mono, start_sequence))

    # Everything before the provider call: fold, junction, binding resolution,
    # declared port-input write and provider-input read. Port input is keyed by
    # provider activation, never by a static cell id, so repeated and nested
    # activations cannot overwrite each other.
    async def _v2_prepare_cell(
        self,
        invocation: _DispatchInvocation,
        cell: Mapping[str, Any],
        input_value: JsonValue,
        decomposition_input: JsonValue | None,
        execution_id: str,
        root_id: str,
        scenario_root: JsonValue | None,
        provider_activation_key: str | None,
    ) -> _PreparedCell:
        execution = cast(Mapping[str, Any], cell["execution"])
        # Kernel-native `for-each` fold: the scheduler owns iteration, ordering and bound.
        if execution.get("authorityId") == "operation:for-each":
            outcome, profile = await self._v2_execute_fold(cell, input_value, execution_id, root_id, scenario_root)
            return _PreparedCell(cell, execution_id, profile, input_value, None, None, outcome)
        slot = execution.get("providerSlotId")
        if slot is None and execution.get("kind") == "junction":
            variant = ("TRUE" if _js_boolean(input_value) else "FALSE") \
                if execution.get("authorityId") == "junction:boolean-selection.v1" else self._variant(input_value, cell)
            return _PreparedCell(cell, execution_id, None, input_value, None, None, _Outcome(input_value, variant, "completed"))
        binding = self._bindings.get(str(slot))
        if cell.get("altitude") == "physical" and execution.get("observational") is True:
            if slot is not None and binding is None:
                raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{slot}'")
            return _PreparedCell(cell, execution_id, None, input_value, None, None, _Outcome(input_value, self._variant(input_value, cell), "completed"))
        if binding is None:
            raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{slot}'")
        profile = str(binding["providerProfileId"])
        provider = self._providers.get(profile)
        if provider is None:
            raise RuntimeError(f"PROVIDER_BINDING_DIVERGENCE: '{profile}'")
        if cell.get("altitude") == "provider":
            invocation.port_input_by_provider_activation[execution_id] = input_value
        provider_input = input_value
        if (
            cell.get("altitude") == "physical"
            and provider_activation_key is not None
            and provider_activation_key in invocation.port_input_by_provider_activation
        ):
            provider_input = invocation.port_input_by_provider_activation[provider_activation_key]
        context = GraphExecutionContext(
            graph_id=str(self._graph["graphId"]), cell_id=str(cell["cellId"]), cell_execution_id=execution_id,
            root_execution_id=root_id, provider_profile_id=profile,
            configuration=cast(Mapping[str, JsonValue] | None, execution.get("configuration")),
            primitive_profile_id=cast(str | None, execution.get("primitiveProfileId") or None),
            altitude=cast(str | None, cell.get("altitude")),
            authority_id=cast(str | None, execution.get("authorityId")),
            decomposition_input=decomposition_input,
            root_input=scenario_root,
        )
        return _PreparedCell(cell, execution_id, profile, provider_input, provider, context, None)

    async def _v2_execute_fold(
        self,
        cell: Mapping[str, Any],
        input_value: JsonValue,
        execution_id: str,
        root_id: str,
        scenario_root: JsonValue | None,
    ) -> tuple[_Outcome, str | None]:
        """Kernel-native `for-each`: the scheduler owns iteration, ordering and bound."""
        execution = cast(Mapping[str, Any], cell["execution"])
        configuration = cast(Mapping[str, Any], execution.get("configuration") or {})
        collection = self._at_path(input_value, str(configuration.get("collectionValuePath", "")))
        if not isinstance(collection, list):
            return _Outcome({"code": "FOR_EACH_COLLECTION_REJECTED", "path": configuration.get("collectionValuePath")}, "FAILURE", "failed"), None
        collection_contract = configuration.get("collectionContractId")
        if isinstance(collection_contract, str) and not self._admit(collection_contract, collection):
            return _Outcome(input_value, "INPUT_REJECTED", "rejected"), None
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
                return _Outcome(input_value, "INPUT_REJECTED", "rejected"), None
            context = GraphExecutionContext(
                graph_id=str(self._graph["graphId"]), cell_id=str(cell["cellId"]), cell_execution_id=execution_id,
                root_execution_id=root_id, provider_profile_id=profile,
                configuration=cast(Mapping[str, JsonValue] | None, execution.get("configuration")),
                primitive_profile_id=cast(str | None, execution.get("primitiveProfileId") or None),
                altitude=cast(str | None, cell.get("altitude")),
                authority_id=cast(str | None, execution.get("authorityId")),
                fold_index=index,
                root_input=scenario_root,
            )
            raw = provider(element, context)
            if inspect.isawaitable(raw):
                raw = await raw
            results.append(cast(JsonValue, raw["outcomeValue"]) if isinstance(raw, Mapping) and "outcomeValue" in raw else cast(JsonValue, raw))
        return _Outcome(cast(JsonValue, results), "SUCCESS", "completed"), profile

    async def _v2_invoke_provider(self, prepared: _PreparedCell) -> _Outcome:
        cell = prepared.cell
        try:
            provider = cast(DispatchProvider, prepared.provider)
            context = cast(GraphExecutionContext, prepared.context)
            # An awaitable provider runs on the event loop and genuinely
            # overlaps its siblings. A synchronous provider is adapted through
            # a bounded worker so an admitted blocking call still overlaps; the
            # in-flight effect permit stays charged for the whole call.
            # Cancelling the await is not proof the worker stopped: the thread
            # is not interruptible, and the coordinator drains the await before
            # returning, exactly as the honest Python target limit requires.
            if inspect.iscoroutinefunction(provider) or inspect.iscoroutinefunction(getattr(provider, "__call__", None)):
                raw = await cast(Callable[[JsonValue, GraphExecutionContext], Awaitable[Any]], provider)(prepared.provider_input, context)
            else:
                raw = await asyncio.to_thread(provider, prepared.provider_input, context)
                if inspect.isawaitable(raw):
                    raw = await raw
        except (KeyboardInterrupt, SystemExit):
            raise
        except (Exception, asyncio.CancelledError) as error:
            # A cell's refusal is a cell outcome, not an invocation failure:
            # the declared graph owns the failure edge.
            return _Outcome({"code": "CELL_EXECUTION_FAILED", "message": str(error)}, "FAILURE", "failed")
        if isinstance(raw, Mapping) and "outcomeValue" in raw:
            outcome = cast(JsonValue, raw["outcomeValue"])
            return _Outcome(
                outcome,
                str(raw.get("outcomeVariant") or self._variant(outcome, cell)),
                cast(Disposition, raw.get("disposition") or "completed"),
            )
        outcome = cast(JsonValue, raw)
        return _Outcome(outcome, self._variant(outcome, cell), "completed")

    # The shared plan-dispatch entry is authoritative for every declared
    # broadcast leg: this method builds the eligible descriptors in the
    # group's declared edgeIds order and starts exactly what it returns.
    def _start_planned_operations(
        self,
        invocation: _DispatchInvocation,
        declared_authorities: Sequence[Mapping[str, Any]],
        admissions: Mapping[str, Mapping[str, Any]],
        effect_ceiling: int,
        cancelled: bool,
        deadline_expired: bool,
    ) -> None:
        if cancelled or deadline_expired:
            return
        # A pending operation whose leg already holds its branch scope is a
        # descendant of a running leg: the slot is already charged, so it
        # starts directly under the invocation-wide effect ceiling and never
        # competes for another branch permit.
        index = 0
        while index < len(invocation.pending) and len(invocation.in_flight) < effect_ceiling:
            pending = invocation.pending[index]
            scope_key = self._branch_scope_key(pending.token)
            if scope_key is None or scope_key not in invocation.held_branch_scopes:
                index += 1
                continue
            invocation.pending.pop(index)
            self._v2_start_pending(invocation, pending)
        for authority in declared_authorities:
            authority_id = str(authority["dispatchAuthorityId"])
            # One descriptor per leg that does not yet hold its scope: the
            # leg's first pending operation is its entry into the plan. The
            # declared order stays causal: activation order, then branch
            # ordinal, then the order each operation became ready.
            by_scope: dict[str, _PendingStart] = {}
            for item in invocation.pending:
                if item.authority_id != authority_id:
                    continue
                scope_key = self._branch_scope_key(item.token)
                if scope_key is not None and scope_key in invocation.held_branch_scopes:
                    continue
                key = scope_key if scope_key is not None else f"occurrence:{item.prepared.execution_id}"
                existing = by_scope.get(key)
                if existing is None or item.start_sequence < existing.start_sequence:
                    by_scope[key] = item
            ready = sorted(by_scope.values(), key=lambda item: (item.token.activation_order, item.token.branch_ordinal))
            if not ready:
                continue
            descriptors = [
                {
                    "branchId": item.token.cell_id,
                    "activationId": item.token.broadcast_activation_key,
                    "occurrenceId": item.prepared.execution_id,
                }
                for item in ready
            ]
            active_count = invocation.active_branch_scopes.get(authority_id, 0)
            admitted = admissions.get(authority_id)
            if admitted is None:
                raise RuntimeError(f"GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '{authority_id}'")
            plan = plan_dispatch(
                authority, descriptors, active_count, int(admitted["capacity"]) - active_count,
                effect_ceiling - len(invocation.in_flight), cancelled, deadline_expired,
            )
            by_occurrence = {item.prepared.execution_id: item for item in ready}
            for descriptor in cast(Sequence[Mapping[str, Any]], plan["start"]):
                occurrence_id = str(descriptor["occurrenceId"])
                planned = by_occurrence.get(occurrence_id)
                if planned is None:
                    raise RuntimeError(f"GRAPH_DISPATCH_PLAN_DESCRIPTOR_DIVERGENCE: '{occurrence_id}'")
                del by_occurrence[occurrence_id]
                invocation.pending.remove(planned)
                self._v2_start_pending(invocation, planned)
        # Ordinary (non-broadcast) cells have no dispatch authority to plan
        # against; the invocation-wide admitted effect ceiling still bounds
        # them. The first profile does not arbitrate ordinary cells against
        # declared broadcast legs.
        index = 0
        while index < len(invocation.pending) and len(invocation.in_flight) < effect_ceiling:
            if invocation.pending[index].authority_id is not None:
                index += 1
                continue
            pending = invocation.pending.pop(index)
            self._v2_start_pending(invocation, pending)

    # The branch scope identity a token carries: authority, broadcast
    # activation and declared branch ordinal. Descendant tokens inherit it
    # through decomposition and routing, so a leg is linked by its scope key,
    # never by a cell id. A token without an authority is not leg work.
    @staticmethod
    def _branch_scope_key(token: _DispatchToken) -> str | None:
        if token.dispatch_authority_id is None:
            return None
        return f"{token.dispatch_authority_id}|{token.broadcast_activation_key}|{token.branch_ordinal}"

    def _v2_start_pending(self, invocation: _DispatchInvocation, pending: _PendingStart) -> None:
        # The first start inside a leg admits and charges its branch scope;
        # every later descendant start in the same leg rides the held slot.
        scope_key = self._branch_scope_key(pending.token)
        if pending.authority_id is not None and scope_key is not None and scope_key not in invocation.held_branch_scopes:
            invocation.held_branch_scopes.add(scope_key)
            invocation.active_branch_scopes[pending.authority_id] = invocation.active_branch_scopes.get(pending.authority_id, 0) + 1
        invocation.in_flight.append(_InFlightOperation(pending, asyncio.ensure_future(self._v2_invoke_provider(pending.prepared))))

    # The routed settlement contribution has committed; the leg that owns the
    # inherited branch scope releases its slot. Idempotent: duplicate
    # settlements and already-released scopes commit nothing further.
    def _v2_release_branch_scope(self, invocation: _DispatchInvocation, token: _DispatchToken) -> None:
        scope_key = self._branch_scope_key(token)
        if scope_key is None or scope_key not in invocation.held_branch_scopes:
            return
        invocation.held_branch_scopes.discard(scope_key)
        if token.dispatch_authority_id is not None:
            invocation.active_branch_scopes[token.dispatch_authority_id] = invocation.active_branch_scopes.get(token.dispatch_authority_id, 0) - 1

    async def _await_next_completion(self, invocation: _DispatchInvocation, root_id: str) -> None:
        tasks = [item.operation for item in invocation.in_flight]
        if not tasks:
            await asyncio.sleep(0)
            return
        await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        completed = [item for item in invocation.in_flight if item.operation.done()]
        completed.sort(key=lambda item: item.start.start_sequence)
        for item in completed:
            invocation.in_flight.remove(item)
            try:
                outcome = item.operation.result()
            except (Exception, asyncio.CancelledError) as error:
                outcome = _Outcome({"code": "CELL_EXECUTION_FAILED", "message": str(error)}, "FAILURE", "failed")
            await self._v2_commit_cell(
                invocation, item.start.token, item.start.prepared.cell, item.start.prepared.execution_id,
                root_id, outcome, item.start.prepared.profile, item.start.started_at, item.start.started_mono,
            )
            # The branch scope is not released here: only the leg's routed
            # settlement contribution releases it, so a decomposed leg keeps
            # its slot across descendant operations.

    # Post-provider work for graph-v2, committed only on the coordinator:
    # outcome admission, variant, testimony, edge selection/routing, join
    # reduction and downstream enqueue.
    async def _v2_commit_cell(
        self,
        invocation: _DispatchInvocation,
        token: _DispatchToken,
        cell: Mapping[str, Any],
        execution_id: str,
        root_id: str,
        outcome: _Outcome,
        profile: str | None,
        started_at: str,
        started_mono: float,
    ) -> None:
        if not outcome.variant:
            outcome = _Outcome(outcome.value, self._variant(outcome.value, cell), outcome.disposition)
        if outcome.disposition == "completed" and not self._admit(str(cell["outcome"]["contractId"]), outcome.value):
            outcome = _Outcome(outcome.value, "OUTCOME_REJECTED", "rejected")
        if cell.get("altitude") == "provider" and token.parent_execution_id is not None:
            self._provider_outcome_by_parent_execution[token.parent_execution_id] = (outcome.value, outcome.variant, outcome.disposition)
        selected = self._select_edges(token.cell_id, outcome.variant, outcome.disposition, invocation.recurrence_counts, invocation.recurrence_limits)
        classification = _outcome_classification(cell, outcome.variant)
        address = str(cell["semanticAddress"])
        cell_entry: dict[str, Any] = {
            "testimonyType": "cell-execution-testimony.v1",
            **self._cell_identity(cell, token.input, outcome.value),
            "cellId": token.cell_id,
            "cellAltitude": cell.get("altitude"),
            "cellExecutionId": execution_id,
            "rootExecutionId": root_id,
            "parentCellExecutionId": token.parent_execution_id,
            "occurrenceId": execution_id,
            "outcomeVariant": outcome.variant,
            "outcomeContractId": cell["outcome"]["contractId"],
            "disposition": outcome.disposition,
            "selectedEdgeIds": [edge["edgeId"] for edge in selected],
            "logicalOrder": invocation.logical_order,
            "startedAt": started_at,
            "completedAt": self._now(),
            "durationMilliseconds": self._monotonic() - started_mono,
            "semanticAddress": address,
            "display": _display_entry(_entry_status(classification, outcome.disposition), address),
        }
        self._attach_provider_binding(cell_entry, cell, profile)
        if token.iteration_id is not None:
            cell_entry["iterationId"] = token.iteration_id
        if classification is not None:
            cell_entry["outcomeClassification"] = classification
        if cell.get("altitude") in ("provider", "physical"):
            evidence = _provider_evidence(outcome.value)
            if evidence is not None:
                cell_entry["providerEvidence"] = evidence
        invocation.cell_testimony.append(cell_entry)
        self._emit(cell_entry)
        invocation.logical_order += 1
        if not selected:
            invocation.terminal = outcome
            return
        # Every edge of one broadcast group selected by this commit shares one
        # activation identity, so the whole group is one activation and its legs
        # converge on one join scope.
        broadcast_activations: dict[str, tuple[str, str, int]] = {}
        for edge in selected:
            edge_started_at = self._now()
            edge_started_mono = self._monotonic()
            edge_iteration_id = (
                f"iteration:{edge['recurrenceAuthorityId']}:{invocation.recurrence_counts[str(edge['recurrenceAuthorityId'])]}"
                if edge["kind"] == "recurrence" else token.iteration_id
            )
            if isinstance(edge.get("joinSlotId"), str):
                self._v2_commit_join_edge(
                    invocation, token, edge, str(edge["joinSlotId"]), outcome, execution_id,
                    edge_iteration_id, edge_started_at, edge_started_mono,
                )
                continue
            edge_input = outcome.value
            binding_authority_id = edge.get("bindingAuthorityId")
            if isinstance(binding_authority_id, str):
                if self._project_binding is None:
                    raise RuntimeError(f"UNDECLARED_EDGE_BINDING_MECHANIC: '{binding_authority_id}'")
                edge_input = self._project_binding(binding_authority_id, edge_input)
            self._v2_record_edge_testimony(invocation, edge, execution_id, "admitted", edge_iteration_id, edge_started_at, edge_started_mono,
                                           outcome.value)
            destination = str(edge["to"]["cellId"])
            destination_cell = self._cells[destination]
            iteration = (
                f"iteration:{edge['recurrenceAuthorityId']}:{invocation.recurrence_counts[str(edge['recurrenceAuthorityId'])]}"
                if edge["kind"] == "recurrence" else token.iteration_id
            )
            return_iterations = token.return_iteration_ids
            decomposition_inputs = token.decomposition_inputs
            destination_iteration = return_iterations[-1] if edge["kind"] == "return" and return_iterations else iteration
            destination_return_iterations = return_iterations[:-1] if edge["kind"] == "return" else return_iterations
            destination_decomposition_inputs = decomposition_inputs[:-1] if edge["kind"] == "return" else decomposition_inputs
            # Descendant tokens (sequence and return paths inside a leg) keep
            # the token's branch scope identity until the leg settles; a
            # declared broadcast edge mints the next activation's identity.
            broadcast_activation_key = token.broadcast_activation_key
            dispatch_authority_id = token.dispatch_authority_id
            branch_ordinal = token.branch_ordinal
            activation_order = token.activation_order
            group_id = edge.get("groupId")
            if isinstance(group_id, str) and self._groups.get(group_id, {}).get("kind") == "broadcast":
                activation = broadcast_activations.get(group_id)
                if activation is None:
                    ordinal = invocation.broadcast_activation_ordinals.get(group_id, 0)
                    invocation.broadcast_activation_ordinals[group_id] = ordinal + 1
                    authority_id = str(self._groups[group_id].get("dispatchAuthorityId"))
                    activation = (f"{group_id}#{ordinal}", authority_id, invocation.next_activation_order)
                    invocation.next_activation_order += 1
                    invocation.dispatch_authority_by_activation[activation[0]] = authority_id
                    broadcast_activations[group_id] = activation
                broadcast_activation_key = activation[0]
                dispatch_authority_id = activation[1]
                branch_ordinal = _broadcast_branch_ordinal(self._groups[group_id], str(edge["edgeId"]))
                activation_order = activation[2]
            invocation.ready.append(_DispatchToken(
                cell_id=destination,
                input=edge_input,
                parent_execution_id=token.parent_execution_id,
                resume_execution_id=(token.parent_execution_id or f"{root_id}:{destination}:1") if edge["kind"] == "return" else None,
                iteration_id=destination_iteration,
                return_iteration_ids=destination_return_iterations,
                decomposition_inputs=destination_decomposition_inputs,
                entering_input=decomposition_inputs[-1] if edge["kind"] == "return" and decomposition_inputs else None,
                return_source_cell_id=token.cell_id if edge["kind"] == "return" else None,
                broadcast_activation_key=broadcast_activation_key,
                dispatch_authority_id=dispatch_authority_id,
                branch_ordinal=branch_ordinal,
                activation_order=activation_order,
                provider_activation_key=execution_id if cell.get("altitude") == "provider" and destination_cell.get("altitude") == "physical" else None,
                has_entering_input=edge["kind"] == "return" and bool(decomposition_inputs),
            ))

    # A completion routed on an edge carrying joinSlotId is one terminal branch
    # settlement. The shared reduce-completion entry owns slot bookkeeping and
    # the join ruling; this adapter only supplies the fact and acts on the
    # returned route. An exact duplicate commits nothing further.
    def _v2_commit_join_edge(
        self,
        invocation: _DispatchInvocation,
        token: _DispatchToken,
        edge: Mapping[str, Any],
        slot_id: str,
        outcome: _Outcome,
        execution_id: str,
        edge_iteration_id: str | None,
        started_at: str,
        started_mono: float,
    ) -> None:
        join_group_id = str(edge["groupId"])
        join_authority = self._groups.get(join_group_id)
        if join_authority is None:
            raise RuntimeError(f"GRAPH_DISPATCH_JOIN_GROUP_MISSING: '{join_group_id}'")
        authority_id = token.dispatch_authority_id
        if authority_id is None and token.broadcast_activation_key is not None:
            authority_id = invocation.dispatch_authority_by_activation.get(token.broadcast_activation_key)
        if authority_id is None:
            raise RuntimeError("GRAPH_DISPATCH_JOIN_WITHOUT_AUTHORITY")
        dispatch_authority = next(
            (
                item
                for item in cast(Sequence[Mapping[str, Any]], self._graph.get("dispatchAuthorities") or [])
                if str(item["dispatchAuthorityId"]) == authority_id
            ),
            None,
        )
        if dispatch_authority is None:
            raise RuntimeError(f"GRAPH_DISPATCH_AUTHORITY_NOT_ADMITTED: '{authority_id}'")
        activation_key = token.broadcast_activation_key or execution_id
        join_key = f"{join_group_id}:{activation_key}"
        state = invocation.join_settlement_states.get(join_key)
        if state is None:
            state = _initial_join_state(join_authority)
        completion = {
            "occurrenceId": execution_id,
            "branchId": slot_id,
            "slotId": slot_id,
            "disposition": outcome.disposition,
            "terminal": True,
            "afterCancellation": self._is_cancelled(),
            "outcomeEnvelope": settlement_outcome_envelope(
                self._cells[str(edge["from"]["cellId"])], {"outcomeValue": outcome.value}),
        }
        reduced = reduce_completion(dispatch_authority, join_authority, completion, state)
        # The leg's settlement contribution has reached the convergence
        # boundary, so the leg releases its branch scope here. Link by the
        # inherited branch scope key (authority, activation, branch ordinal),
        # never by cell id: a decomposed leg's contributor is a descendant.
        # The release is synchronous inside this commit: no new leg can be
        # planned until the whole contribution is recorded below.
        self._v2_release_branch_scope(invocation, token)
        if reduced["status"] == "IGNORED":
            return
        invocation.join_settlement_states[join_key] = cast(dict[str, Any], reduced["state"])
        admission = "buffered"
        join = reduced.get("join")
        if reduced["status"] == "SETTLED" and isinstance(join, Mapping) and join.get("status") == "ADMITTED":
            admission = "admitted"
            # One join activation enqueues its declared join cell exactly once,
            # even when two settlements become complete in the same reduction.
            if join_key not in invocation.enqueued_join_activations:
                invocation.enqueued_join_activations.add(join_key)
                invocation.ready.append(_DispatchToken(
                    cell_id=str(join["joinCellId"]),
                    input=cast(JsonValue, join["settlements"]),
                    parent_execution_id=token.parent_execution_id,
                    iteration_id=token.iteration_id,
                    broadcast_activation_key=token.broadcast_activation_key,
                ))
        self._v2_record_edge_testimony(invocation, edge, execution_id, admission, edge_iteration_id, started_at, started_mono,
                                       outcome.value)

    # The members the testimony schemas require beyond a record's own: the
    # graph identity, and the input, authority and outcome digests, held as
    # the C# and Node schedulers hold them.
    def _cell_identity(self, cell: Mapping[str, Any], input_value: object, outcome_value: object) -> dict[str, Any]:
        execution = cell.get("execution") or {}
        return {
            "graphId": self._graph["graphId"],
            "canonicalGraphDigest": self._canonical_graph_digest,
            "realizedGraphDigest": self._realized_graph_digest,
            "inputContractId": (cell.get("input") or {}).get("contractId"),
            "inputDigest": digest(input_value),
            "executionAuthorityId": execution.get("authorityId"),
            "authorityDigest": execution.get("authorityDigest"),
            "outcomeDigest": digest(outcome_value),
        }

    def _edge_identity(self, edge: Mapping[str, Any], source_outcome: object) -> dict[str, Any]:
        return {
            "graphId": self._graph["graphId"],
            "canonicalGraphDigest": self._canonical_graph_digest,
            "edgeAuthorityDigest": edge.get("authorityDigest"),
            "sourceOutcomeDigest": digest(source_outcome),
            "destinationPortId": (edge.get("to") or {}).get("portId"),
        }

    def _v2_record_edge_testimony(
        self,
        invocation: _DispatchInvocation,
        edge: Mapping[str, Any],
        source_execution_id: str,
        admission: str,
        iteration_id: str | None,
        started_at: str,
        started_mono: float,
        source_outcome: object = None,
    ) -> None:
        destination = str(edge["to"]["cellId"])
        target_address = str(self._cells[destination]["semanticAddress"])
        entry: dict[str, Any] = {
            "testimonyType": "edge-execution-testimony.v1",
            **self._edge_identity(edge, source_outcome),
            "edgeId": edge["edgeId"],
            "sourceCellExecutionId": source_execution_id,
            "destinationCellId": destination,
            **({"groupId": edge["groupId"]} if edge.get("groupId") else {}),
            "admissionDisposition": admission,
            "logicalOrder": invocation.logical_order,
            "semanticAddress": target_address,
            "display": _display_entry(_admission_status(admission), target_address, admission),
            "startedAt": started_at,
            "completedAt": self._now(),
            "durationMilliseconds": self._monotonic() - started_mono,
        }
        if iteration_id is not None:
            entry["iterationId"] = iteration_id
        invocation.edge_testimony.append(entry)
        invocation.logical_order += 1
        self._emit(entry)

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
            primitive_profile_id=cast(str | None, execution.get("primitiveProfileId") or None),
            altitude=cast(str | None, cell.get("altitude")),
            authority_id=cast(str | None, execution.get("authorityId")),
            decomposition_input=decomposition_input,
            root_input=scenario_root,
        )
        try:
            raw = provider(physical_input, context)
        except Exception as error:
            # A cell's refusal is a cell outcome, not an invocation failure:
            # the declared graph owns the failure edge.
            return {"code": "CELL_EXECUTION_FAILED", "message": str(error)}, "FAILURE", "failed", profile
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
                primitive_profile_id=cast(str | None, execution.get("primitiveProfileId") or None),
                altitude=cast(str | None, cell.get("altitude")),
                authority_id=cast(str | None, execution.get("authorityId")),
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
