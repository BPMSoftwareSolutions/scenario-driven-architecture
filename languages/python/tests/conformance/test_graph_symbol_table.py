"""Graph symbol table: one pinned canonical graph, one table, one tableDigest.

The shared vector `conformance/execution-graph/graph-symbol-table.v1.json`
drives this test entirely, against the rule declared in
`kernel/schemas/graph-symbol-table.v1.schema.json#/$defs/derivation`. Each
positive vector obtains its projection by `source.kind`:

- compiled: the Python boot's declared compile-only stop
  (`execute_database_command`, through the U3 host-invariance harness), once
  per host environment and invocation input, taking `outcome.result`;
- corpus: the equity corpus's canonical graph, checked against its pin and
  its recomputed canonical digest, then projected by the captured builder;
- inline: `inlineProjections`.

Every refusal vector is raised as `ValueError` with the declared message.
"""

from __future__ import annotations

import copy
import functools
import gzip
import json
from collections.abc import Mapping
from typing import Any, cast

import pytest

from scenario_kernel.adapters.semantic_execution_graph_compiler import canonical_graph_digest
from scenario_kernel.platform.execution_graph_captured import execution_graph_captured_record
from scenario_kernel.platform.graph_symbol_table import graph_symbol_table

from .repository_paths import REPOSITORY_ROOT
from .test_canonical_graph_host_invariance import _run_declared_compile

_VECTOR_PATH = REPOSITORY_ROOT / "conformance" / "execution-graph" / "graph-symbol-table.v1.json"
_VECTOR: dict[str, Any] = json.loads(_VECTOR_PATH.read_text(encoding="utf-8"))
_TARGET = "python"
_TABLES = ("cells", "edges", "ports", "groups")
_DIRECTIONS = ("input", "outcome")

# The hosts are read from the U3 host-invariance vector (hostEnvironmentsRef),
# never copied into this vector.
_HOST_VECTOR: dict[str, Any] = json.loads(
    (REPOSITORY_ROOT / str(_VECTOR["fixtureRefs"]["hostInvariance"])).read_text(encoding="utf-8")
)
_HOSTS: dict[str, Mapping[str, Any]] = {str(host["hostId"]): host for host in _HOST_VECTOR["hostEnvironments"]}


def _targeted(entries: list[Mapping[str, Any]]) -> list[Any]:
    return [
        pytest.param(entry, id=str(entry["vectorId"]))
        for entry in entries
        if _TARGET in cast(list[str], entry["targets"])
    ]


def _fixture(fixture: str) -> dict[str, Any]:
    document = json.loads((REPOSITORY_ROOT / str(_VECTOR["fixtureRefs"][fixture])).read_text(encoding="utf-8"))
    return cast(dict[str, Any], document)


def _at(document: object, path: str) -> object:
    value = document
    for member in path.split("."):
        value = cast(Mapping[str, Any], value)[member]
    return value


@functools.lru_cache(maxsize=None)
def _corpus(fixture: str) -> dict[str, Any]:
    compressed = (REPOSITORY_ROOT / str(_VECTOR["fixtureRefs"][fixture])).read_bytes()
    return cast(dict[str, Any], json.loads(gzip.decompress(compressed).decode("utf-8")))


def _corpus_projection(source: Mapping[str, Any], pin: str) -> dict[str, Any]:
    document = _corpus(str(source["fixture"]))
    carried = _at(document, str(source["canonicalGraphDigestPath"]))
    graph = cast(Mapping[str, Any], _at(document, str(source["graphPath"])))
    assert carried == pin
    assert canonical_graph_digest(graph) == pin
    return execution_graph_captured_record(graph, carried)


