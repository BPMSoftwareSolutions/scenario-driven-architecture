"""The kernel's declared observation channel seam.

The observation channel carries declared telemetry only. The allowlist is
declared authority (``read-observation-telemetry-authority``); this module
applies the declared selection to each observation and admits the declared
testimony altitudes. No field name of the execution testimony lives here, only
the declared members. Inputs, provider bodies and secrets are never among the
declared fields. The declared authority also names the bounded shape fields
(input/outcome and provider exchange request/response), their payload byte
bound and the per-event and per-invocation observation budgets this seam
enforces.

The same seam stamps the declared execution-fact envelope on every fact the
runtime emits: ``kind`` from the one shared record-type mapping beside the
record's own declared type (``observationType`` or ``testimonyType``),
``occurredAt`` - the fact's own observed-at instant under the envelope name
where it already stamps one, otherwise the emission instant - and the root
execution identity the invocation carries. The admitting host's stamps
(``runId``, ``recordedAt``, ``eventId``) never originate here, and a member the
producer does not genuinely hold stays absent, never synthesized.
"""

from __future__ import annotations

import copy
import hashlib
import json
import math
import re
from collections.abc import Callable, Mapping
from datetime import datetime, timezone
from functools import cache
from typing import Any

from scenario_kernel.platform.execution_graph_captured import EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE


def observation_timestamp(clock: Callable[[], str] | None = None) -> str:
    """The emission time: the host's clock reading where the host supplied a
    clock (a callable answering an RFC 3339 instant), otherwise the process's
    own wall clock in the kernel's canonical UTC millisecond form (KV-006 debt)."""

    if clock is not None:
        return clock()
    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


# The one shared execution-fact kind mapping (record type -> kind vocabulary).
# The document is authored once under conformance/corpus/runtime-facts/; the
# runtime consumes it and keeps no second copy, so no language's facts diverge.
EXECUTION_FACT_KINDS_CONFORMANCE_TYPE = "kernel-execution-fact-kinds-conformance.v1"
EXECUTION_FACT_KINDS_REFERENCE = "conformance/corpus/runtime-facts/execution-fact-kinds.v1.json"


FAILURE_MESSAGE_CHARACTER_BOUND = 512
_FAILURE_CODE = re.compile(r"\b[A-Z][A-Z0-9_]{2,}\b")


def failure_testimony_record(
    phase: str, failure_message: object, clock: Callable[[], str] | None = None
) -> dict[str, Any]:
    """The failure testimony a failed delivery phase publishes on the
    observation channel (execution-failure-testimony.v1, the shared mapping's
    failure kind): the phase, the failure code (the first upper-case code
    token of the message, or SIDEFX_FAILURE where it names none), the message
    bounded to 512 characters and the failed disposition, at the instant it was
    observed. Every kernel's boot publishes it when a measured phase fails, so
    a lane-only consumer can explain the failure."""

    message = failure_message if isinstance(failure_message, str) else ""
    match = _FAILURE_CODE.search(message)
    return {
        "observationType": "execution-failure-testimony.v1",
        "phase": phase,
        "failureCode": match.group(0) if match else "SIDEFX_FAILURE",
        "failureMessage": message if len(message) <= FAILURE_MESSAGE_CHARACTER_BOUND
        else message[: FAILURE_MESSAGE_CHARACTER_BOUND - 1] + "\u2026",
        "disposition": "failed",
        "observedAt": observation_timestamp(clock),
    }


