"""The graph-local symbol table of one pinned canonical graph.

``graph-symbol-table.v1`` (kernel/schemas/graph-symbol-table.v1.schema.json)
gives each graph-minted identity a 0-based index inside a typed table (cells,
edges, ports, groups). The table is derived from the public projection
(``execution-graph-captured.v1``) under the pinned canonicalGraphDigest, and an
index is meaningful only together with that digest.

This module resolves the schema's ``#/$defs/derivation`` rule natively. It reads
only identity members, runs the declared checks in order and refuses on the
first failure with ``ValueError`` carrying the declared message. Each table is
re-sorted explicitly in UTF-16 code-unit order: the projection's arrival
(collation) order is never the index order. ``tableDigest`` is the kernel's
existing canonical-graph ``sha256``; no new canonicalizer is introduced.
"""

from __future__ import annotations

import re
from collections.abc import Iterable, Mapping
from typing import Any

from ..adapters.semantic_execution_graph_compiler import sha256

_OBSERVATION_TYPE = "execution-graph-captured.v1"
_DIGEST = re.compile(r"sha256:[a-f0-9]{64}")
_IDENTITY = re.compile(r"[a-z0-9][A-Za-z0-9._:\-]*")
_DIRECTIONS = ("input", "outcome")
_ENDPOINTS = ("from", "to")

_PROJECTION_INVALID = "GRAPH_SYMBOL_TABLE_PROJECTION_INVALID"
_DIGEST_MISSING = "GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISSING"
_DIGEST_MISMATCH = "GRAPH_SYMBOL_TABLE_CANONICAL_GRAPH_DIGEST_MISMATCH"
_OUTSIDE_ALPHABET = "GRAPH_SYMBOL_TABLE_IDENTITY_OUTSIDE_ALPHABET"
_DUPLICATE = "GRAPH_SYMBOL_TABLE_IDENTITY_DUPLICATE"
_ENDPOINT_UNDECLARED = "GRAPH_SYMBOL_TABLE_ENDPOINT_UNDECLARED"


def _invalid(member: str) -> ValueError:
    return ValueError(f"{_PROJECTION_INVALID}:{member}")


def _mapping(value: object, member: str) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise _invalid(member)
    return value


def _string(value: object, member: str) -> str:
    if not isinstance(value, str):
        raise _invalid(member)
    return value


def _check_shape(
    projection: object,
) -> tuple[Mapping[str, Any], list[Mapping[str, Any]], list[Mapping[str, Any]]]:
    # Step 1: the projection is a derivable execution-graph-captured.v1 record.
    # The first failing member, in the declared check order, is named.
    record = _mapping(projection, "projection")
    if record.get("observationType") != _OBSERVATION_TYPE:
        raise _invalid("observationType")
    cells = record.get("cells")
    if not isinstance(cells, list):
        raise _invalid("cells")
    edges = record.get("edges")
    if not isinstance(edges, list):
        raise _invalid("edges")
    for index, raw in enumerate(cells):
        owner = f"cells/{index}"
        cell = _mapping(raw, owner)
        _string(cell.get("cellId"), f"{owner}/cellId")
        ports = _mapping(cell.get("ports"), f"{owner}/ports")
        for direction in _DIRECTIONS:
            port = _mapping(ports.get(direction), f"{owner}/ports/{direction}")
            _string(port.get("portId"), f"{owner}/ports/{direction}/portId")
    for index, raw in enumerate(edges):
        owner = f"edges/{index}"
        edge = _mapping(raw, owner)
        _string(edge.get("edgeId"), f"{owner}/edgeId")
        for side in _ENDPOINTS:
            endpoint = _mapping(edge.get(side), f"{owner}/{side}")
            _string(endpoint.get("cellId"), f"{owner}/{side}/cellId")
            _string(endpoint.get("portId"), f"{owner}/{side}/portId")
        group_id = edge.get("groupId")
        if group_id is not None:
            _string(group_id, f"{owner}/groupId")
    return record, cells, edges


def _check_pin(projection: Mapping[str, Any], canonical_graph_digest: object) -> str:
    # Step 2: the pin and the projection's own digest are digests, and equal.
    # The derivation never recomputes a canonical graph digest.
    if not isinstance(canonical_graph_digest, str) or _DIGEST.fullmatch(canonical_graph_digest) is None:
        raise ValueError(f"{_DIGEST_MISSING}:pinned")
    carried = projection.get("canonicalGraphDigest")
    if not isinstance(carried, str) or _DIGEST.fullmatch(carried) is None:
        raise ValueError(f"{_DIGEST_MISSING}:projection")
    if carried != canonical_graph_digest:
        raise ValueError(_DIGEST_MISMATCH)
    return canonical_graph_digest


def _identities(table: str, arrival: Iterable[str], *, dedupe: bool) -> list[str]:
    # Step 3: every identity is inside the projectionId alphabet. A second
    # occurrence refuses (cells, edges, ports) or is skipped (group links).
    seen: set[str] = set()
    identities: list[str] = []
    for identity in arrival:
        if _IDENTITY.fullmatch(identity) is None:
            raise ValueError(f"{_OUTSIDE_ALPHABET}:{table}:{identity}")
        if identity in seen:
            if dedupe:
                continue
            raise ValueError(f"{_DUPLICATE}:{table}:{identity}")
        seen.add(identity)
        identities.append(identity)
    return identities


def _identity_order(identities: list[str]) -> list[str]:
    # UTF-16 code-unit order of the identity string: never bare sorted()
    # (code-point order) and never collation, and never arrival order.
    return sorted(identities, key=lambda value: value.encode("utf-16-be"))


def graph_symbol_table(projection: object, canonical_graph_digest: object) -> dict[str, Any]:
    """Derive ``{"table": ..., "tableDigest": ...}`` or refuse with ``ValueError``."""

    record, cells, edges = _check_shape(projection)
    pin = _check_pin(record, canonical_graph_digest)

    cell_ids = _identities("cells", (str(cell["cellId"]) for cell in cells), dedupe=False)
    edge_ids = _identities("edges", (str(edge["edgeId"]) for edge in edges), dedupe=False)
    port_ids = _identities(
        "ports",
        (str(cell["ports"][direction]["portId"]) for cell in cells for direction in _DIRECTIONS),
        dedupe=False,
    )
    group_ids = _identities(
        "groups",
        (str(edge["groupId"]) for edge in edges if edge.get("groupId") is not None),
        dedupe=True,
    )

    # Step 4: an endpoint is a reference to a declared port of a declared cell.
    # No index is ever invented for an undeclared value (law 3).
    declared_ports = {
        str(cell["cellId"]): {str(cell["ports"][direction]["portId"]) for direction in _DIRECTIONS}
        for cell in cells
    }
    for edge in edges:
        for side in _ENDPOINTS:
            endpoint = edge[side]
            ports = declared_ports.get(str(endpoint["cellId"]))
            if ports is None or str(endpoint["portId"]) not in ports:
                raise ValueError(f"{_ENDPOINT_UNDECLARED}:{edge['edgeId']}:{side}")

    # Step 5: sort each typed table explicitly, pin it, digest it.
    table: dict[str, Any] = {
        "canonicalGraphDigest": pin,
        "cells": _identity_order(cell_ids),
        "edges": _identity_order(edge_ids),
        "ports": _identity_order(port_ids),
        "groups": _identity_order(group_ids),
    }
    return {"table": table, "tableDigest": sha256(table)}
