"""Semantic transformation evaluator for the Python target.

Evaluates the canonical transformation vocabulary declared by the mechanic
conformance vectors in conformance/execution-graph/mechanics/*.v1. The vectors
are the authority; this module only implements them. The Node evaluator
(languages/typescript/runtimes/node/semantic-transformation-evaluator.mjs)
implements the same vectors, and no target's runtime is the specification.

Entry point: evaluate(expression, scope).
"""

from __future__ import annotations

import base64
import copy
import hashlib
import json
import math
import re
import sys
from typing import Any


class _Refusal(Exception):
    """A declared ruling does not admit an operand. A refusal is a result."""

    def __init__(self, code: str) -> None:
        super().__init__(code)
        self.code = code


def _refuse(code: str) -> None:
    raise _Refusal(code)


def _is_primitive(value: Any) -> bool:
    return value is None or isinstance(value, (str, bool, int, float))


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


_SAFE_INTEGER_MAX = 9007199254740991


def _integer_operand(value: Any) -> int:
    if not _is_number(value):
        _refuse("OPERAND_NOT_INTEGER")
    if isinstance(value, int):
        if abs(value) > _SAFE_INTEGER_MAX:
            _refuse("OPERAND_NOT_SAFE_INTEGER")
        return value
    if not math.isfinite(value) or value != math.trunc(value):
        _refuse("OPERAND_NOT_INTEGER")
    if abs(value) > _SAFE_INTEGER_MAX:
        _refuse("OPERAND_NOT_SAFE_INTEGER")
    return int(value)


def _integer_result(value: int) -> int:
    if value < -_SAFE_INTEGER_MAX or value > _SAFE_INTEGER_MAX:
        _refuse("INTEGER_OVERFLOW")
    return value


def _integer_arithmetic(left: Any, right: Any, operation: str) -> int:
    a, b = _integer_operand(left), _integer_operand(right)
    if operation == "add":
        return _integer_result(a + b)
    if operation == "subtract":
        return _integer_result(a - b)
    if operation == "multiply":
        return _integer_result(a * b)
    if operation == "divide":
        if b == 0:
            _refuse("DIVISION_BY_ZERO")
        quotient = abs(a) // abs(b)
        return _integer_result(-quotient if (a < 0) != (b < 0) else quotient)
    if operation == "modulo":
        if b == 0:
            _refuse("MODULO_BY_ZERO")
        quotient = abs(a) // abs(b)
        truncated = -quotient if (a < 0) != (b < 0) else quotient
        return _integer_result(a - truncated * b)
    _refuse(f"MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '{operation}'")


def _is_object(value: Any) -> bool:
    return isinstance(value, dict)


def _strict_equal(left: Any, right: Any) -> bool:
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left == right
    if _is_number(left) and _is_number(right):
        return left == right
    if type(left) is not type(right):
        return False
    return left == right


def _truthy(value: Any) -> bool:
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if _is_number(value):
        return value != 0
    if isinstance(value, str):
        return value != ""
    if isinstance(value, list):
        return len(value) > 0
    if isinstance(value, dict):
        return len(value) > 0
    return True


def _number_text(value: Any) -> str:
    if isinstance(value, float):
        if value == 0:
            return "0"
        return repr(value)
    return str(value)


def _coerce_text(value: Any) -> str:
    """JavaScript String() coercion table, so text mechanics agree across targets."""
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if _is_number(value):
        return _number_text(value)
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return ",".join(_coerce_text(member) for member in value)
    if isinstance(value, dict):
        return "[object Object]"
    _refuse("OPERAND_NOT_PRIMITIVE")


def value_at(source: Any, dotted_path: str) -> Any:
    """Dotted traversal. Absence is one value: a missing segment yields None."""
    if dotted_path == "":
        return source if source is not None else None
    current = source
    for segment in [s for s in dotted_path.split(".") if s]:
        if isinstance(current, dict):
            current = current.get(segment)
        elif isinstance(current, list) and segment.isdigit():
            index = int(segment)
            current = current[index] if index < len(current) else None
        elif isinstance(current, str) and segment.isdigit():
            index = int(segment)
            current = current[index] if index < len(current) else None
        else:
            current = None
        if current is None:
            return None
    return current


_PROTOTYPE_SEGMENTS = frozenset({"__proto__", "prototype", "constructor"})


