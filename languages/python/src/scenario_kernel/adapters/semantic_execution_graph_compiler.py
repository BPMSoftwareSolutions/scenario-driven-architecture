"""Target-native compiler for sda-semantic-execution-graph.v1.

A faithful port of the Node `semantic-execution-graph/compiler.js` plus the
transformation compiler, normalizer and admission validator it depends on. The
compiled graph bytes are compared across targets, so ordering, key handling and
digest normalization must reproduce Node exactly.
"""

from __future__ import annotations

import hashlib
import json
import re
from collections.abc import Mapping, Sequence
from typing import Any, cast

JsonValue = None | bool | int | float | str | list["JsonValue"] | dict[str, "JsonValue"]

_CONTROL_KEYS = {"op", "as", "path", "separator", "template"}
_COLLECTION_OPERATORS = {"map", "flat-map", "filter", "find", "some", "every"}

# Node's normalizeGraph sorts identities with `String.prototype.localeCompare`,
# so the canonical graph bytes depend on ICU collation rather than code point.
# This is the observed default-ICU order of printable ASCII. Reproducing it
# keeps canonicalGraphDigest identical across the Node, Python and C# compilers.
_COLLATION = r"""_-,;:!?.'"()[]{}@*/\&#%`^+<=>|~$0123456789aAbBcCdDeEfFgGhHiIjJkKlLmMnNoOpPqQrRsStTuUvVwWxXyYzZ"""
_PRIMARY: dict[str, int] = {}
for _character in _COLLATION:
    _PRIMARY.setdefault(_character.lower(), len(_PRIMARY))


def _collation_key(value: str) -> tuple[tuple[int, ...], tuple[int, ...]]:
    primary = tuple(_PRIMARY.get(character.lower(), 1000 + ord(character)) for character in value)
    tertiary = tuple(1 if character.isupper() else 0 for character in value)
    return (primary, tertiary)


def _canonicalize(value: object) -> object:
    if isinstance(value, list):
        return [_canonicalize(item) for item in value]
    if isinstance(value, dict):
        return {key: _canonicalize(value[key]) for key in sorted(value)}
    return value


def sha256(value: object) -> str:
    canonical = json.dumps(_canonicalize(value), ensure_ascii=False, separators=(",", ":"), sort_keys=True)
    return "sha256:" + hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def _object(value: object, label: str) -> dict[str, Any]:
    if not isinstance(value, dict):
        raise ValueError(f"GRAPH_COMPILER_INVALID_{label}")
    return cast(dict[str, Any], value)


def _array(value: object, label: str) -> list[Any]:
    if not isinstance(value, list):
        raise ValueError(f"GRAPH_COMPILER_INVALID_{label}")
    return cast(list[Any], value)


def _text(value: object, label: str) -> str:
    if not isinstance(value, str) or value == "":
        raise ValueError(f"GRAPH_COMPILER_INVALID_{label}")
    return value


def _optional_text(value: object) -> str | None:
    return value if isinstance(value, str) and value != "" else None


_DECLARED_CLASSIFICATIONS = ("success", "failure")

_KNOWN_EFFECT_PORT_IDS = (
    "sda-external-credential-reference-binding-port.v1",
    "sda-governed-http-exchange-port.v1",
    "sda-governed-filesystem-output-port.v1",
)

# The declared sources members are exactly the members the compiler reads. The
# authority digest is a function of these alone: hashing the whole ``sources``
# mapping would let a member attached beside the graph (the invocation
# ``input`` the command carrier threads through, command_carrier.py:519) or any
# future emitter's bookkeeping change authority identity.
_AUTHORITY_SOURCE_MEMBERS = (
    "scenarios", "transitions", "executionAuthorities", "interfaceAuthority",
    "semanticTransformations", "scenarioOutcomes", "edgeGroups", "recurrenceAuthorities",
    "graphType", "dispatchAuthorities", "executionBudget", "requiredExecutionFeatures",
    "readyArbitration", "sourceRefs", "eventPorts", "mechanicRegistry",
)


def _declared_authority_sources(sources: Mapping[str, Any]) -> dict[str, Any]:
    capability = cast(Mapping[str, Any], sources["capability"])
    declared: dict[str, Any] = {
        "capability": {
            "capabilityId": capability["capabilityId"],
            "rootScenarioId": capability["rootScenarioId"],
        },
    }
    for member in _AUTHORITY_SOURCE_MEMBERS:
        if sources.get(member) is not None:
            declared[member] = sources[member]
    return declared


def _declared_outcome_variants(values: object, label: str) -> dict[str, Any]:
    variants: list[str] = []
    variant_classifications: dict[str, str] = {}
    for value in _array(values, label):
        if isinstance(value, str):
            variants.append(_text(value, label))
            continue
        declared = _object(value, label)
        variant_id = _text(declared.get("variantId"), label)
        variants.append(variant_id)
        if "classification" not in declared:
            continue
        classification = declared["classification"]
        if classification not in _DECLARED_CLASSIFICATIONS:
            raise ValueError(f"GRAPH_COMPILER_INVALID_OUTCOME_CLASSIFICATION: '{classification}'.")
        variant_classifications[variant_id] = classification
    result: dict[str, Any] = {"variants": variants}
    if variant_classifications:
        result["variantClassifications"] = variant_classifications
    return result


def _sorted_strings(values: Sequence[str]) -> list[str]:
    return sorted(values, key=lambda value: value.encode("utf-16-be"))


def normalize_graph(graph: Mapping[str, Any]) -> dict[str, Any]:
    authority = cast(Mapping[str, Any], graph["authority"])
    cells: list[dict[str, Any]] = []
    for raw in cast(Sequence[Mapping[str, Any]], graph["cells"]):
        cell = {**raw}
        cell["sourcePointers"] = _sorted_strings(cast(Sequence[str], cell["sourcePointers"]))
        cell["sourceAuthorityDigests"] = _sorted_strings(cast(Sequence[str], cell["sourceAuthorityDigests"]))
        outcome = cast(Mapping[str, Any], cell["outcome"])
        if outcome.get("variants") is not None:
            cell["outcome"] = {**outcome, "variants": _sorted_strings(cast(Sequence[str], outcome["variants"]))}
        cells.append(cell)
    cells.sort(key=lambda cell: _collation_key(str(cell["cellId"])))
    edges: list[dict[str, Any]] = []
    for raw in cast(Sequence[Mapping[str, Any]], graph["edges"]):
        edge = {**raw}
        edge["sourcePointers"] = _sorted_strings(cast(Sequence[str], edge["sourcePointers"]))
        edges.append(edge)
    edges.sort(key=lambda edge: _collation_key(str(edge["edgeId"])))
    decompositions: list[dict[str, Any]] = []
    for raw in cast(Sequence[Mapping[str, Any]], graph["decompositions"]):
        item = {**raw}
        item["entryCellIds"] = _sorted_strings(cast(Sequence[str], item["entryCellIds"]))
        item["exitCellIds"] = _sorted_strings(cast(Sequence[str], item["exitCellIds"]))
        decompositions.append(item)
    decompositions.sort(key=lambda item: _collation_key(str(item["parentCellId"])))
    edge_groups: list[dict[str, Any]] = []
    for raw in cast(Sequence[Mapping[str, Any]], graph["edgeGroups"]):
        group = {**raw}
        group["edgeIds"] = _sorted_strings(cast(Sequence[str], group["edgeIds"]))
        if group.get("requiredSlotIds") is not None:
            group["requiredSlotIds"] = _sorted_strings(cast(Sequence[str], group["requiredSlotIds"]))
        edge_groups.append(group)
    edge_groups.sort(key=lambda group: _collation_key(str(group["groupId"])))
    recurrences = sorted(
        ({**item} for item in cast(Sequence[Mapping[str, Any]], graph["recurrenceAuthorities"])),
        key=lambda item: _collation_key(str(item["recurrenceAuthorityId"])),
    )
    slots: list[dict[str, Any]] = []
    for raw in cast(Sequence[Mapping[str, Any]], graph["requiredProviderSlots"]):
        slot = {**raw}
        slot["profileConstraints"] = _sorted_strings(cast(Sequence[str], slot["profileConstraints"]))
        slots.append(slot)
    slots.sort(key=lambda slot: _collation_key(str(slot["slotId"])))
    return {
        **graph,
        "authority": {**authority, "sourceRefs": _sorted_strings(cast(Sequence[str], authority["sourceRefs"]))},
        "cells": cells,
        "edges": edges,
        "decompositions": decompositions,
        "edgeGroups": edge_groups,
        "recurrenceAuthorities": recurrences,
        "requiredProviderSlots": slots,
    }