def nested_capability_admission(
    capability_id: object,
    namespace_id: object,
    scenario_id: object,
    invoking_cell: object,
    clock: Callable[[], str] | None = None,
) -> dict[str, Any] | None:
    """The nested child's admission (nested-capability-invocation.v1, the
    shared mapping's admission kind), stamped: the child invocation identity
    minted from the invoking parent cell's execution identity
    (nested:<cellExecutionId>) with the parent linkage beside it - the parent's
    root, the invoking cell and its execution - and the child's declared
    namespace and scenario where it names them, at the instant it was observed.
    No invoking cell execution, no admission: a direct event-port entry has no
    parent cell to link back to. The request-named provider of every kernel
    emits this record."""

    if not isinstance(invoking_cell, Mapping):
        return None
    cell_execution_id = invoking_cell.get("cellExecutionId")
    if not isinstance(cell_execution_id, str) or not cell_execution_id:
        return None
    admission: dict[str, Any] = {
        "observationType": "nested-capability-invocation.v1",
        "capabilityId": capability_id,
        "rootExecutionId": "nested:" + str(cell_execution_id),
        "parentRootExecutionId": invoking_cell.get("rootExecutionId"),
        "invokingCellId": invoking_cell.get("cellId"),
        "invokingCellExecutionId": cell_execution_id,
        "observedAt": observation_timestamp(clock),
    }
    if namespace_id is not None:
        admission["namespaceId"] = namespace_id
    if scenario_id is not None:
        admission["scenarioId"] = scenario_id
    return stamp_execution_fact(admission, clock)


@cache
def execution_fact_kinds() -> Mapping[str, str]:
    """The declared record-type to execution-fact kind mapping.

    A mapping that cannot be read, or is not the declared conformance document,
    resolves to no kinds: the fact keeps its gap and no kind is guessed.
    """

    from .runtime_configuration import SDA_KERNEL_ROOT

    try:
        document = json.loads((SDA_KERNEL_ROOT / EXECUTION_FACT_KINDS_REFERENCE).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    if (
        not isinstance(document, Mapping)
        or document.get("conformanceType") != EXECUTION_FACT_KINDS_CONFORMANCE_TYPE
    ):
        return {}
    mapping: dict[str, str] = {}
    record_types = document.get("recordTypes")
    if isinstance(record_types, list):
        for record in record_types:
            if (
                isinstance(record, Mapping)
                and isinstance(record.get("recordType"), str)
                and isinstance(record.get("kind"), str)
            ):
                mapping[record["recordType"]] = record["kind"]
    return mapping


def execution_fact_kind(observation_type: object) -> str | None:
    """The shared mapping's kind for one emitted record type.

    ``None`` means the record type is not mapped: the emitting lane records a
    mapping finding and no kind is guessed.
    """

    if not isinstance(observation_type, str):
        return None
    return execution_fact_kinds().get(observation_type)


def _execution_fact_record_type(fact: Mapping[str, Any]) -> str | None:
    # A record's own declared type identity: the observation records carry
    # observationType; the scheduler's testimony records carry testimonyType.
    observed = fact.get("observationType")
    if isinstance(observed, str):
        return observed
    testified = fact.get("testimonyType")
    return testified if isinstance(testified, str) else None


def stamp_execution_fact(fact: Mapping[str, Any], clock: Callable[[], str] | None = None) -> dict[str, Any]:
    """Stamp the declared execution-fact envelope members the producer holds.

    ``kind`` is the shared mapping's kind for the record's own declared type
    (``observationType`` or the testimony's ``testimonyType``) and rides beside
    it; an unmapped record type keeps no kind - a mapping finding, never a
    guess. ``occurredAt`` is the occurrence instant: the fact's own observed-at
    instant under the envelope name where the fact already stamps one,
    otherwise the emission instant. The envelope's host-side members
    (``runId``, ``recordedAt``, ``eventId``) are never produced here;
    ``admissionRef`` and ``authorityRevision`` stay absent until the runtime
    genuinely holds them.
    """

    stamped = dict(fact)
    kind = execution_fact_kind(_execution_fact_record_type(stamped))
    if kind is not None:
        stamped["kind"] = kind
    if stamped.get("occurredAt") is None:
        observed_at = stamped.get("observedAt")
        stamped["occurredAt"] = (
            observed_at if isinstance(observed_at, str) and observed_at else observation_timestamp(clock)
        )
    return stamped


def _scalar_member(value: object) -> bool:
    if isinstance(value, bool):
        return False
    return isinstance(value, str) or isinstance(value, int) or isinstance(value, float) or value is None


def _nested_scalar_member(value: object) -> bool:
    return _scalar_member(value) or isinstance(value, bool)


def _declared_int(value: object, default: int) -> int:
    return value if isinstance(value, int) and not isinstance(value, bool) else default


def _json_number(value: object) -> bool:
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    return isinstance(value, float) and math.isfinite(value)


def _pick_declared(value: object, fields: list[str]) -> dict[str, Any] | None:
    if not isinstance(value, Mapping):
        return None
    picked = {
        key: value[key]
        for key in fields
        if key in value and _nested_scalar_member(value[key])
    }
    return picked or None


def _compact_json(value: object) -> str:
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), sort_keys=False)