def bind_path(carrier: Any, path: Any, value: Any) -> dict[str, Any]:
    """Clone the carrier and bind the value at a dotted path; the source is untouched."""
    if not _is_object(carrier):
        _refuse("OPERAND_NOT_OBJECT")
    if not isinstance(path, str):
        _refuse("OPERAND_NOT_TEXT")
    segments = path.split(".")
    if path == "" or any(segment == "" for segment in segments):
        _refuse("PATH_NOT_DECLARED")
    if any(segment in _PROTOTYPE_SEGMENTS for segment in segments):
        _refuse("PROTOTYPE_SEGMENT_REJECTED")
    result = copy.deepcopy(carrier)
    current = result
    for segment in segments[:-1]:
        if not _is_object(current.get(segment)):
            current[segment] = {}
        current = current[segment]
    current[segments[-1]] = copy.deepcopy(value)
    return result


def canonicalize(value: Any) -> Any:
    if isinstance(value, list):
        return [canonicalize(member) for member in value]
    if isinstance(value, dict):
        return {key: canonicalize(value[key]) for key in sorted(value)}
    return value


def directed_graph_closure(value: Any) -> dict:
    graph_input_valid = _is_object(value)
    graph = value if graph_input_valid else {}
    declared_node_ids = graph.get("nodeIds") if isinstance(graph.get("nodeIds"), list) else []
    declared_edges = graph.get("edges") if isinstance(graph.get("edges"), list) else []
    declared_root_node_ids = graph.get("rootNodeIds") if isinstance(graph.get("rootNodeIds"), list) else []
    declared_terminal_node_ids = graph.get("terminalNodeIds") if isinstance(graph.get("terminalNodeIds"), list) else []
    findings: list[dict] = []
    finding_keys: set[str] = set()

    def add_finding(code: str, subject_id: str) -> None:
        key = f"{code}\u0000{subject_id}"
        if key in finding_keys:
            return
        finding_keys.add(key)
        findings.append({"code": code, "subjectId": subject_id})

    if not graph_input_valid:
        add_finding("GRAPH_INPUT_INVALID", "input")
    if not isinstance(graph.get("nodeIds"), list):
        add_finding("GRAPH_NODE_IDS_REQUIRED", "nodeIds")
    if not isinstance(graph.get("edges"), list):
        add_finding("GRAPH_EDGES_REQUIRED", "edges")
    if not isinstance(graph.get("rootNodeIds"), list):
        add_finding("GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds")
    if not isinstance(graph.get("terminalNodeIds"), list):
        add_finding("GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds")

    node_counts: dict[str, int] = {}
    for node_id in declared_node_ids:
        if not isinstance(node_id, str) or len(node_id) == 0:
            add_finding("GRAPH_NODE_ID_INVALID", str(node_id))
            continue
        node_counts[node_id] = node_counts.get(node_id, 0) + 1
    for node_id, count in node_counts.items():
        if count > 1:
            add_finding("GRAPH_NODE_ID_DUPLICATE", node_id)
    node_ids = sorted(node_counts)
    node_set = set(node_ids)

    edge_counts: dict[str, int] = {}
    edges: list[dict] = []
    for edge in declared_edges:
        if (not isinstance(edge, dict) or isinstance(edge, list)
                or not isinstance(edge.get("edgeId"), str) or len(edge.get("edgeId", "")) == 0
                or not isinstance(edge.get("from"), str) or len(edge.get("from", "")) == 0
                or not isinstance(edge.get("to"), str) or len(edge.get("to", "")) == 0):
            add_finding("GRAPH_EDGE_INVALID", str(edge.get("edgeId", "") if isinstance(edge, dict) else ""))
            continue
        edge_id = edge["edgeId"]
        edge_counts[edge_id] = edge_counts.get(edge_id, 0) + 1
        edges.append({"edgeId": edge_id, "from": edge["from"], "to": edge["to"]})
    for edge_id, count in edge_counts.items():
        if count > 1:
            add_finding("GRAPH_EDGE_ID_DUPLICATE", edge_id)
    edges.sort(key=lambda edge: (edge["edgeId"], edge["from"], edge["to"]))
    for edge in edges:
        if edge["from"] not in node_set:
            add_finding("GRAPH_EDGE_SOURCE_UNRESOLVED", edge["edgeId"])
        if edge["to"] not in node_set:
            add_finding("GRAPH_EDGE_TARGET_UNRESOLVED", edge["edgeId"])

    def normalize_declared_nodes(values: list, invalid_code: str, invalid_identity_code: str) -> list:
        for node_id in values:
            if not isinstance(node_id, str) or len(node_id) == 0:
                add_finding(invalid_identity_code, str(node_id))
        normalized: list[str] = []
        seen: set[str] = set()
        for node_id in values:
            if isinstance(node_id, str) and len(node_id) > 0 and node_id not in seen:
                seen.add(node_id)
                normalized.append(node_id)
        normalized.sort()
        for node_id in normalized:
            if node_id not in node_set:
                add_finding(invalid_code, node_id)
        return [node_id for node_id in normalized if node_id in node_set]

    root_node_ids = normalize_declared_nodes(declared_root_node_ids, "GRAPH_ROOT_NODE_UNRESOLVED", "GRAPH_ROOT_NODE_ID_INVALID")
    terminal_node_ids = normalize_declared_nodes(declared_terminal_node_ids, "GRAPH_TERMINAL_NODE_UNRESOLVED", "GRAPH_TERMINAL_NODE_ID_INVALID")
    terminal_node_set = set(terminal_node_ids)

    findings.sort(key=lambda finding: (finding["code"], finding["subjectId"]))
    if findings:
        return {
            "disposition": "REJECTED",
            "nodeIds": node_ids,
            "edgeIds": sorted({edge["edgeId"] for edge in edges}),
            "rootNodeIds": root_node_ids,
            "terminalNodeIds": terminal_node_ids,
            "reachableNodeIds": [],
            "unreachableNodeIds": node_ids,
            "traversalNodeIds": [],
            "traversalEdgeIds": [],
            "reachablePairs": [],
            "terminalReachability": [],
            "cycleComponents": [],
            "cycleEdgeIds": [],
            "fixedPointPasses": 0,
            "findings": findings,
        }

    adjacency: dict[str, list[dict]] = {node_id: [] for node_id in node_ids}
    for edge in edges:
        adjacency[edge["from"]].append(edge)
    for outgoing in adjacency.values():
        outgoing.sort(key=lambda edge: (edge["to"], edge["edgeId"]))

    def closure_from(start_node_id: str) -> tuple[list[str], int]:
        reached = {start_node_id}
        frontier = [start_node_id]
        passes = 0
        while frontier:
            next_frontier: set[str] = set()
            for node_id in sorted(frontier):
                for edge in adjacency[node_id]:
                    if edge["to"] not in reached:
                        reached.add(edge["to"])
                        next_frontier.add(edge["to"])
            frontier = list(next_frontier)
            passes += 1
        return sorted(reached), passes

    closures = {node_id: closure_from(node_id) for node_id in node_ids}
    reachable_pairs = [{"from": start, "to": reached} for start in node_ids for reached in closures[start][0]]
    reachable_node_set: set[str] = set()
    for root_node_id in root_node_ids:
        reachable_node_set.update(closures[root_node_id][0])
    reachable_node_ids = sorted(reachable_node_set)
    unreachable_node_ids = [node_id for node_id in node_ids if node_id not in reachable_node_set]

    traversal_node_ids: list[str] = []
    traversal_edge_ids: list[str] = []
    traversed_nodes: set[str] = set()
    traversed_edges: set[str] = set()
    frontier = list(root_node_ids)
    while frontier:
        node_id = frontier.pop(0)
        if node_id in traversed_nodes:
            continue
        traversed_nodes.add(node_id)
        traversal_node_ids.append(node_id)
        for edge in adjacency[node_id]:
            if edge["edgeId"] not in traversed_edges:
                traversed_edges.add(edge["edgeId"])
                traversal_edge_ids.append(edge["edgeId"])
            if edge["to"] not in traversed_nodes:
                frontier.append(edge["to"])
        frontier.sort()

    terminal_reachability = [{"nodeId": node_id, "terminalNodeIds": [reached for reached in closures[node_id][0] if reached in terminal_node_set]} for node_id in node_ids]
    assigned_cycle_nodes: set[str] = set()
    cycle_components: list[list[str]] = []
    for node_id in node_ids:
        if node_id in assigned_cycle_nodes:
            continue
        mutually_reachable = [candidate for candidate in node_ids
                              if candidate in closures[node_id][0] and node_id in closures[candidate][0]]
        has_self_loop = any(edge["from"] == node_id and edge["to"] == node_id for edge in edges)
        if len(mutually_reachable) > 1 or has_self_loop:
            assigned_cycle_nodes.update(mutually_reachable)
            cycle_components.append(mutually_reachable)
    cycle_components.sort(key=lambda component: "\u0000".join(component))
    cycle_component_by_node: dict[str, int] = {}
    for index, component in enumerate(cycle_components):
        for node_id in component:
            cycle_component_by_node[node_id] = index
    cycle_edge_ids = sorted(edge["edgeId"] for edge in edges
                            if edge["from"] in cycle_component_by_node
                            and cycle_component_by_node.get(edge["from"]) == cycle_component_by_node.get(edge["to"]))

    return {
        "disposition": "CLOSED",
        "nodeIds": node_ids,
        "edgeIds": [edge["edgeId"] for edge in edges],
        "rootNodeIds": root_node_ids,
        "terminalNodeIds": terminal_node_ids,
        "reachableNodeIds": reachable_node_ids,
        "unreachableNodeIds": unreachable_node_ids,
        "traversalNodeIds": traversal_node_ids,
        "traversalEdgeIds": traversal_edge_ids,
        "reachablePairs": reachable_pairs,
        "terminalReachability": terminal_reachability,
        "cycleComponents": cycle_components,
        "cycleEdgeIds": cycle_edge_ids,
        "fixedPointPasses": max([0, *[closures[node_id][1] for node_id in node_ids]]),
        "findings": [],
    }