def canonical_graph_digest(graph: Mapping[str, Any]) -> str:
    return sha256(normalize_graph(graph))


def _expression(value: object) -> dict[str, Any] | None:
    if isinstance(value, dict) and isinstance(value.get("op"), str):
        return cast(dict[str, Any], value)
    return None


def _child_expressions(node: Mapping[str, Any]) -> list[tuple[str, dict[str, Any]]]:
    children: list[tuple[str, dict[str, Any]]] = []
    for key in sorted(node):
        if key in _CONTROL_KEYS:
            continue
        value = node[key]
        direct = _expression(value)
        if direct is not None:
            children.append((key, direct))
        elif isinstance(value, list):
            for index, item in enumerate(value):
                nested = _expression(item)
                if nested is not None:
                    children.append((f"{key}/{index}", nested))
        elif isinstance(value, dict):
            for nested_key, item in value.items():
                nested = _expression(item)
                if nested is not None:
                    children.append((f"{key}/{nested_key}", nested))
    return children


def _merge(target: dict[str, list[Any]], source: Mapping[str, list[Any]]) -> None:
    for key in ("cells", "edges", "edgeGroups", "recurrenceAuthorities", "requiredProviderSlots"):
        target[key].extend(source[key])


class SemanticTransformationGraphCompiler:
    def compile(
        self,
        transformation_id: str,
        root: Mapping[str, Any],
        parent_cell_id: str,
        authority_digest: str | None = None,
        maximum_collection_iterations: int = 10_000,
        scope_id: str | None = None,
    ) -> dict[str, Any]:
        digest = authority_digest or sha256(root)
        scope = scope_id or transformation_id
        compiled = self._compile_node(transformation_id, root, parent_cell_id, "expression", digest, maximum_collection_iterations, scope)
        return {
            "entryCellIds": compiled["entryCellIds"],
            "exitCellIds": compiled["exitCellIds"],
            "cells": compiled["cells"],
            "edges": compiled["edges"],
            "edgeGroups": compiled["edgeGroups"],
            "recurrenceAuthorities": compiled["recurrenceAuthorities"],
            "requiredProviderSlots": compiled["requiredProviderSlots"],
        }

    def _empty(self) -> dict[str, list[Any]]:
        return {"entryCellIds": [], "exitCellIds": [], "cells": [], "edges": [], "edgeGroups": [], "recurrenceAuthorities": [], "requiredProviderSlots": []}

    def _compile_node(self, transformation_id: str, node: Mapping[str, Any], parent_cell_id: str, pointer: str, authority_digest: str, maximum_collection_iterations: int, scope_id: str) -> dict[str, list[Any]]:
        op = str(node["op"])
        safe_pointer = re.sub(r"^\.+|\.+$", "", re.sub(r"[^a-zA-Z0-9._-]+", ".", pointer))
        cell_id = f"cell:mechanic:{scope_id}:{safe_pointer}"
        if op == "if":
            return self._compile_if(transformation_id, node, parent_cell_id, pointer, cell_id, authority_digest, maximum_collection_iterations, scope_id)
        result = self._empty()
        result["exitCellIds"] = [cell_id]
        children = [self._compile_node(transformation_id, child, parent_cell_id, f"{pointer}/{key}", authority_digest, maximum_collection_iterations, scope_id) for key, child in _child_expressions(node)]
        for child in children:
            _merge(result, child)
        provider_slot_id = f"slot:mechanic:{scope_id}:{safe_pointer}"
        variants = ["CONTINUE", "STOP"] if op in _COLLECTION_OPERATORS else ["VALUE"]
        result["cells"].append({
            "cellId": cell_id,
            "semanticAddress": f"{transformation_id}#/{pointer}",
            "altitude": "mechanic",
            "parentCellId": parent_cell_id,
            "input": {"portId": f"{cell_id}:input", "contractId": "semantic-value.v1", "cardinality": "named-product" if len(children) > 1 else "one"},
            "execution": {"kind": "mechanic", "authorityId": f"mechanic:{op}.v1", "authorityDigest": sha256(node), "protocolRef": "cell-execution-protocol.v1", "providerSlotId": provider_slot_id, "configuration": dict(node)},
            "outcome": {"portId": f"{cell_id}:outcome", "contractId": "semantic-value.v1", "variants": variants},
            "sourcePointers": [f"semantic-transformation.authority.json#/{pointer}"],
            "sourceAuthorityDigests": [authority_digest],
        })
        result["requiredProviderSlots"].append({
            "slotId": provider_slot_id,
            "cellId": cell_id,
            "mechanicId": op,
            "profileConstraints": ["target-neutral", *([] if op in _COLLECTION_OPERATORS else ["deterministic"])],
        })
        if not children:
            result["entryCellIds"] = [cell_id]
        else:
            result["entryCellIds"] = list(children[0]["entryCellIds"])
            for index in range(len(children) - 1):
                current = children[index]
                following = children[index + 1]
                result["edges"].append(self._edge(f"{cell_id}:dependency:{index + 1}", "sequence", str(current["exitCellIds"][0]), str(following["entryCellIds"][0]), authority_digest, pointer))
            result["edges"].append(self._edge(f"{cell_id}:dependency:result", "sequence", str(children[-1]["exitCellIds"][0]), cell_id, authority_digest, pointer))
        if op in _COLLECTION_OPERATORS:
            recurrence_authority_id = f"recurrence:{scope_id}:{safe_pointer}"
            group_id = f"group:{recurrence_authority_id}"
            recur = self._edge(f"{cell_id}:recur", "recurrence", cell_id, cell_id, authority_digest, pointer, {"selectsVariant": "CONTINUE", "groupId": group_id, "recurrenceAuthorityId": recurrence_authority_id})
            result["edges"].append(recur)
            result["edgeGroups"].append({"groupId": group_id, "kind": "recurrence", "edgeIds": [recur["edgeId"]], "policy": "bounded"})
            result["recurrenceAuthorities"].append({
                "recurrenceAuthorityId": recurrence_authority_id,
                "continuationVariant": "CONTINUE",
                "stopVariant": "STOP",
                "maximumIterations": maximum_collection_iterations,
                "cancellationPolicy": "immediate",
                "authorityDigest": sha256({"transformationId": transformation_id, "scopeId": scope_id, "pointer": pointer, "maximumCollectionIterations": maximum_collection_iterations}),
            })
        return result

    def _compile_if(self, transformation_id: str, node: Mapping[str, Any], parent_cell_id: str, pointer: str, cell_id: str, authority_digest: str, maximum_collection_iterations: int, scope_id: str) -> dict[str, list[Any]]:
        when = _expression(node.get("when"))
        then_value = _expression(node.get("then"))
        else_value = _expression(node.get("else"))
        if when is None or then_value is None or else_value is None:
            raise ValueError(f"TRANSFORMATION_IF_INCOMPLETE: '{pointer}'.")
        predicate = self._compile_node(transformation_id, when, parent_cell_id, f"{pointer}/when", authority_digest, maximum_collection_iterations, scope_id)
        selected = self._compile_node(transformation_id, then_value, parent_cell_id, f"{pointer}/then", authority_digest, maximum_collection_iterations, scope_id)
        alternate = self._compile_node(transformation_id, else_value, parent_cell_id, f"{pointer}/else", authority_digest, maximum_collection_iterations, scope_id)
        result = self._empty()
        result["entryCellIds"] = list(predicate["entryCellIds"])
        result["exitCellIds"] = [cell_id]
        for child in (predicate, selected, alternate):
            _merge(result, child)
        router_id = f"{cell_id}:selection"
        result["cells"].append({
            "cellId": router_id,
            "semanticAddress": f"{transformation_id}#/{pointer}/selection",
            "altitude": "mechanic",
            "parentCellId": parent_cell_id,
            "input": {"portId": f"{router_id}:input", "contractId": "semantic-value.v1"},
            "execution": {"kind": "junction", "authorityId": "junction:boolean-selection.v1", "authorityDigest": sha256(node.get("when")), "protocolRef": "cell-execution-protocol.v1"},
            "outcome": {"portId": f"{router_id}:outcome", "contractId": "semantic-value.v1", "variants": ["TRUE", "FALSE"]},
            "sourcePointers": [f"semantic-transformation.authority.json#/{pointer}/when"],
            "sourceAuthorityDigests": [authority_digest],
        })
        result_slot_id = f"slot:mechanic:{scope_id}:{re.sub(r'[^a-zA-Z0-9._-]+', '.', pointer)}:result"
        result["cells"].append({
            "cellId": cell_id,
            "semanticAddress": f"{transformation_id}#/{pointer}",
            "altitude": "mechanic",
            "parentCellId": parent_cell_id,
            "input": {"portId": f"{cell_id}:input", "contractId": "semantic-value.v1"},
            "execution": {"kind": "mechanic", "authorityId": "mechanic:identity.v1", "authorityDigest": sha256(node), "protocolRef": "cell-execution-protocol.v1", "providerSlotId": result_slot_id},
            "outcome": {"portId": f"{cell_id}:outcome", "contractId": "semantic-value.v1", "variants": ["VALUE"]},
            "sourcePointers": [f"semantic-transformation.authority.json#/{pointer}"],
            "sourceAuthorityDigests": [authority_digest],
        })
        result["requiredProviderSlots"].append({"slotId": result_slot_id, "cellId": cell_id, "mechanicId": "identity", "profileConstraints": ["deterministic", "target-neutral"]})
        result["edges"].append(self._edge(f"{router_id}:predicate", "sequence", str(predicate["exitCellIds"][0]), router_id, authority_digest, pointer))
        group_id = f"group:{router_id}"
        true_edge = self._edge(f"{router_id}:true", "selection", router_id, str(selected["entryCellIds"][0]), authority_digest, pointer, {"selectsVariant": "TRUE", "groupId": group_id})
        false_edge = self._edge(f"{router_id}:false", "selection", router_id, str(alternate["entryCellIds"][0]), authority_digest, pointer, {"selectsVariant": "FALSE", "groupId": group_id})
        result["edges"].extend([true_edge, false_edge])
        result["edgeGroups"].append({"groupId": group_id, "kind": "selection", "edgeIds": [true_edge["edgeId"], false_edge["edgeId"]], "policy": "exactly-one", "exhaustive": True, "exclusive": True, "defaultEdgeId": false_edge["edgeId"]})
        result["edges"].append(self._edge(f"{cell_id}:then-result", "sequence", str(selected["exitCellIds"][0]), cell_id, authority_digest, pointer))
        result["edges"].append(self._edge(f"{cell_id}:else-result", "sequence", str(alternate["exitCellIds"][0]), cell_id, authority_digest, pointer))
        return result

    def _edge(self, edge_id: str, kind: str, from_cell_id: str, to_cell_id: str, authority_digest: str, pointer: str, options: Mapping[str, str] | None = None) -> dict[str, Any]:
        options = options or {}
        edge: dict[str, Any] = {
            "edgeId": edge_id,
            "kind": kind,
            "from": {"cellId": from_cell_id, "portId": f"{from_cell_id}:outcome"},
            "to": {"cellId": to_cell_id, "portId": f"{to_cell_id}:input"},
            "edgeContractId": "semantic-value.v1",
            "authorityDigest": authority_digest,
            "sourcePointers": [f"semantic-transformation.authority.json#/{pointer}"],
        }
        if options.get("selectsVariant"):
            edge["selectsVariant"] = options["selectsVariant"]
        if options.get("groupId"):
            edge["groupId"] = options["groupId"]
        if options.get("recurrenceAuthorityId"):
            edge["recurrenceAuthorityId"] = options["recurrenceAuthorityId"]
        return edge