def _canonical(value: object) -> object:
    if isinstance(value, Mapping):
        return {str(key): _canonical(value[key]) for key in sorted(value.keys(), key=str)}
    if isinstance(value, list):
        return [_canonical(item) for item in value]
    return value


def _digest(value: object) -> str:
    canonical = _compact_json(_canonical(value))
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _clip_to_byte_bound(text: str, byte_bound: int) -> str:
    if len(text.encode("utf-8")) <= byte_bound:
        return text
    limit = max(0, byte_bound - 3)
    pieces: list[str] = []
    consumed = 0
    for character in text:
        encoded_length = len(character.encode("utf-8"))
        if consumed + encoded_length > limit:
            break
        pieces.append(character)
        consumed += encoded_length
    return "".join(pieces) + "\u2026"


def _remove_denied(node: object, denied_members: set[str]) -> None:
    if not denied_members:
        return
    if isinstance(node, dict):
        for key in list(node.keys()):
            if key in denied_members:
                del node[key]
            else:
                _remove_denied(node[key], denied_members)
    elif isinstance(node, list):
        for item in node:
            _remove_denied(item, denied_members)


def _pick_shape(
    value: object,
    members: list[str],
    denied_members: set[str],
    payload_byte_bound: int,
) -> dict[str, Any] | None:
    if not isinstance(value, Mapping):
        return None
    picked: dict[str, Any] = {
        key: copy.deepcopy(value[key]) for key in members if key in value
    }
    if not picked:
        return None
    _remove_denied(picked, denied_members)
    payload = picked.get("payload")
    if payload is not None and "payloadRef" in members:
        encoded = _compact_json(payload)
        byte_length = len(encoded.encode("utf-8"))
        if byte_length > payload_byte_bound:
            digest = _digest(payload)
            del picked["payload"]
            picked["payloadRef"] = {"digest": digest, "byteLength": byte_length}
    return picked


def _size(value: Mapping[str, Any]) -> int:
    return len(_compact_json(value).encode("utf-8"))