def canonical_json(value: Any) -> str:
    """Sorted UTF-16 keys and shortest binary64 numbers in ECMAScript notation."""
    if isinstance(value, dict):
        return "{" + ",".join(json.dumps(key, ensure_ascii=False) + ":" + canonical_json(value[key])
            for key in sorted(value, key=lambda key: key.encode("utf-16-be"))) + "}"
    if isinstance(value, list):
        return "[" + ",".join(canonical_json(item) for item in value) + "]"
    if _is_number(value):
        number = float(value)
        if number == 0:
            return "0"
        negative = "-" if number < 0 else ""
        mantissa, _, exponent = repr(abs(number)).lower().partition("e")
        position = (mantissa.index(".") if "." in mantissa else len(mantissa)) + int(exponent or "0")
        digits = mantissa.replace(".", "")
        trimmed = digits.lstrip("0")
        position -= len(digits) - len(trimmed)
        digits = trimmed.rstrip("0")
        magnitude = position - 1
        if -6 <= magnitude < 21:
            text = "0." + "0" * -position + digits if position <= 0 else digits + "0" * (position - len(digits)) if position >= len(digits) else digits[:position] + "." + digits[position:]
        else:
            text = digits[0] + ("." + digits[1:] if len(digits) > 1 else "") + "e" + ("+" if magnitude >= 0 else "") + str(magnitude)
        return negative + text
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False, allow_nan=False)