def _finding(code: str, subject_id: str, message: str) -> dict[str, str]:
    return {"code": code, "subjectId": subject_id, "message": message}


def _duplicates(values: Sequence[str]) -> list[str]:
    seen: set[str] = set()
    found: set[str] = set()
    for value in values:
        if value in seen:
            found.add(value)
        else:
            seen.add(value)
    return sorted(found)


class SemanticExecutionGraphValidator:
    def validate(self, graph: Mapping[str, Any], overlay: Mapping[str, Any] | None = None) -> dict[str, Any]:
        findings: list[dict[str, str]] = []
        cell_by_id = {str(cell["cellId"]): cell for cell in cast(Sequence[Mapping[str, Any]], graph["cells"])}
        edge_by_id = {str(edge["edgeId"]): edge for edge in cast(Sequence[Mapping[str, Any]], graph["edges"])}
        group_by_id = {str(group["groupId"]): group for group in cast(Sequence[Mapping[str, Any]], graph["edgeGroups"])}
        recurrence_by_id = {str(item["recurrenceAuthorityId"]): item for item in cast(Sequence[Mapping[str, Any]], graph["recurrenceAuthorities"])}
        for identity in _duplicates([str(cell["cellId"]) for cell in cast(Sequence[Mapping[str, Any]], graph["cells"])]):
            findings.append(_finding("DUPLICATE_CELL_ID", identity, "Cell identity is not unique."))
        for identity in _duplicates([str(edge["edgeId"]) for edge in cast(Sequence[Mapping[str, Any]], graph["edges"])]):
            findings.append(_finding("DUPLICATE_EDGE_ID", identity, "Edge identity is not unique."))
        for identity in _duplicates([str(group["groupId"]) for group in cast(Sequence[Mapping[str, Any]], graph["edgeGroups"])]):
            findings.append(_finding("DUPLICATE_GROUP_ID", identity, "Edge-group identity is not unique."))
        for identity in _duplicates([str(slot["slotId"]) for slot in cast(Sequence[Mapping[str, Any]], graph["requiredProviderSlots"])]):
            findings.append(_finding("DUPLICATE_PROVIDER_SLOT_ID", identity, "Provider-slot identity is not unique."))
        for identity in _duplicates([str(item["recurrenceAuthorityId"]) for item in cast(Sequence[Mapping[str, Any]], graph["recurrenceAuthorities"])]):
            findings.append(_finding("DUPLICATE_RECURRENCE_AUTHORITY_ID", identity, "Recurrence authority identity is not unique."))
        if str(graph["rootCellId"]) not in cell_by_id:
            findings.append(_finding("MISSING_ROOT_CELL", str(graph["rootCellId"]), "The graph root does not resolve to a cell."))
        edges = cast(Sequence[Mapping[str, Any]], graph["edges"])
        for cell in cast(Sequence[Mapping[str, Any]], graph["cells"]):
            execution = cast(Mapping[str, Any], cell["execution"])
            if execution.get("protocolRef") != "cell-execution-protocol.v1":
                findings.append(_finding("MISSING_CELL_PROTOCOL", str(cell["cellId"]), "Cell does not reference the universal protocol."))
            if not cell["sourcePointers"] or not cell["sourceAuthorityDigests"]:
                findings.append(_finding("MISSING_SOURCE_LINEAGE", str(cell["cellId"]), "Cell source pointer and authority digest are required."))
            parent = cell.get("parentCellId")
            if parent is not None and str(parent) not in cell_by_id:
                findings.append(_finding("MISSING_PARENT_CELL", str(cell["cellId"]), f"Parent '{parent}' does not exist."))
            if cell.get("altitude") == "physical" and not execution.get("primitiveProfileId"):
                findings.append(_finding("MISSING_PHYSICAL_PRIMITIVE_PROFILE", str(cell["cellId"]), "Physical cells require a primitive profile."))
            outgoing = [edge for edge in edges if edge["from"]["cellId"] == cell["cellId"] and edge["kind"] not in ("return", "testimony")]
            if cell.get("terminal") is True and outgoing:
                findings.append(_finding("TERMINAL_CELL_HAS_OUTGOING_EDGE", str(cell["cellId"]), "Terminal cells cannot continue executable topology."))
        for edge in edges:
            source = cell_by_id.get(str(edge["from"]["cellId"]))
            target = cell_by_id.get(str(edge["to"]["cellId"]))
            if source is None or target is None:
                findings.append(_finding("ORPHAN_EDGE", str(edge["edgeId"]), "One or both edge endpoints do not exist."))
                continue
            if source["outcome"]["portId"] != edge["from"]["portId"]:
                findings.append(_finding("EDGE_SOURCE_PORT_MISMATCH", str(edge["edgeId"]), "Edge source is not the cell outcome port."))
            if edge["kind"] != "return" and target["input"]["portId"] != edge["to"]["portId"]:
                findings.append(_finding("EDGE_DESTINATION_PORT_MISMATCH", str(edge["edgeId"]), "Edge destination is not the cell input port."))
            if edge["kind"] == "return" and target["outcome"]["portId"] != edge["to"]["portId"]:
                findings.append(_finding("RETURN_PORT_MISMATCH", str(edge["edgeId"]), "Return edge must target the parent outcome port."))
            if source["outcome"]["contractId"] != target["input"]["contractId"] and edge["kind"] != "return" and not edge.get("bindingAuthorityId"):
                findings.append(_finding("EDGE_CONTRACT_MISMATCH", str(edge["edgeId"]), "Different endpoint contracts require binding authority."))
            if edge.get("groupId") and str(edge["groupId"]) not in group_by_id:
                findings.append(_finding("MISSING_EDGE_GROUP", str(edge["edgeId"]), f"Group '{edge['groupId']}' does not exist."))
            if edge.get("selectsVariant") and edge["selectsVariant"] not in cast(Sequence[str], source["outcome"].get("variants", [])):
                findings.append(_finding("UNDECLARED_BRANCH_VARIANT", str(edge["edgeId"]), f"Edge selects '{edge['selectsVariant']}', which '{source['cellId']}' does not declare."))
            if edge["kind"] == "recurrence" and (not edge.get("recurrenceAuthorityId") or str(edge["recurrenceAuthorityId"]) not in recurrence_by_id):
                findings.append(_finding("UNDECLARED_RECURRENCE", str(edge["edgeId"]), "Recurrence edge has no admitted bounded authority."))
            if edge["kind"] == "recurrence" and edge.get("recurrenceAuthorityId") in recurrence_by_id:
                authority = recurrence_by_id[str(edge["recurrenceAuthorityId"])]
                admitted = cast(Sequence[str] | None, authority.get("continuationVariants")) or [str(authority["continuationVariant"])]
                if not edge.get("selectsVariant") or edge["selectsVariant"] not in admitted:
                    findings.append(_finding("RECURRENCE_CONTINUATION_VARIANT_MISMATCH", str(edge["edgeId"]), f"Recurrence edge variant '{edge.get('selectsVariant', '<missing>')}' is not admitted by '{authority['recurrenceAuthorityId']}'."))
        for authority in cast(Sequence[Mapping[str, Any]], graph["recurrenceAuthorities"]):
            if not isinstance(authority.get("maximumIterations"), int) or cast(int, authority["maximumIterations"]) < 1:
                findings.append(_finding("INVALID_RECURRENCE_BOUND", str(authority["recurrenceAuthorityId"]), "Recurrence maximumIterations must be a positive integer."))
            if authority.get("budgetContractId") and not authority.get("budgetValuePath"):
                findings.append(_finding("RECURRENCE_BUDGET_VALUE_PATH_REQUIRED", str(authority["recurrenceAuthorityId"]), "An input-bound recurrence budget requires budgetValuePath."))
            if authority.get("budgetValuePath") and not authority.get("budgetContractId"):
                findings.append(_finding("RECURRENCE_BUDGET_CONTRACT_REQUIRED", str(authority["recurrenceAuthorityId"]), "budgetValuePath requires budgetContractId."))
            recurrence_edges = [edge for edge in edges if edge["kind"] == "recurrence" and edge.get("recurrenceAuthorityId") == authority["recurrenceAuthorityId"]]
            source_variants = {variant for edge in recurrence_edges for variant in cast(Sequence[str], cell_by_id[str(edge["from"]["cellId"])]["outcome"].get("variants", []))}
            if authority["stopVariant"] not in source_variants:
                findings.append(_finding("RECURRENCE_STOP_VARIANT_UNDECLARED", str(authority["recurrenceAuthorityId"]), f"No recurrence source declares stop variant '{authority['stopVariant']}'."))
            if authority.get("cancellationPolicy") == "route-cancelled":
                for destination in {str(edge["to"]["cellId"]) for edge in recurrence_edges}:
                    if not any(item["from"]["cellId"] == destination and item["kind"] == "cancellation" for item in edges):
                        findings.append(_finding("RECURRENCE_CANCELLATION_ROUTE_MISSING", destination, f"Recurrence '{authority['recurrenceAuthorityId']}' requires a cancellation edge at its iteration boundary."))
        for group in cast(Sequence[Mapping[str, Any]], graph["edgeGroups"]):
            for edge_id in cast(Sequence[str], group["edgeIds"]):
                if str(edge_id) not in edge_by_id:
                    findings.append(_finding("MISSING_GROUP_EDGE", str(group["groupId"]), f"Group edge '{edge_id}' does not exist."))
            members = [edge_by_id[str(edge_id)] for edge_id in cast(Sequence[str], group["edgeIds"]) if str(edge_id) in edge_by_id]
            # Graph-v2 declares success, failure and cancellation settlement
            # routes into the same named join group; graph-v1 keeps its strict
            # kind equality.
            settlement_join = graph.get("graphType") == "sda-semantic-execution-graph.v2" and group["kind"] == "join"
            if any(edge.get("groupId") != group["groupId"] or (edge["kind"] != group["kind"] and not (settlement_join and edge["kind"] in ("failure", "cancellation"))) for edge in members):
                findings.append(_finding("EDGE_GROUP_MEMBERSHIP_MISMATCH", str(group["groupId"]), "Group members must name the group and topology kind."))
            if group["kind"] == "selection":
                if group.get("exhaustive") is not True:
                    findings.append(_finding("NON_EXHAUSTIVE_BRANCH_AUTHORITY", str(group["groupId"]), "Selection groups must be explicitly exhaustive."))
                if group.get("exclusive") is not True:
                    findings.append(_finding("NON_EXCLUSIVE_BRANCH_AUTHORITY", str(group["groupId"]), "Selection groups must be explicitly exclusive."))
                variants = [str(edge["selectsVariant"]) for edge in members if edge.get("selectsVariant")]
                for variant in _duplicates(variants):
                    findings.append(_finding("DUPLICATE_BRANCH_VARIANT", str(group["groupId"]), f"Variant '{variant}' is selected more than once."))
                if group.get("defaultEdgeId") and group["defaultEdgeId"] not in group["edgeIds"]:
                    findings.append(_finding("INVALID_DEFAULT_EDGE", str(group["groupId"]), "Default edge is not a group member."))
            if group["kind"] == "broadcast" and group.get("policy") != "all":
                findings.append(_finding("INVALID_BROADCAST_POLICY", str(group["groupId"]), "Broadcast requires the all policy."))
            if group["kind"] == "join":
                produced = {str(edge["joinSlotId"]) for edge in members if edge.get("joinSlotId")}
                for slot_id in cast(Sequence[str], group.get("requiredSlotIds") or []):
                    if str(slot_id) not in produced:
                        findings.append(_finding("JOIN_INPUT_UNSATISFIED", str(group["groupId"]), f"Required join slot '{slot_id}' has no producer."))
        for edge in self._undeclared_cycle_edges(graph):
            findings.append(_finding("UNDECLARED_RECURRENCE", str(edge["edgeId"]), "Cycle is reachable without traversing an admitted recurrence edge."))
        if str(graph["rootCellId"]) in cell_by_id:
            reached: set[str] = set()
            pending = [str(graph["rootCellId"])]
            while pending:
                current = pending.pop(0)
                if current in reached:
                    continue
                reached.add(current)
                pending.extend(str(edge["to"]["cellId"]) for edge in edges if edge["from"]["cellId"] == current)
                pending.extend(str(entry) for item in cast(Sequence[Mapping[str, Any]], graph["decompositions"]) if item["parentCellId"] == current for entry in cast(Sequence[str], item["entryCellIds"]))
            for cell in cast(Sequence[Mapping[str, Any]], graph["cells"]):
                if str(cell["cellId"]) not in reached:
                    findings.append(_finding("UNREACHABLE_CELL", str(cell["cellId"]), "Cell is not reachable from the graph root."))
        for decomposition in cast(Sequence[Mapping[str, Any]], graph["decompositions"]):
            if str(decomposition["parentCellId"]) not in cell_by_id:
                findings.append(_finding("MISSING_DECOMPOSITION_PARENT", str(decomposition["parentCellId"]), "Decomposition parent does not exist."))
            for identity in [*cast(Sequence[str], decomposition["entryCellIds"]), *cast(Sequence[str], decomposition["exitCellIds"])]:
                if str(identity) not in cell_by_id:
                    findings.append(_finding("MISSING_DECOMPOSITION_CELL", str(identity), "Decomposition entry or exit does not exist."))
            for identity in cast(Sequence[str], decomposition["exitCellIds"]):
                if not any(edge["kind"] == "return" and edge["from"]["cellId"] == identity and edge["to"]["cellId"] == decomposition["parentCellId"] for edge in edges):
                    findings.append(_finding("MISSING_RETURN_PATH", str(identity), "Every decomposition exit requires an explicit return edge."))
        for slot in cast(Sequence[Mapping[str, Any]], graph["requiredProviderSlots"]):
            cell = cell_by_id.get(str(slot["cellId"]))
            if cell is None or cast(Mapping[str, Any], cell["execution"]).get("providerSlotId") != slot["slotId"]:
                findings.append(_finding("PROVIDER_SLOT_CELL_MISMATCH", str(slot["slotId"]), "Provider slot must resolve to the declaring cell."))
            if overlay is not None:
                matches = [binding for binding in cast(Sequence[Mapping[str, Any]], overlay["providerBindings"]) if binding["slotId"] == slot["slotId"] and binding["cellId"] == slot["cellId"] and binding["mechanicId"] == slot["mechanicId"]]
                if len(matches) != 1:
                    findings.append(_finding("PROVIDER_BINDING_DIVERGENCE", str(slot["slotId"]), f"Expected exactly one provider binding, observed {len(matches)}."))
        if overlay is not None:
            digest = canonical_graph_digest(graph)
            if overlay.get("graphId") != graph["graphId"] or overlay.get("canonicalGraphDigest") != digest:
                findings.append(_finding("CANONICAL_TOPOLOGY_DIVERGENCE", str(overlay.get("overlayId")), "Overlay is not bound to these canonical graph bytes."))
            canonical_ids = {str(cell["cellId"]) for cell in cast(Sequence[Mapping[str, Any]], graph["cells"])} | {str(edge["edgeId"]) for edge in edges}
            for identity in [*(str(cell["cellId"]) for cell in cast(Sequence[Mapping[str, Any]], overlay["physicalCells"])), *(str(edge["edgeId"]) for edge in cast(Sequence[Mapping[str, Any]], overlay["physicalEdges"]))]:
                if identity in canonical_ids:
                    findings.append(_finding("OVERLAY_SEMANTIC_MUTATION", identity, "Overlay physical identities cannot replace canonical identities."))
        normalized_once = normalize_graph(graph)
        normalized_twice = normalize_graph(normalized_once)
        if json.dumps(normalized_once, sort_keys=True) != json.dumps(normalized_twice, sort_keys=True):
            findings.append(_finding("NON_DETERMINISTIC_GRAPH_NORMALIZATION", str(graph["graphId"]), "Graph normalization is not idempotent."))
        findings.sort(key=lambda item: (item["code"], item["subjectId"]))
        return {"disposition": "ADMITTED" if not findings else "REJECTED", "findings": findings}

    def _undeclared_cycle_edges(self, graph: Mapping[str, Any]) -> list[Mapping[str, Any]]:
        outgoing: dict[str, list[str]] = {}
        for edge in cast(Sequence[Mapping[str, Any]], graph["edges"]):
            if edge["kind"] in ("return", "testimony", "recurrence"):
                continue
            outgoing.setdefault(str(edge["from"]["cellId"]), []).append(str(edge["to"]["cellId"]))

        def reaches(start: str, target: str) -> bool:
            pending = [start]
            visited: set[str] = set()
            while pending:
                current = pending.pop(0)
                if current == target:
                    return True
                if current in visited:
                    continue
                visited.add(current)
                pending.extend(outgoing.get(current, []))
            return False

        return [edge for edge in cast(Sequence[Mapping[str, Any]], graph["edges"]) if edge["kind"] not in ("recurrence", "return", "testimony") and reaches(str(edge["to"]["cellId"]), str(edge["from"]["cellId"]))]