def create_observation_filter(authority: object) -> Callable[[Mapping[str, Any]], dict[str, Any]]:
    """The declared telemetry picker.

    The picker is the emission seam: only the declared observation fields, the
    declared display entry members, the declared provider-evidence members and
    the declared shape members leave the channel. A shape is a closed object:
    denied members are stripped at any depth and an over-bound payload is
    replaced by its canonical digest and byte length. The declared value
    projections derive the declared ID members from the declared dictionaries
    after the scalar pick: an unknown, absent or non-string value emits no ID
    and removes the declared ID member. The declared signal projections derive
    the declared signal ID members after the value projections: a present
    JSON-number field emits the declared signal ID and owns the ID member, and
    an absent or non-number field emits no ID. The declared event and invocation
    budgets drop shapes first, then provider evidence, and suppress shapes
    permanently once the invocation budget is crossed.
    """

    observation_fields = authority.get("observationFields") if isinstance(authority, Mapping) else None
    entry_fields = authority.get("entryFields") if isinstance(authority, Mapping) else None
    object_fields = authority.get("objectFields") if isinstance(authority, Mapping) else None
    display_members = object_fields.get("display") if isinstance(object_fields, Mapping) else None
    provider_fields = object_fields.get("providerEvidence") if isinstance(object_fields, Mapping) else None
    if (
        not isinstance(observation_fields, list)
        or not isinstance(entry_fields, list)
        or not isinstance(display_members, list)
        or not display_members
        or not isinstance(provider_fields, list)
    ):
        raise RuntimeError("OBSERVATION_TELEMETRY_AUTHORITY_NOT_RESOLVED")
    value_dictionaries_value = (
        object_fields.get("valueDictionaries") if isinstance(object_fields, Mapping) else None
    )
    value_dictionaries: Mapping[Any, Any] = (
        value_dictionaries_value if isinstance(value_dictionaries_value, Mapping) else {}
    )
    value_projections_value = (
        object_fields.get("valueProjections") if isinstance(object_fields, Mapping) else None
    )
    projections: list[tuple[str, str, Mapping[Any, Any]]] = []
    if isinstance(value_projections_value, list):
        for projection in value_projections_value:
            if not isinstance(projection, Mapping):
                continue
            field = projection.get("field")
            id_field = projection.get("idField")
            if not isinstance(field, str) or not isinstance(id_field, str):
                continue
            if field not in value_dictionaries:
                raise RuntimeError(
                    "OBSERVATION_TELEMETRY_VALUE_PROJECTION_DICTIONARY_NOT_RESOLVED"
                )
            dictionary = value_dictionaries[field]
            projections.append(
                (field, id_field, dictionary if isinstance(dictionary, Mapping) else {})
            )
    signal_dictionaries_value = (
        object_fields.get("signalDictionaries") if isinstance(object_fields, Mapping) else None
    )
    signal_dictionaries: Mapping[Any, Any] = (
        signal_dictionaries_value if isinstance(signal_dictionaries_value, Mapping) else {}
    )
    signal_projections_value = (
        object_fields.get("signalProjections") if isinstance(object_fields, Mapping) else None
    )
    signal_projections: list[tuple[str, str, Mapping[Any, Any]]] = []
    if isinstance(signal_projections_value, list):
        for projection in signal_projections_value:
            if not isinstance(projection, Mapping):
                continue
            field = projection.get("field")
            id_field = projection.get("idField")
            signal = projection.get("signal")
            if (
                not isinstance(field, str)
                or not isinstance(id_field, str)
                or not isinstance(signal, str)
            ):
                continue
            if signal not in signal_dictionaries:
                raise RuntimeError(
                    "OBSERVATION_TELEMETRY_SIGNAL_PROJECTION_DICTIONARY_NOT_RESOLVED"
                )
            dictionary = signal_dictionaries[signal]
            signal_projections.append(
                (field, id_field, dictionary if isinstance(dictionary, Mapping) else {})
            )
    observation_names = [str(name) for name in observation_fields]
    entry_names = [str(name) for name in entry_fields]
    display_name = str(display_members[0])
    provider_names = [str(name) for name in provider_fields]
    shapes_value = object_fields.get("shapes") if isinstance(object_fields, Mapping) else None
    shape_fields: list[tuple[str, list[str]]] = []
    if isinstance(shapes_value, Mapping):
        shape_fields = [
            (str(name), [str(member) for member in members] if isinstance(members, list) else [])
            for name, members in shapes_value.items()
        ]
    denied_value = object_fields.get("deniedMembers") if isinstance(object_fields, Mapping) else None
    denied_members: set[str] = (
        {str(name) for name in denied_value} if isinstance(denied_value, list) else set()
    )
    payload_byte_bound = _declared_int(
        object_fields.get("payloadByteBound") if isinstance(object_fields, Mapping) else None, 4096
    )
    event_byte_budget = _declared_int(
        object_fields.get("eventByteBudget") if isinstance(object_fields, Mapping) else None, 65536
    )
    invocation_byte_budget = _declared_int(
        object_fields.get("invocationByteBudget") if isinstance(object_fields, Mapping) else None, 524288
    )
    invocation_bytes = 0
    shapes_suppressed = False

    def apply(observation: Mapping[str, Any]) -> dict[str, Any]:
        # The public circuit record is its own declared record: a closed set of
        # ids, altitudes, kinds, authorities, addresses and ports built by the
        # kernel at plan capture. Its cells and edges must survive the scalar
        # telemetry allowlist, and it carries no evidence member, so it passes
        # unmodified.
        nonlocal invocation_bytes, shapes_suppressed
        if observation.get("observationType") == EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE:
            return copy.deepcopy(dict(observation))
        safe: dict[str, Any] = {}
        for key in observation_names:
            if key not in observation:
                continue
            member = observation[key]
            if not _scalar_member(member):
                continue
            # A failure message is declared scalar testimony, but it is a
            # free-form string: the declared payload bound clips it so an
            # embedding exception cannot carry unbounded material.
            if key == "failureMessage" and isinstance(member, str):
                safe[key] = _clip_to_byte_bound(member, payload_byte_bound)
            else:
                safe[key] = member
        for field, id_field, dictionary in projections:
            if (
                field in observation
                and isinstance(observation[field], str)
                and observation[field] in dictionary
            ):
                safe[id_field] = dictionary[observation[field]]
            else:
                safe.pop(id_field, None)
        for field, id_field, dictionary in signal_projections:
            signal_id = dictionary.get("id")
            if field in observation and _json_number(observation[field]) and signal_id is not None:
                safe[id_field] = signal_id
            else:
                safe.pop(id_field, None)
        display = observation.get("display")
        entry = _pick_declared(display.get(display_name) if isinstance(display, Mapping) else None, entry_names)
        if entry is not None:
            safe["display"] = {display_name: entry}
        provider_evidence = _pick_declared(observation.get("providerEvidence"), provider_names)
        if provider_evidence is not None:
            safe["providerEvidence"] = provider_evidence
        if shape_fields and not shapes_suppressed:
            for name, members in shape_fields:
                shape = _pick_shape(observation.get(name), members, denied_members, payload_byte_bound)
                if shape is not None:
                    safe[name] = shape
        # Per-event budget: shapes are the first material dropped, then the
        # provider evidence object; the declared scalar fields always fit.
        size = _size(safe)
        if size > event_byte_budget and shape_fields:
            for name, _ in shape_fields:
                safe.pop(name, None)
            size = _size(safe)
        if size > event_byte_budget:
            safe.pop("providerEvidence", None)
            size = _size(safe)
        invocation_bytes += size
        if invocation_bytes > invocation_byte_budget:
            shapes_suppressed = True
        return safe

    return apply