def evaluate(expression: Any, scope: dict, execution=None) -> Any:
    if execution is not None:
        execution.enter()
    try:
        result = _evaluate(expression, scope, execution)
        if execution is not None:
            execution.inspect(result)
        return result
    finally:
        if execution is not None:
            execution.depth -= 1


def _evaluate(expression: Any, scope: dict, execution) -> Any:
    if expression is None or not isinstance(expression, dict):
        return expression
    op = expression.get("op")

    def ev(value: Any, next_scope: dict | None = None) -> Any:
        return evaluate(value, scope if next_scope is None else next_scope, execution)

    if op == "document-select":
        if execution is None:
            _refuse("SEJ_PROGRAM_REQUIRED")
        return execution.select(expression["document"], ev(expression["selections"]), expression.get("stripBom") is True)
    if op == "call":
        if execution is None:
            _refuse("SEJ_PROGRAM_REQUIRED")
        return execution.call(expression["target"], ev(expression["value"]))
    if op == "refuse":
        _refuse(expression["code"])
    if op == "type":
        value = ev(expression["value"])
        return "null" if value is None else "boolean" if isinstance(value, bool) else "number" if _is_number(value) else "string" if isinstance(value, str) else "array" if isinstance(value, list) else "object"
    if op == "lookup":
        value, path = ev(expression["value"]), ev(expression["path"])
        if not isinstance(path, str):
            _refuse("OPERAND_NOT_TEXT")
        if path:
            for part in path.split("."):
                if not isinstance(value, dict) or part not in value:
                    return None
                value = value[part]
        return value
    if op == "bind-path":
        return bind_path(scope.get(expression.get("from", "input")), expression.get("path"), ev(expression["value"]))
    if op == "object-entries":
        value = ev(expression["value"])
        if not isinstance(value, dict):
            _refuse("OPERAND_NOT_OBJECT")
        return [{"key": key, "value": value[key]} for key in sorted(value, key=lambda text: text.encode("utf-16-be"))]
    if op == "object-from-entries":
        entries = ev(expression["value"])
        if not isinstance(entries, list):
            _refuse("OPERAND_NOT_ARRAY")
        result = {}
        for entry in entries:
            if not isinstance(entry, dict) or not isinstance(entry.get("key"), str) or "value" not in entry:
                _refuse("OPERAND_NOT_ENTRY")
            if entry["key"] in result:
                _refuse("DUPLICATE_OBJECT_KEY")
            result[entry["key"]] = entry["value"]
        return result
    if op == "structural-equals":
        return canonical_json(ev(expression["left"])) == canonical_json(ev(expression["right"]))
    if op == "json-canonical":
        return canonical_json(ev(expression["value"]))
    if op == "matches":
        value = ev(expression["value"])
        if not isinstance(value, str):
            _refuse("OPERAND_NOT_TEXT")
        return re.fullmatch(expression["pattern"], value, flags=re.ASCII) is not None

    if op == "literal":
        return copy.deepcopy(expression.get("value"))
    if op == "path":
        return value_at(scope.get(expression.get("from", "input")), expression.get("path", ""))
    if op == "object":
        return {key: ev(value) for key, value in expression["fields"].items()}
    if op == "array":
        return [ev(item) for item in expression["items"]]
    if op == "merge":
        values = [ev(value) for value in expression["values"]]
        for value in values:
            if value is not None and not _is_object(value):
                _refuse("OPERAND_NOT_OBJECT")
        result: dict = {}
        for value in values:
            if value is not None:
                result.update(value)
        return result
    if op in ("map", "flat-map", "filter", "find", "some", "every"):
        source = ev(expression["from"])
        if not isinstance(source, list):
            _refuse("OPERAND_NOT_ARRAY")
        variable = expression["as"]
        mapping = op in ("map", "flat-map")
        result: list = []
        for index, item in enumerate(source):
            next_scope = {**scope, variable: item, f"{variable}Index": index}
            if mapping:
                mapped = ev(expression["value"], next_scope)
                if op == "flat-map" and isinstance(mapped, list):
                    result.extend(mapped)
                else:
                    result.append(mapped)
                continue
            matched = _truthy(ev(expression["where"], next_scope))
            if op == "filter" and matched:
                result.append(item)
            elif op == "find" and matched:
                return item
            elif op == "some" and matched:
                return True
            elif op == "every" and not matched:
                return False
        if op == "some":
            return False
        if op == "every":
            return True
        if op == "find":
            return None
        return result
    if op == "includes":
        container = ev(expression["in"])
        target = ev(expression["value"])
        if isinstance(container, str):
            return target in container
        if isinstance(container, list):
            return any(_strict_equal(member, target) for member in container)
        _refuse("OPERAND_NOT_ADMITTED")
    if op == "intersects":
        left = ev(expression["left"])
        right = ev(expression["right"])
        if not isinstance(left, list) or not isinstance(right, list):
            _refuse("OPERAND_NOT_ARRAY")
        return any(any(_strict_equal(member, target) for target in right) for member in left)
    if op == "equals":
        left = ev(expression["left"])
        right = ev(expression["right"])
        if not _is_primitive(left) or not _is_primitive(right):
            _refuse("OPERAND_NOT_PRIMITIVE")
        return _strict_equal(left, right)
    if op == "length":
        value = ev(expression["value"])
        if not isinstance(value, str) and not isinstance(value, list):
            _refuse("OPERAND_NOT_MEASURABLE")
        return len(value)
    if op == "greater-than":
        left = ev(expression["left"])
        right = ev(expression["right"])
        ordered = (_is_number(left) and _is_number(right)) or (isinstance(left, str) and isinstance(right, str))
        if not ordered:
            _refuse("OPERAND_NOT_ORDERED")
        return left > right
    if op in ("add", "subtract", "multiply", "divide", "modulo"):
        return _integer_arithmetic(ev(expression["left"]), ev(expression["right"]), op)
    if op == "if":
        return ev(expression["then"]) if _truthy(ev(expression["when"])) else ev(expression["else"])
    if op == "unique":
        value = ev(expression["value"])
        for member in value:
            if not _is_primitive(member):
                _refuse("OPERAND_NOT_PRIMITIVE")
        seen: list = []
        for member in value:
            if not any(_strict_equal(prior, member) for prior in seen):
                seen.append(member)
        return seen
    if op == "object-values":
        value = ev(expression["value"])
        if not _is_object(value):
            _refuse("OPERAND_NOT_OBJECT")
        return [value[key] for key in sorted(value)]
    if op == "join":
        value = ev(expression["value"])
        rendered: list[str] = []
        for member in value:
            if member is None:
                rendered.append("")
            elif isinstance(member, bool):
                rendered.append("true" if member else "false")
            elif _is_number(member):
                rendered.append(_number_text(member))
            elif isinstance(member, str):
                rendered.append(member)
            else:
                _refuse("OPERAND_NOT_PRIMITIVE")
        separator = expression.get("separator", "")
        if execution is not None:
            units = lambda text: len(text.encode("utf-16-le")) // 2
            execution.text(sum(units(text) for text in rendered) + max(0, len(rendered) - 1) * units(separator))
        return separator.join(rendered)
    if op == "format":
        template = expression["template"]
        rendered: list[tuple[str, str]] = []
        for key, value in expression["values"].items():
            evaluated = ev(value)
            if evaluated is None:
                rendered.append((key, "null"))
            elif isinstance(evaluated, bool):
                rendered.append((key, "true" if evaluated else "false"))
            elif _is_number(evaluated):
                rendered.append((key, _number_text(evaluated)))
            elif isinstance(evaluated, str):
                rendered.append((key, evaluated))
            else:
                _refuse("OPERAND_NOT_PRIMITIVE")
        text = template
        for key, replacement in rendered:
            if execution is not None:
                units = lambda text: len(text.encode("utf-16-le")) // 2
                token = "{" + key + "}"
                execution.text(units(text) + text.count(token) * (units(replacement) - units(token)))
            text = text.replace("{" + key + "}", replacement)
        return text
    if op == "trim":
        return _coerce_text(ev(expression["value"])).strip()
    if op == "lower-case":
        return _coerce_text(ev(expression["value"])).lower()
    if op == "escape-html":
        return (_coerce_text(ev(expression["value"]))
                .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
                .replace('"', "&quot;").replace("'", "&#39;"))
    if op == "sha256":
        return hashlib.sha256(_coerce_text(ev(expression["value"])).encode("utf-8")).hexdigest()
    if op == "base64-decode-utf8":
        return base64.b64decode(_coerce_text(ev(expression["value"]))).decode("utf-8")
    if op == "json-stringify":
        return json.dumps(ev(expression["value"]), separators=(",", ":"), ensure_ascii=False)
    if op == "canonicalize":
        return canonicalize(ev(expression["value"]))
    if op == "directed-graph-closure":
        return directed_graph_closure(ev(expression["value"]))
    if op == "parse-json":
        value = ev(expression["value"])
        if value is None or not isinstance(value, str):
            _refuse("OPERAND_NOT_PRIMITIVE")
        try:
            return json.loads(value)
        except ValueError:
            _refuse("VALUE_NOT_PARSABLE")
    if op == "try-parse-json":
        value = ev(expression["value"])
        if execution is not None and not isinstance(value, str):
            return {"disposition": "NOT_PARSED", "value": None}
        if expression.get("stripBom") is True and isinstance(value, str) and value.startswith("\ufeff"):
            value = value[1:]
        if value is None:
            return {"disposition": "NOT_PARSED", "value": None}
        try:
            def invalid_constant(_):
                raise ValueError("Not JSON")
            parsed = json.loads(value, parse_constant=invalid_constant) if execution is not None else json.loads(value)
            if execution is not None:
                try:
                    execution.inspect(parsed)
                except Exception as error:
                    if getattr(error, "code", None) == "SEJ_VALUE_REJECTED":
                        return {"disposition": "NOT_PARSED", "value": None}
                    raise
            return {"disposition": "PARSED", "value": parsed}
        except ValueError:
            return {"disposition": "NOT_PARSED", "value": None}
    if op == "let":
        next_scope = dict(scope)
        for name, value in expression["bindings"].items():
            next_scope[name] = ev(value, next_scope)
        return ev(expression["value"], next_scope)
    _refuse(f"MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '{op}'")


def _main() -> None:
    payload = json.loads(sys.stdin.read())
    try:
        result = evaluate(payload["expression"], payload["scope"])
    except _Refusal as refusal:
        sys.stdout.write(json.dumps({"refused": refusal.code}, separators=(",", ":"), ensure_ascii=False))
        return
    sys.stdout.write(json.dumps({"value": result}, separators=(",", ":"), ensure_ascii=False))


if __name__ == "__main__":
    _main()
