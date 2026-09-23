"""The kernel's declared observation channel seam.

The observation channel carries declared telemetry only. The allowlist is
declared authority (``read-observation-telemetry-authority``); this module
applies the declared selection to each observation and admits the declared
testimony altitudes. No field name of the execution testimony lives here, only
the declared members. Inputs, provider bodies and secrets are never among the
declared fields.
"""

from __future__ import annotations

import copy
from collections.abc import Callable, Mapping
from datetime import datetime, timezone
from typing import Any

from scenario_kernel.platform.execution_graph_captured import EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE


def observation_timestamp() -> str:
    """The emission time in the kernel's canonical UTC millisecond form."""

    return (
        datetime.now(timezone.utc)
        .isoformat(timespec="milliseconds")
        .replace("+00:00", "Z")
    )


def _scalar_member(value: object) -> bool:
    return isinstance(value, str) or isinstance(value, int) or isinstance(value, float) or value is None


def _nested_scalar_member(value: object) -> bool:
    return _scalar_member(value) or isinstance(value, bool)


def _pick_declared(value: object, fields: list[str]) -> dict[str, Any] | None:
    if not isinstance(value, Mapping):
        return None
    picked = {
        key: value[key]
        for key in fields
        if key in value and _nested_scalar_member(value[key])
    }
    return picked or None


def create_observation_filter(authority: object) -> Callable[[Mapping[str, Any]], dict[str, Any]]:
    """The declared telemetry picker.

    The picker is the emission seam: only the declared observation fields, the
    declared display entry members and the declared provider-evidence members
    leave the channel.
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
    observation_names = [str(name) for name in observation_fields]
    entry_names = [str(name) for name in entry_fields]
    display_name = str(display_members[0])
    provider_names = [str(name) for name in provider_fields]

    def apply(observation: Mapping[str, Any]) -> dict[str, Any]:
        # The public circuit record is its own declared record: a closed set of
        # ids, altitudes, kinds, authorities, addresses and ports built by the
        # kernel at plan capture. Its cells and edges must survive the scalar
        # telemetry allowlist, and it carries no evidence member, so it passes
        # unmodified.
        if observation.get("observationType") == EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE:
            return copy.deepcopy(dict(observation))
        safe: dict[str, Any] = {}
        for key in observation_names:
            if key in observation and _scalar_member(observation[key]):
                safe[key] = observation[key]
        display = observation.get("display")
        entry = _pick_declared(display.get(display_name) if isinstance(display, Mapping) else None, entry_names)
        if entry is not None:
            safe["display"] = {display_name: entry}
        provider_evidence = _pick_declared(observation.get("providerEvidence"), provider_names)
        if provider_evidence is not None:
            safe["providerEvidence"] = provider_evidence
        return safe

    return apply


def create_testimony_sink(
    selected_altitudes: set[str],
    plan_altitude_by_cell_id: dict[str, str | None],
    covers_all_altitudes: Callable[[], bool],
    observe: Callable[[dict[str, Any]], None],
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
            if testimony_type == "cell-execution-testimony.v1":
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
            observe({**testimony, "observedAt": observation_timestamp()})
        except Exception:  # noqa: BLE001 - testimony is not execution authority
            return

    return sink