class SemanticExecutionGraphCompiler:
    def __init__(self) -> None:
        self._transformation_compiler = SemanticTransformationGraphCompiler()
        self._validator = SemanticExecutionGraphValidator()

    def compile(self, sources: Mapping[str, Any]) -> dict[str, Any]:
        capability = _object(sources["capability"], "CAPABILITY")
        capability_id = _text(capability["capabilityId"], "CAPABILITY_ID")
        root_scenario_id = _text(capability["rootScenarioId"], "ROOT_SCENARIO_ID")
        authority_digest = sources.get("authorityDigest") or sha256(_declared_authority_sources(sources))
        cells: list[dict[str, Any]] = []
        edges: list[dict[str, Any]] = []
        edge_groups: list[dict[str, Any]] = []
        decompositions: list[dict[str, Any]] = []
        recurrence_authorities: list[dict[str, Any]] = []
        required_provider_slots: list[dict[str, Any]] = []
        source_map: dict[str, list[str]] = {}
        pending_invocations: list[dict[str, Any]] = []
        declared_variants = {
            _text(item["scenarioId"], "SCENARIO_OUTCOME_SCENARIO_ID"): _declared_outcome_variants(item["variants"], "SCENARIO_OUTCOME_VARIANTS")
            for item in cast(Sequence[Mapping[str, Any]], sources.get("scenarioOutcomes") or [])
        }
        scenarios = [_object(item, "SCENARIO") for item in _array(sources["scenarios"], "SCENARIOS")]
        authority_by_scenario = {_text(item["owningScenarioId"], "OWNING_SCENARIO_ID"): item for item in (_object(entry, "EXECUTION_AUTHORITY") for entry in _array(sources["executionAuthorities"], "EXECUTION_AUTHORITIES"))}
        interface = _object(sources["interfaceAuthority"], "INTERFACE_AUTHORITY")
        bindings = [_object(item, "PORT_BINDING") for item in _array(interface["portBindings"], "PORT_BINDINGS")]
        binding_by_port = {_text(item["portId"], "PORT_ID"): item for item in bindings}
        transformation_by_id = {_text(item["id"], "TRANSFORMATION_ID"): item for item in cast(Sequence[Mapping[str, Any]], sources.get("semanticTransformations") or [])}
        transitions = [_object(item, "TRANSITION") for item in _array(sources["transitions"], "TRANSITIONS")]
        registry = sources.get("mechanicRegistry")
        declared_event_ports = [
            *(_object(item, "EVENT_PORT") for item in _array(sources.get("eventPorts") or [], "EVENT_PORTS")),
            *(_object(item, "EVENT_PORT") for item in _array(registry.get("eventPorts") if isinstance(registry, Mapping) else [], "MECHANIC_REGISTRY_EVENT_PORTS")),
        ]
        effect_port_ids = {
            *_KNOWN_EFFECT_PORT_IDS,
            *(_text(item["platformCapabilityId"], "EVENT_PORT_ID") for item in declared_event_ports if _optional_text(item.get("invocation")) == "effects"),
        }
        join_target_scenario_ids = {
            _text(_object(item["to"], "TRANSITION_TO")["scenarioId"], "TO_SCENARIO_ID")
            for item in transitions
            if _optional_text(item.get("topologyKind")) == "join"
        }
        for scenario_index, scenario in enumerate(scenarios):
            scenario_id = _text(scenario["scenarioId"], "SCENARIO_ID")
            scenario_input = _object(scenario["input"], "SCENARIO_INPUT")
            input_contract = _object(scenario_input["contract"], "INPUT_CONTRACT")
            event = _object(scenario["event"], "SCENARIO_EVENT")
            outcome = _object(scenario["outcome"], "SCENARIO_OUTCOME")
            outcome_contract = _object(outcome["contract"], "OUTCOME_CONTRACT")
            authority = authority_by_scenario.get(scenario_id)
            if authority is None:
                raise ValueError(f"GRAPH_COMPILER_MISSING_EXECUTION_AUTHORITY: '{scenario_id}'.")
            scenario_cell_id = f"cell:scenario:{scenario_id}"
            scenario_pointer = f"scenarios#/{scenario_index}"
            declared_scenario_outcome = declared_variants.get(scenario_id) or {"variants": ["TERMINAL" if outcome.get("terminal") is True else "SUCCESS"]}
            scenario_cell = {
                "cellId": scenario_cell_id,
                "semanticAddress": f"{capability_id}/scenario/{scenario_id}",
                "altitude": "scenario",
                "parentCellId": None,
                "input": {"portId": f"{scenario_cell_id}:input", "contractId": _text(input_contract["contractId"], "INPUT_CONTRACT_ID"), **({"cardinality": "named-product"} if scenario_id in join_target_scenario_ids else {})},
                "execution": {"kind": "scenario", "authorityId": _text(event["executionAuthorityId"], "EXECUTION_AUTHORITY_ID"), "authorityDigest": sha256(authority), "protocolRef": "cell-execution-protocol.v1"},
                "outcome": {"portId": f"{scenario_cell_id}:outcome", "contractId": _text(outcome_contract["contractId"], "OUTCOME_CONTRACT_ID"), **declared_scenario_outcome},
                "sourcePointers": [scenario_pointer],
                "sourceAuthorityDigests": [authority_digest],
            }
            if outcome.get("terminal") is True:
                scenario_cell["terminal"] = True
            cells.append(scenario_cell)
            source_map[scenario_cell_id] = [scenario_pointer]
            operations = [_object(item, "EXECUTION_OPERATION") for item in _array(authority["operations"], "EXECUTION_OPERATIONS")]
            operation_cell_ids: list[str] = []
            for operation_index, operation in enumerate(operations):
                operation_id = _optional_text(operation.get("operationId")) or f"{scenario_id}.operation.{operation_index + 1}"
                operation_cell_id = _optional_text(operation.get("cellId")) or f"cell:mechanic:{operation_id}"
                operation_cell_ids.append(operation_cell_id)
                operation_pointer = f"executionAuthorities/{scenario_id}/operations/{operation_index}"
                kind = _text(operation["kind"], "OPERATION_KIND")
                port_id = _optional_text(operation.get("portId"))
                binding = binding_by_port.get(port_id) if port_id else None
                is_for_each = kind == "for-each"
                body_provider_slot_id = (_optional_text(operation.get("bodyProviderSlotId")) or f"slot:{operation_cell_id}:body") if is_for_each else None
                mechanic_id = _text(operation["bodyCapabilityId"], "FOR_EACH_BODY_CAPABILITY_ID") if is_for_each else (_text(binding["platformCapabilityId"], "PLATFORM_CAPABILITY_ID") if kind == "invoke-port" and binding else kind)
                provider_slot_id = body_provider_slot_id if is_for_each else (_optional_text(operation.get("providerSlotId")) or f"slot:{operation_cell_id}")
                operation_input_contract = _optional_text(operation.get("inputContractId")) or (_text(input_contract["contractId"], "INPUT_CONTRACT_ID") if operation_index == 0 else "semantic-value.v1")
                operation_outcome_contract = _optional_text(operation.get("outcomeContractId")) or (_text(outcome_contract["contractId"], "OUTCOME_CONTRACT_ID") if operation_index == len(operations) - 1 else "semantic-value.v1")
                operation_outcome = {"variants": ["SUCCESS", "FAILURE", "CANCELLED"]} if "outcomeVariants" not in operation else _declared_outcome_variants(operation["outcomeVariants"], "OPERATION_OUTCOME_VARIANTS")
                config = _object(binding["configuration"], "PORT_CONFIGURATION") if binding and binding.get("configuration") is not None else None
                declared_transformation_id = _optional_text(config.get("transformationId")) if config else None
                declared = transformation_by_id.get(declared_transformation_id) if declared_transformation_id else None
                inline_expression = _object(config["expression"], "TRANSFORMATION_EXPRESSION") if config and declared is None and config.get("expression") is not None else None
                transformation_id = declared_transformation_id or (port_id if inline_expression and port_id else None)
                transformation = declared or ({"id": transformation_id, "expression": inline_expression} if inline_expression else None)
                # A resumed transformation cell is evaluated by its provider, so the port
                # binding must carry the evaluable expression rather than only a reference.
                cell_binding = {**binding, "configuration": {**(config or {}), "expression": _object(transformation["expression"], "TRANSFORMATION_EXPRESSION")}} if binding and transformation else binding
                configuration = {**operation, "bodyProviderSlotId": body_provider_slot_id} if is_for_each else {**operation, **({"binding": cell_binding} if cell_binding else {})}
                execution: dict[str, Any] = {"kind": "mechanic", "authorityId": "operation:for-each" if is_for_each else f"operation:{mechanic_id}", "authorityDigest": sha256(operation), "protocolRef": "cell-execution-protocol.v1", "configuration": configuration}
                if provider_slot_id:
                    execution["providerSlotId"] = provider_slot_id
                cells.append({
                    "cellId": operation_cell_id,
                    "semanticAddress": f"{capability_id}/scenario/{scenario_id}/operation/{operation_id}",
                    "altitude": "mechanic",
                    "parentCellId": scenario_cell_id,
                    "input": {"portId": f"{operation_cell_id}:input", "contractId": operation_input_contract},
                    "execution": execution,
                    "outcome": {"portId": f"{operation_cell_id}:outcome", "contractId": operation_outcome_contract, **operation_outcome},
                    "sourcePointers": [operation_pointer],
                    "sourceAuthorityDigests": [authority_digest],
                })
                source_map[operation_cell_id] = [operation_pointer]
                required_provider_slots.append({"slotId": provider_slot_id, "cellId": operation_cell_id, "mechanicId": mechanic_id, "profileConstraints": ["profile-bound"]})
                if kind == "invoke-scenario":
                    pending_invocations.append({"operationCellId": operation_cell_id, "targetScenarioId": _text(operation["scenarioId"], "INVOKED_SCENARIO_ID"), "pointer": operation_pointer})
                if transformation is not None:
                    root = _object(transformation["expression"], "TRANSFORMATION_EXPRESSION")
                    fragment = self._transformation_compiler.compile(_text(transformation_id, "TRANSFORMATION_ID"), root, operation_cell_id, sha256(transformation), 10_000, operation_id)
                    cells.extend(fragment["cells"])
                    edges.extend(fragment["edges"])
                    edge_groups.extend(fragment["edgeGroups"])
                    recurrence_authorities.extend(fragment["recurrenceAuthorities"])
                    required_provider_slots.extend(fragment["requiredProviderSlots"])
                    for index, exit_cell_id in enumerate(fragment["exitCellIds"]):
                        edges.append({
                            "edgeId": f"edge:return:{exit_cell_id}:{operation_cell_id}:{index}",
                            "kind": "return",
                            "from": {"cellId": exit_cell_id, "portId": f"{exit_cell_id}:outcome"},
                            "to": {"cellId": operation_cell_id, "portId": f"{operation_cell_id}:outcome"},
                            "edgeContractId": operation_outcome_contract,
                            "authorityDigest": sha256({"operationCellId": operation_cell_id, "exitCellId": exit_cell_id}),
                            "sourcePointers": [operation_pointer],
                        })
                    decompositions.append({"parentCellId": operation_cell_id, "entryCellIds": list(fragment["entryCellIds"]), "exitCellIds": list(fragment["exitCellIds"]), "returnBindingAuthorityId": f"binding:return:{operation_cell_id}"})
                if kind == "invoke-port" and binding is not None and mechanic_id in effect_port_ids:
                    declared_primitive_profile_id = _optional_text(config.get("primitiveProfileId")) if isinstance(config, Mapping) else None
                    primitive_profile_id = declared_primitive_profile_id or mechanic_id
                    provider_cell_id = f"cell:provider:{operation_id}"
                    physical_cell_id = f"cell:physical:{operation_id}"
                    provider_authority_id = f"provider:{mechanic_id}"
                    physical_authority_id = f"physical:{primitive_profile_id}"
                    provider_cell = {
                        "cellId": provider_cell_id,
                        "semanticAddress": f"{capability_id}/scenario/{scenario_id}/operation/{operation_id}/provider",
                        "altitude": "provider",
                        "parentCellId": operation_cell_id,
                        "input": {"portId": f"{provider_cell_id}:input", "contractId": operation_input_contract},
                        "execution": {
                            "kind": "provider",
                            "authorityId": provider_authority_id,
                            "authorityDigest": sha256({"operationCellId": operation_cell_id, "authorityId": provider_authority_id}),
                            "protocolRef": "cell-execution-protocol.v1",
                            "providerSlotId": f"slot:{provider_cell_id}",
                            "configuration": configuration,
                        },
                        "outcome": {"portId": f"{provider_cell_id}:outcome", "contractId": operation_outcome_contract, **operation_outcome},
                        "sourcePointers": [operation_pointer],
                        "sourceAuthorityDigests": [authority_digest],
                    }
                    physical_execution: dict[str, Any] = {
                        "kind": "physical",
                        "authorityId": physical_authority_id,
                        "authorityDigest": sha256({"operationCellId": operation_cell_id, "primitiveProfileId": primitive_profile_id}),
                        "protocolRef": "cell-execution-protocol.v1",
                        "primitiveProfileId": primitive_profile_id,
                        "providerSlotId": f"slot:{physical_cell_id}",
                        "configuration": configuration,
                    }
                    if declared_primitive_profile_id is None:
                        physical_execution["observational"] = True
                    physical_cell = {
                        "cellId": physical_cell_id,
                        "semanticAddress": f"{capability_id}/scenario/{scenario_id}/operation/{operation_id}/physical",
                        "altitude": "physical",
                        "parentCellId": provider_cell_id,
                        "input": {"portId": f"{physical_cell_id}:input", "contractId": operation_outcome_contract},
                        "execution": physical_execution,
                        "outcome": {"portId": f"{physical_cell_id}:outcome", "contractId": operation_outcome_contract, **operation_outcome},
                        "sourcePointers": [operation_pointer],
                        "sourceAuthorityDigests": [authority_digest],
                    }
                    cells.append(provider_cell)
                    cells.append(physical_cell)
                    source_map[provider_cell_id] = [operation_pointer]
                    source_map[physical_cell_id] = [operation_pointer]
                    edges.append(self._edge(f"edge:descent:{operation_id}", "sequence", provider_cell, physical_cell, sha256({"operationCellId": operation_cell_id, "physicalCellId": physical_cell_id}), operation_pointer))
                    edges.append({
                        "edgeId": f"edge:descent-return:{operation_id}",
                        "kind": "return",
                        "from": {"cellId": physical_cell_id, "portId": f"{physical_cell_id}:outcome"},
                        "to": {"cellId": operation_cell_id, "portId": f"{operation_cell_id}:outcome"},
                        "edgeContractId": operation_outcome_contract,
                        "authorityDigest": sha256({"operationCellId": operation_cell_id, "physicalCellId": physical_cell_id}),
                        "sourcePointers": [operation_pointer],
                    })
                    decompositions.append({"parentCellId": operation_cell_id, "entryCellIds": [provider_cell_id], "exitCellIds": [physical_cell_id], "returnBindingAuthorityId": f"binding:return:{operation_cell_id}"})
                    required_provider_slots.append({"slotId": f"slot:{provider_cell_id}", "cellId": provider_cell_id, "mechanicId": mechanic_id, "profileConstraints": ["profile-bound"]})
                    required_provider_slots.append({"slotId": f"slot:{physical_cell_id}", "cellId": physical_cell_id, "mechanicId": mechanic_id, "profileConstraints": ["profile-bound"]})
            if not operation_cell_ids:
                raise ValueError(f"GRAPH_COMPILER_EMPTY_EXECUTION_AUTHORITY: '{scenario_id}'.")
            for index in range(len(operation_cell_ids) - 1):
                from_cell = next(cell for cell in cells if cell["cellId"] == operation_cell_ids[index])
                to_cell = next(cell for cell in cells if cell["cellId"] == operation_cell_ids[index + 1])
                edges.append(self._edge(f"edge:sequence:{scenario_id}:{index + 1}", "sequence", from_cell, to_cell, authority_digest, f"executionAuthorities/{scenario_id}"))
            last_cell = next(cell for cell in cells if cell["cellId"] == operation_cell_ids[-1])
            scenario_cell_ref = next(cell for cell in cells if cell["cellId"] == scenario_cell_id)
            edges.append({
                "edgeId": f"edge:return:{scenario_id}",
                "kind": "return",
                "from": {"cellId": last_cell["cellId"], "portId": last_cell["outcome"]["portId"]},
                "to": {"cellId": scenario_cell_id, "portId": scenario_cell_ref["outcome"]["portId"]},
                "edgeContractId": scenario_cell_ref["outcome"]["contractId"],
                "authorityDigest": authority_digest,
                "sourcePointers": [scenario_pointer],
            })
            decompositions.append({"parentCellId": scenario_cell_id, "entryCellIds": [operation_cell_ids[0]], "exitCellIds": [operation_cell_ids[-1]], "returnBindingAuthorityId": f"binding:return:{scenario_id}"})
        for invocation in pending_invocations:
            parent_cell = next((cell for cell in cells if cell["cellId"] == invocation["operationCellId"]), None)
            target_cell = next((cell for cell in cells if cell["cellId"] == f"cell:scenario:{invocation['targetScenarioId']}"), None)
            if parent_cell is None or target_cell is None:
                raise ValueError(f"GRAPH_COMPILER_MISSING_INVOKED_SCENARIO: '{invocation['targetScenarioId']}'.")
            reachable_scenario_ids: set[str] = set()
            pending_scenario_ids = [invocation["targetScenarioId"]]
            while pending_scenario_ids:
                scenario_id = pending_scenario_ids.pop(0)
                if scenario_id in reachable_scenario_ids:
                    continue
                reachable_scenario_ids.add(scenario_id)
                for transition in transitions:
                    from_value = _object(transition["from"], "TRANSITION_FROM")
                    to_value = _object(transition["to"], "TRANSITION_TO")
                    if _text(from_value["scenarioId"], "FROM_SCENARIO_ID") == scenario_id:
                        pending_scenario_ids.append(_text(to_value["scenarioId"], "TO_SCENARIO_ID"))
            exit_cells = [
                next(cell for cell in cells if cell["cellId"] == f"cell:scenario:{_text(scenario['scenarioId'], 'SCENARIO_ID')}")
                for scenario in scenarios
                if _text(scenario["scenarioId"], "SCENARIO_ID") in reachable_scenario_ids and _object(scenario["outcome"], "SCENARIO_OUTCOME").get("terminal") is True
            ]
            exit_cells = [cell for cell in exit_cells if cell is not None]
            if not exit_cells:
                exit_cells = [target_cell]
            for exit_cell in exit_cells:
                edge: dict[str, Any] = {
                    "edgeId": f"edge:invoke-return:{invocation['operationCellId']}:{exit_cell['cellId']}",
                    "kind": "return",
                    "from": {"cellId": exit_cell["cellId"], "portId": exit_cell["outcome"]["portId"]},
                    "to": {"cellId": parent_cell["cellId"], "portId": parent_cell["outcome"]["portId"]},
                    "edgeContractId": parent_cell["outcome"]["contractId"],
                    "authorityDigest": sha256({"parent": parent_cell["cellId"], "target": exit_cell["cellId"]}),
                    "sourcePointers": [invocation["pointer"]],
                }
                if exit_cell["outcome"]["contractId"] != parent_cell["outcome"]["contractId"] and parent_cell["outcome"]["contractId"] != "semantic-value.v1":
                    edge["bindingAuthorityId"] = f"binding:invoke-return:{invocation['operationCellId']}"
                edges.append(edge)
            decompositions.append({"parentCellId": parent_cell["cellId"], "entryCellIds": [target_cell["cellId"]], "exitCellIds": [cell["cellId"] for cell in exit_cells], "returnBindingAuthorityId": f"binding:invoke-return:{invocation['operationCellId']}"})
        for index, transition in enumerate(transitions):
            from_value = _object(transition["from"], "TRANSITION_FROM")
            to_value = _object(transition["to"], "TRANSITION_TO")
            from_cell = next((cell for cell in cells if cell["cellId"] == f"cell:scenario:{_text(from_value['scenarioId'], 'FROM_SCENARIO_ID')}"), None)
            to_cell = next((cell for cell in cells if cell["cellId"] == f"cell:scenario:{_text(to_value['scenarioId'], 'TO_SCENARIO_ID')}"), None)
            if from_cell is None or to_cell is None:
                raise ValueError(f"GRAPH_COMPILER_MISSING_TRANSITION_ENDPOINT: '{transition.get('transitionId')}'.")
            topology_kind = _optional_text(transition.get("topologyKind")) or "sequence"
            group_id = _optional_text(transition.get("edgeGroupId"))
            edge = {
                "edgeId": f"edge:{_text(transition['transitionId'], 'TRANSITION_ID')}",
                "kind": topology_kind,
                "from": {"cellId": from_cell["cellId"], "portId": from_cell["outcome"]["portId"]},
                "to": {"cellId": to_cell["cellId"], "portId": to_cell["input"]["portId"]},
                "edgeContractId": _text(to_value["contractId"], "TO_CONTRACT_ID"),
                "authorityDigest": sha256(transition),
                "sourcePointers": [f"transitions#/{index}"],
            }
            for key, value in (("selectsVariant", transition.get("selectsVariant")), ("bindingAuthorityId", transition.get("bindingAuthorityId")), ("joinSlotId", transition.get("joinSlotId")), ("recurrenceAuthorityId", transition.get("recurrenceAuthorityId"))):
                text = _optional_text(value)
                if text:
                    edge[key] = text
            if group_id:
                edge["groupId"] = group_id
            edges.append(edge)
        for declared in cast(Sequence[Mapping[str, Any]], sources.get("edgeGroups") or []):
            edge_groups.append(dict(declared))
        for declared in cast(Sequence[Mapping[str, Any]], sources.get("recurrenceAuthorities") or []):
            recurrence_authorities.append(dict(declared))
        # Graph-v2 is declared by the sources themselves; graph-v1 keeps its
        # exact output, so a v1 document carrying dispatch fields drops them.
        graph_v2 = _optional_text(sources.get("graphType")) == "sda-semantic-execution-graph.v2"
        graph = normalize_graph({
            "graphType": "sda-semantic-execution-graph.v2" if graph_v2 else "sda-semantic-execution-graph.v1",
            "graphId": f"graph:{capability_id}",
            "graphVersion": "1.0.0",
            "rootCellId": f"cell:scenario:{root_scenario_id}",
            "authority": {"capabilityId": capability_id, "authorityDigest": authority_digest, "sourceRefs": [*(sources.get("sourceRefs") or ["capability.authority.json"])]},
            "cells": cells,
            "edges": edges,
            "decompositions": decompositions,
            "edgeGroups": edge_groups,
            "recurrenceAuthorities": recurrence_authorities,
            "requiredProviderSlots": required_provider_slots,
            **({
                **({"requiredExecutionFeatures": sources["requiredExecutionFeatures"]} if sources.get("requiredExecutionFeatures") is not None else {}),
                **({"readyArbitration": sources["readyArbitration"]} if sources.get("readyArbitration") is not None else {}),
                **({"executionBudget": sources["executionBudget"]} if sources.get("executionBudget") is not None else {}),
                **({"dispatchAuthorities": sources["dispatchAuthorities"]} if sources.get("dispatchAuthorities") is not None else {}),
            } if graph_v2 else {}),
        })
        admission = self._validator.validate(graph)
        if admission["disposition"] != "ADMITTED":
            raise ValueError(f"SEMANTIC_EXECUTION_GRAPH_REJECTED: {json.dumps(admission['findings'])}")
        return {"graph": graph, "sourceMap": source_map}

    def _edge(self, edge_id: str, kind: str, from_cell: Mapping[str, Any], to_cell: Mapping[str, Any], authority_digest: str, source_pointer: str) -> dict[str, Any]:
        edge: dict[str, Any] = {
            "edgeId": edge_id,
            "kind": kind,
            "from": {"cellId": from_cell["cellId"], "portId": from_cell["outcome"]["portId"]},
            "to": {"cellId": to_cell["cellId"], "portId": to_cell["input"]["portId"]},
            "edgeContractId": to_cell["input"]["contractId"],
            "authorityDigest": authority_digest,
            "sourcePointers": [source_pointer],
        }
        if from_cell["outcome"]["contractId"] != to_cell["input"]["contractId"]:
            edge["bindingAuthorityId"] = f"binding:{edge_id}"
        return edge


class SemanticExecutionGraphCompilationObligation:
    def evaluate(self, evidence: Mapping[str, Any]) -> dict[str, Any]:
        graph = evidence.get("graph") if isinstance(evidence, Mapping) else None
        return {"kind": "SATISFIED" if isinstance(graph, Mapping) and graph.get("graphType") == "sda-semantic-execution-graph.v1" else "NOT_SATISFIED", "evidence": evidence}
