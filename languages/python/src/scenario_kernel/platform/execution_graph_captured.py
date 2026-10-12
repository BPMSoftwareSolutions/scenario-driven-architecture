"""The declared public circuit record of a composed execution graph.

``execution-graph-captured.v1`` is built once at plan capture: after compile and
before execution. It carries identity scalars, cells (id, altitude, kind,
authority, parent, address, ports) and edges (id, kind, endpoints, declared
selection) only. Execution configuration, provider bindings, source pointers,
credential locators and the invocation input never enter it.

Every member the record reads is required by the canonical cell and edge
schemas. A canonical graph that does not carry one is malformed: the record
refuses it by name and never substitutes, omits or skips the member.
"""

from __future__ import annotations

import copy
from collections.abc import Mapping
from typing import Any

EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE = "execution-graph-captured.v1"


def _missing(owner: str, member: str) -> ValueError:
    return ValueError(f"EXECUTION_GRAPH_CAPTURED_MEMBER_MISSING:{owner}:{member}")


def _required(owner: str, member: str, value: object) -> object:
    if value is None:
        raise _missing(owner, member)
    return value


def _required_mapping(owner: str, member: str, value: object) -> Mapping[str, Any]:
    if not isinstance(value, Mapping):
        raise _missing(owner, member)
    return value


def _port(owner: str, member: str, value: object) -> dict[str, Any]:
    source = _required_mapping(owner, member, value)
    return {
        "portId": _required(owner, f"{member}.portId", source.get("portId")),
        "contractId": _required(owner, f"{member}.contractId", source.get("contractId")),
    }


def _authority_id(owner: str, value: object) -> str:
    # The cell's declared execution authority identity, copied verbatim. Every
    # compiled cell declares one; a cell without it is a compile defect that is
    # refused by name, never filled with a default.
    if not isinstance(value, str) or not value:
        raise ValueError(f"EXECUTION_GRAPH_CAPTURED_AUTHORITY_ID_MISSING: '{owner}'.")
    return value


def _declared_variants(owner: str, value: object) -> list[Any]:
    # The compiled outcome port's declared variants, copied verbatim and in
    # order. Only declared string identities travel: any other shape is a
    # compile defect that is refused by name.
    if not isinstance(value, list) or any(not isinstance(variant, str) or not variant for variant in value):
        raise ValueError(f"EXECUTION_GRAPH_CAPTURED_OUTCOME_VARIANTS_INVALID: '{owner}'.")
    return copy.deepcopy(value)


def _declared_classifications(owner: str, value: object) -> dict[str, Any]:
    # The compiled outcome port's declared classifications, copied verbatim.
    # Only declared string classifications travel: any other shape is a compile
    # defect that is refused by name.
    if not isinstance(value, Mapping) or any(not isinstance(classification, str) or not classification
                                             for classification in value.values()):
        raise ValueError(f"EXECUTION_GRAPH_CAPTURED_OUTCOME_CLASSIFICATIONS_INVALID: '{owner}'.")
    return copy.deepcopy(dict(value))


def _outcome_port(owner: str, value: object) -> dict[str, Any]:
    record = _port(owner, "outcome", value)
    source = _required_mapping(owner, "outcome", value)
    if source.get("variants") is not None:
        record["variants"] = _declared_variants(owner, source["variants"])
    if source.get("variantClassifications") is not None:
        record["variantClassifications"] = _declared_classifications(owner, source["variantClassifications"])
    return record


def _endpoint(owner: str, member: str, value: object) -> dict[str, Any]:
    source = _required_mapping(owner, member, value)
    return {
        "cellId": _required(owner, f"{member}.cellId", source.get("cellId")),
        "portId": _required(owner, f"{member}.portId", source.get("portId")),
    }


def _parent(owner: str, cell: Mapping[str, Any]) -> object:
    # A root cell declares a null parent; an absent parent is not a root.
    if "parentCellId" not in cell:
        raise _missing(owner, "parentCellId")
    return cell["parentCellId"]


def _cell_record(cell: object, index: int) -> dict[str, Any]:
    owner = (
        str(cell["cellId"])
        if isinstance(cell, Mapping) and cell.get("cellId") is not None
        else f"cells/{index}"
    )
    source = _required_mapping(owner, "cell", cell)
    cell_id = _required(owner, "cellId", source.get("cellId"))
    altitude = _required(owner, "altitude", source.get("altitude"))
    execution = _required_mapping(owner, "execution", source.get("execution"))
    return {
        "cellId": cell_id,
        "altitude": altitude,
        "kind": _required(owner, "execution.kind", execution.get("kind")),
        "authorityId": _authority_id(owner, execution.get("authorityId")),
        "parentCellId": _parent(owner, source),
        "semanticAddress": _required(owner, "semanticAddress", source.get("semanticAddress")),
        "ports": {
            "input": _port(owner, "input", source.get("input")),
            "outcome": _outcome_port(owner, source.get("outcome")),
        },
    }


def _edge_record(edge: object, index: int) -> dict[str, Any]:
    owner = (
        str(edge["edgeId"])
        if isinstance(edge, Mapping) and edge.get("edgeId") is not None
        else f"edges/{index}"
    )
    source = _required_mapping(owner, "edge", edge)
    record: dict[str, Any] = {
        "edgeId": _required(owner, "edgeId", source.get("edgeId")),
        "kind": _required(owner, "kind", source.get("kind")),
        "from": _endpoint(owner, "from", source.get("from")),
        "to": _endpoint(owner, "to", source.get("to")),
    }
    if source.get("selectsVariant") is not None:
        record["selectsVariant"] = source["selectsVariant"]
    if source.get("groupId") is not None:
        record["groupId"] = source["groupId"]
    return record


def execution_graph_captured_record(
    canonical_graph: object,
    canonical_graph_digest: object,
    root_execution_id: str | None = None,
) -> dict[str, Any]:
    """The public circuit record of one compiled canonical graph."""

    graph = _required_mapping("graph", "canonicalGraph", canonical_graph)
    if not isinstance(canonical_graph_digest, str) or not canonical_graph_digest:
        raise _missing("graph", "canonicalGraphDigest")
    cells = graph.get("cells")
    if not isinstance(cells, list):
        raise _missing("graph", "cells")
    edges = graph.get("edges")
    if not isinstance(edges, list):
        raise _missing("graph", "edges")
    record: dict[str, Any] = {
        "observationType": EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE,
        "graphId": _required("graph", "graphId", graph.get("graphId")),
        "canonicalGraphDigest": canonical_graph_digest,
    }
    # The root the graph executes under: the run's default or the nested child
    # invocation identity the caller minted. The ownership member lets the
    # host retain one graph per root and join child testimony back to its
    # invoking parent cell.
    if isinstance(root_execution_id, str) and root_execution_id:
        record["rootExecutionId"] = root_execution_id
    record["cells"] = [_cell_record(cell, index) for index, cell in enumerate(cells)]
    record["edges"] = [_edge_record(edge, index) for index, edge in enumerate(edges)]
    return record