def _compiled_projections(source: Mapping[str, Any], monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    fixture = _fixture(str(source["fixture"]))
    inputs = cast(list[Mapping[str, Any] | None], source.get("invocationInputs") or [None])
    projections: list[dict[str, Any]] = []
    for host_id in cast(list[str], source["hosts"]):
        environment = cast(Mapping[str, str], _HOSTS[host_id]["environment"])
        for invocation_input in inputs:
            result, _ = _run_declared_compile(fixture, environment, monkeypatch, invocation_input)
            outcome = cast(Mapping[str, Any], result["outcome"])
            projections.append(copy.deepcopy(cast(dict[str, Any], outcome["result"])))
    return projections


def _projections(vector: Mapping[str, Any], monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    source = cast(Mapping[str, Any], vector["source"])
    pin = str(cast(Mapping[str, Any], vector["expected"])["canonicalGraphDigest"])
    kind = source["kind"]
    if kind == "compiled":
        return _compiled_projections(source, monkeypatch)
    if kind == "corpus":
        return [_corpus_projection(source, pin)]
    if kind == "inline":
        return [copy.deepcopy(cast(dict[str, Any], _VECTOR["inlineProjections"][str(source["projectionRef"])]))]
    raise AssertionError(f"UNKNOWN_SOURCE_KIND:{kind}")


def _arrival(projection: Mapping[str, Any]) -> dict[str, list[str]]:
    # Arrival order per table, as schema #/$defs/derivation step 3 declares it:
    # cells and edges as listed, ports cell by cell (input before outcome), and
    # groups edge by edge with repeated links skipped.
    cells = cast(list[Mapping[str, Any]], projection["cells"])
    edges = cast(list[Mapping[str, Any]], projection["edges"])
    groups: list[str] = []
    for edge in edges:
        group_id = edge.get("groupId")
        if group_id is not None and group_id not in groups:
            groups.append(str(group_id))
    return {
        "cells": [str(cell["cellId"]) for cell in cells],
        "edges": [str(edge["edgeId"]) for edge in edges],
        "ports": [str(cell["ports"][direction]["portId"]) for cell in cells for direction in _DIRECTIONS],
        "groups": groups,
    }


def _assert_derived(projection: Mapping[str, Any], derived: Mapping[str, Any], expected: Mapping[str, Any]) -> None:
    table = cast(Mapping[str, list[str]], derived["table"])
    assert set(derived) == {"table", "tableDigest"}
    assert derived["tableDigest"] == expected["tableDigest"]
    assert table["canonicalGraphDigest"] == expected["canonicalGraphDigest"]
    assert {name: len(table[name]) for name in _TABLES} == expected["counts"]
    if "table" in expected:
        assert table == expected["table"]

    for assertion in cast(list[Mapping[str, Any]], expected.get("index", [])):
        assert table[str(assertion["table"])][int(assertion["index"])] == assertion["identity"]

    cells = {str(cell["cellId"]): cell for cell in cast(list[Mapping[str, Any]], projection["cells"])}
    for port in cast(list[Mapping[str, Any]], expected.get("ports", [])):
        assert table["cells"][int(port["cellIndex"])] == port["cellId"]
        assert table["ports"][int(port["portIndex"])] == port["portId"]
        assert cells[str(port["cellId"])]["ports"][str(port["direction"])]["portId"] == port["portId"]

    edges = {str(edge["edgeId"]): edge for edge in cast(list[Mapping[str, Any]], projection["edges"])}
    for link in cast(list[Mapping[str, Any]], expected.get("groupLinks", [])):
        assert table["edges"][int(link["edgeIndex"])] == link["edgeId"]
        assert table["groups"][int(link["groupIndex"])] == link["groupId"]
        assert edges[str(link["edgeId"])].get("groupId") == link["groupId"]

    arrival = _arrival(projection)
    if "positionsDiffering" in expected:
        differing = {
            name: sum(1 for position, identity in enumerate(arrival[name]) if table[name][position] != identity)
            for name in _TABLES
        }
        assert differing == expected["positionsDiffering"]
    for difference in cast(list[Mapping[str, Any]], expected.get("arrivalDifferences", [])):
        name = str(difference["table"])
        assert arrival[name][int(difference["arrivalIndex"])] == difference["identity"]
        assert table[name][int(difference["tableIndex"])] == difference["identity"]


@pytest.mark.parametrize("vector", _targeted(_VECTOR["vectors"]))
def test_projection_derives_one_table(vector: Mapping[str, Any], monkeypatch: pytest.MonkeyPatch) -> None:
    expected = cast(Mapping[str, Any], vector["expected"])
    pin = str(expected["canonicalGraphDigest"])
    projections = _projections(vector, monkeypatch)
    assert projections

    digests: list[str] = []
    for projection in projections:
        derived = graph_symbol_table(projection, pin)
        _assert_derived(projection, derived, expected)
        digests.append(str(derived["tableDigest"]))

    # One pinned graph: every host and every invocation input gives exactly
    # one distinct tableDigest.
    assert set(digests) == {expected["tableDigest"]}


@pytest.mark.parametrize("refusal", _targeted(_VECTOR["refusals"]))
def test_refusal_is_declared(refusal: Mapping[str, Any]) -> None:
    refusal_input = cast(Mapping[str, Any], refusal["input"])
    expected = cast(Mapping[str, Any], refusal["expected"])
    projection = copy.deepcopy(_VECTOR["inlineProjections"][str(refusal_input["projectionRef"])])

    with pytest.raises(ValueError) as caught:
        graph_symbol_table(projection, refusal_input.get("canonicalGraphDigest"))

    assert str(caught.value) == expected["message"]
    assert str(caught.value).startswith(str(expected["code"]))
