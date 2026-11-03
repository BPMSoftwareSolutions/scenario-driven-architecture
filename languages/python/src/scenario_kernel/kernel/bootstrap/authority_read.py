"""The loader's declaration read.

It assembles a capability's executable authority by resolving declared
data-access reads -- never by carrying a statement of its own. Read ids, source
kinds, statements, bind parameters and recordset mappings are declared data;
this module names the read ids and keeps the coherence checks. The query runner
is injected by the caller that owns the session; this module never resolves a
database checkout.
"""

from __future__ import annotations

import json
import time
from collections.abc import Callable, Mapping
from dataclasses import dataclass, replace
from typing import Any

from .data_access import DataAccess, ensure_object


@dataclass(frozen=True)
class AuthorityBundle:
    selection: Mapping[str, Any]
    authority: Mapping[str, Any]
    closure: Mapping[str, Any]
    resolutions: Mapping[str, Any] | None
    mechanics: Mapping[str, Any]
    graph_source: Mapping[str, Any]


def _recordsets(result: object) -> list[Any]:
    if not isinstance(result, Mapping):
        raise RuntimeError("DATABASE_AUTHORITY_NOT_COHERENT")
    recordsets = result.get("recordsets")
    return recordsets if isinstance(recordsets, list) else []


def _same_source(result: Mapping[str, Any], authority: Mapping[str, Any]) -> bool:
    return all(
        result.get(field) == authority.get(field)
        for field in ("snapshotId", "projectionDigest", "viewDefinitionDigest")
    )


def _coherent(result: Mapping[str, Any], authority: Mapping[str, Any]) -> bool:
    return not result.get("truncated") and _same_source(result, authority)


def read_authority(
    data_access: DataAccess,
    selection: Mapping[str, Any],
    *,
    retain_objects: bool = True,
    resolution: str = "closure",
    documents: bool = True,
    mechanics: Mapping[str, Any] | None = None,
    timings: dict[str, float] | None = None,
) -> AuthorityBundle:
    """Read one capability's executable authority.

    ``resolution='requirements'`` additionally reads the language-resolution map,
    which expands every capability/scenario pair; invocation does not ask for it.
    ``documents=False`` keeps only graph-required assembly.

    The read resolves through the envelope's declaration cache: a selection
    already resolved under the same generation and pin is served without a
    read. The selection and the read options form the key, so a different
    selection or option is a different read. Supplied mechanics stand in for
    the mechanics read only when they share this capability's authority
    identity; a capability from another source reads its own (D10). Every
    assembled authority's identity is recorded on the data access.
    """

    entry = {
        "read": "capability-authority",
        "selection": dict(selection),
        "retainObjects": retain_objects,
        "resolution": resolution,
        "documents": documents,
        "mechanicsSupplied": mechanics is not None,
    }
    bundle = data_access.declarations.resolve(
        entry,
        lambda: _read_declared_authority(
            data_access,
            selection,
            retain_objects=retain_objects,
            resolution=resolution,
            documents=documents,
            mechanics=mechanics,
            timings=timings,
        ),
    )
    if mechanics is not None and _same_source(mechanics, bundle.authority):
        bundle = replace(bundle, mechanics=mechanics)
    data_access.assembled_authorities.append({
        "capabilityId": bundle.selection.get("capabilityId"),
        "scenarioId": bundle.selection.get("scenarioId"),
        "snapshotId": bundle.authority.get("snapshotId"),
        "projectionDigest": bundle.authority.get("projectionDigest"),
        "viewDefinitionDigest": bundle.authority.get("viewDefinitionDigest"),
    })
    return bundle


def authorities_since(data_access: DataAccess, start: int) -> list[dict[str, Any]]:
    """The distinct capability authorities assembled through the data access
    from record ``start`` on, in read order: a delivery's own and those of every
    capability it composed (D10)."""

    seen: set[str] = set()
    authorities: list[dict[str, Any]] = []
    for identity in data_access.assembled_authorities[start:]:
        key = json.dumps(identity, sort_keys=True, separators=(",", ":"))
        if key not in seen:
            seen.add(key)
            authorities.append(dict(identity))
    return authorities


def _read_declared_authority(
    data_access: DataAccess,
    selection: Mapping[str, Any],
    *,
    retain_objects: bool,
    resolution: str,
    documents: bool,
    mechanics: Mapping[str, Any] | None,
    timings: dict[str, float] | None,
) -> AuthorityBundle:
    def measure(name: str, work: Callable[[], Mapping[str, Any]]) -> Mapping[str, Any]:
        started = time.perf_counter()
        try:
            return work()
        finally:
            if timings is not None:
                timings[name] = (time.perf_counter() - started) * 1000.0

    def read(name: str, read_id: str, input_value: object) -> Mapping[str, Any]:
        return measure(
            name,
            lambda: ensure_object(
                data_access.read(read_id, input_value, {"rowLimit": 100000, "retainObjects": retain_objects}),
                "DATABASE_AUTHORITY_NOT_COHERENT",
            ),
        )

    authority = read(
        "capability-authority",
        "capability-authority",
        {**selection, "includeDocuments": 1 if documents else 0},
    )
    roots = _recordsets(authority)
    root = roots[0][0] if roots and roots[0] else None
    if not isinstance(root, Mapping):
        raise RuntimeError("CAPABILITY_NOT_FOUND")
    if selection.get("scenarioId") is None and (authority.get("truncated") or len(roots[0]) != 1):
        raise RuntimeError("CAPABILITY_ROOT_SCENARIO_UNRESOLVED")
    scenario_id = selection.get("scenarioId") or root.get("scenario_id")
    if scenario_id is None:
        raise RuntimeError("CAPABILITY_ROOT_SCENARIO_UNRESOLVED")
    effective: dict[str, Any] = {**selection, "scenarioId": scenario_id}
    if root.get("namespace_id") is not None:
        effective["namespaceId"] = root["namespace_id"]
    closure = read("capability-closure", "capability-closure", effective)
    resolutions = read("scenario-resolver-map", "scenario-resolver-map", effective) if resolution == "requirements" else None
    selected_mechanics = mechanics if mechanics is not None and _same_source(mechanics, authority) else read(
        "mechanic-definitions", "mechanic-definitions", effective
    )
    # Coherence is one capability's own reads (D10): every read that assembles
    # it describes the same snapshot, projection and view definitions. Another
    # capability of the delivery may come from another source.
    for result in (authority, closure, resolutions, selected_mechanics):
        if result is not None and not _coherent(result, authority):
            raise RuntimeError("DATABASE_AUTHORITY_NOT_COHERENT")
    graph_source_text = root.get("graph_source")
    if not isinstance(graph_source_text, str):
        raise RuntimeError("DECLARED_GRAPH_SOURCE_MISSING:" + str(selection.get("capabilityId")))
    graph_source = ensure_object(json.loads(graph_source_text), "DECLARED_GRAPH_SOURCE_INVALID")
    return AuthorityBundle(
        selection=effective,
        authority=authority,
        closure=closure,
        resolutions=resolutions,
        mechanics=selected_mechanics,
        graph_source=graph_source,
    )