def create_testimony_sink(
    selected_altitudes: set[str],
    plan_altitude_by_cell_id: dict[str, str | None],
    covers_all_altitudes: Callable[[], bool],
    observe: Callable[[dict[str, Any]], None],
    clock: Callable[[], str] | None = None,
) -> Callable[[Mapping[str, Any]], None]:
    """The declared testimony filter.

    Cell testimony is admitted by its declared altitude; edge testimony is
    admitted when every planned altitude is selected or its declared
    destination cell carries a selected altitude. The emission time is added
    here; every published field is a declared field.
    """

    def sink(testimony: Mapping[str, Any]) -> None:
        try:
            testimony_type = testimony.get("testimonyType")
            # Failure testimony is admitted at every selected altitude: a lane-only
            # consumer must be able to explain a failure even when no cell of the
            # selected altitude ran.
            if testimony.get("observationType") == "execution-failure-testimony.v1":
                pass
            elif testimony_type == "cell-execution-testimony.v1":
                if testimony.get("cellAltitude") not in selected_altitudes:
                    return
            elif testimony_type == "edge-execution-testimony.v1":
                if (
                    not covers_all_altitudes()
                    and plan_altitude_by_cell_id.get(str(testimony.get("destinationCellId"))) not in selected_altitudes
                ):
                    return
            else:
                return
            observe(stamp_execution_fact({**testimony, "observedAt": observation_timestamp(clock)}, clock))
        except Exception:  # noqa: BLE001 - testimony is not execution authority
            return

    return sink
