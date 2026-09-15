import type { JsonRecord } from "../../model/consumer-workspace-facts.js";

export interface PythonEmittedExpression {
  readonly expression: string;
  readonly bindings: readonly string[];
}

function isExpression(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) && typeof (value as JsonRecord).op === "string";
}

function literal(value: unknown): string {
  if (value === null || value === undefined) return "None";
  if (value === true) return "True";
  if (value === false) return "False";
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "None";
  if (typeof value === "string") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => literal(item)).join(", ")}]`;
  if (typeof value === "object") {
    return `{${Object.entries(value as JsonRecord)
      .map(([key, item]) => `${JSON.stringify(key)}: ${literal(item)}`)
      .join(", ")}}`;
  }
  return "None";
}

function text(value: unknown, fallback: string): string {
  return typeof value === "string" ? value : fallback;
}

function emit(node: unknown, bound: ReadonlySet<string>, bindings: Set<string>): string {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return literal(node);
  if (!isExpression(node)) {
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${String((node as JsonRecord).op)}'`);
  }
  const child = (value: unknown, nextBound: ReadonlySet<string> = bound): string => emit(value, nextBound, bindings);
  const op = String(node.op);
  switch (op) {
    case "literal": return literal(node.value);
    case "path": {
      const from = typeof node.from === "string" && node.from.length > 0 ? node.from : "input";
      if (!bound.has(from)) bindings.add(from);
      return `sfx_value_at(scope.get(${literal(from)}), ${literal(text(node.path, ""))})`;
    }
    case "object": {
      const fields = node.fields;
      if (fields === null || typeof fields !== "object" || Array.isArray(fields)) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'object'`);
      }
      const entries = Object.entries(fields as JsonRecord).map(([key, value]) => `${literal(key)}: (${child(value)})`);
      return `{${entries.join(", ")}}`;
    }
    case "array": {
      const items = Array.isArray(node.items) ? node.items : [];
      return `[${items.map((item) => `(${child(item)})`).join(", ")}]`;
    }
    case "merge": {
      const values = Array.isArray(node.values) ? node.values : [];
      return `sfx_merge(${values.map((value) => child(value)).join(", ")})`;
    }
    case "map":
    case "flat-map": {
      const as = text(node.as, "item");
      const nextBound = new Set(bound);
      nextBound.add(as);
      nextBound.add(`${as}Index`);
      return `sfx_collection(${literal(op)}, ${child(node.from)}, scope, ${literal(as)}, lambda scope: ${child(node.value, nextBound)})`;
    }
    case "filter":
    case "find":
    case "some":
    case "every": {
      const as = text(node.as, "item");
      const nextBound = new Set(bound);
      nextBound.add(as);
      nextBound.add(`${as}Index`);
      return `sfx_collection(${literal(op)}, ${child(node.from)}, scope, ${literal(as)}, lambda scope: ${child(node.where, nextBound)})`;
    }
    case "includes": return `sfx_includes(${child(node.in)}, ${child(node.value)})`;
    case "intersects": return `sfx_intersects(${child(node.left)}, ${child(node.right)})`;
    case "equals": return `sfx_equals(${child(node.left)}, ${child(node.right)})`;
    case "length": return `sfx_length(${child(node.value)})`;
    case "greater-than": return `sfx_greater_than(${child(node.left)}, ${child(node.right)})`;
    case "if": return `(${child(node.then)} if sfx_truthy(${child(node.when)}) else ${child(node.else)})`;
    case "unique": return `sfx_unique(${child(node.value)})`;
    case "object-values": return `sfx_object_values(${child(node.value)})`;
    case "join": return `sfx_join(${child(node.value)}, ${literal(node.separator ?? "")})`;
    case "format": {
      const values = node.values;
      if (values === null || typeof values !== "object" || Array.isArray(values)) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'format'`);
      }
      const entries = Object.entries(values as JsonRecord).map(([key, value]) => `${literal(key)}: (${child(value)})`);
      return `sfx_format(${literal(text(node.template, ""))}, {${entries.join(", ")}})`;
    }
    case "trim": return `sfx_trim(${child(node.value)})`;
    case "lower-case": return `sfx_lower_case(${child(node.value)})`;
    case "escape-html": return `sfx_escape_html(${child(node.value)})`;
    case "sha256": return `sfx_sha256(${child(node.value)})`;
    case "base64-decode-utf8": return `sfx_base64_decode_utf8(${child(node.value)})`;
    case "json-stringify": return `sfx_json_stringify(${child(node.value)})`;
    case "canonicalize": return `sfx_canonicalize(${child(node.value)})`;
    case "directed-graph-closure": return `sfx_directed_graph_closure(${child(node.value)})`;
    case "parse-json": return `sfx_parse_json(${child(node.value)})`;
    case "try-parse-json": return `sfx_try_parse_json(${child(node.value)})`;
    case "let": {
      const declarations = node.bindings;
      if (declarations === null || typeof declarations !== "object" || Array.isArray(declarations)) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'let'`);
      }
      const steps: string[] = [];
      let nextBound = new Set(bound);
      for (const [name, value] of Object.entries(declarations as JsonRecord)) {
        steps.push(`(${literal(name)}, lambda scope: ${child(value, nextBound)})`);
        nextBound = new Set(nextBound);
        nextBound.add(name);
      }
      return `sfx_let(scope, [${steps.join(", ")}], lambda scope: ${child(node.value, nextBound)})`;
    }
    default:
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${op}'`);
  }
}

export function emitPythonExpression(ast: unknown): PythonEmittedExpression {
  const bindings = new Set<string>();
  const expression = emit(ast, new Set<string>(), bindings);
  return Object.freeze({ expression, bindings: Object.freeze([...bindings].sort()) });
}

export function pythonExpressionPrelude(): string {
  return `def sfx_refuse(code):
    raise RuntimeError(code)

def sfx_is_primitive(value):
    return value is None or isinstance(value, (str, bool, int, float))

def sfx_is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool)

def sfx_strict_equal(left, right):
    if isinstance(left, bool) or isinstance(right, bool):
        return isinstance(left, bool) and isinstance(right, bool) and left == right
    if sfx_is_number(left) and sfx_is_number(right):
        return left == right
    if type(left) is not type(right):
        return False
    return left == right

def sfx_truthy(value):
    if value is None:
        return False
    if isinstance(value, bool):
        return value
    if sfx_is_number(value):
        return value != 0
    if isinstance(value, str):
        return value != ""
    if isinstance(value, list):
        return len(value) > 0
    if isinstance(value, dict):
        return len(value) > 0
    return True

def sfx_value_at(source, dotted_path):
    if dotted_path == "":
        return source if source is not None else None
    current = source
    for segment in [part for part in dotted_path.split(".") if part]:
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

def sfx_number_text(value):
    if isinstance(value, float):
        if value == 0:
            return "0"
        return repr(value)
    return str(value)

def sfx_coerce_text(value):
    if value is None:
        return "null"
    if isinstance(value, bool):
        return "true" if value else "false"
    if sfx_is_number(value):
        return sfx_number_text(value)
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        return ",".join(sfx_coerce_text(member) for member in value)
    if isinstance(value, dict):
        return "[object Object]"
    sfx_refuse("OPERAND_NOT_PRIMITIVE")

def sfx_equals(left, right):
    if not sfx_is_primitive(left) or not sfx_is_primitive(right):
        sfx_refuse("OPERAND_NOT_PRIMITIVE")
    return sfx_strict_equal(left, right)

def sfx_greater_than(left, right):
    ordered = (sfx_is_number(left) and sfx_is_number(right)) or (isinstance(left, str) and isinstance(right, str))
    if not ordered:
        sfx_refuse("OPERAND_NOT_ORDERED")
    return left > right

def sfx_length(value):
    if not isinstance(value, str) and not isinstance(value, list):
        sfx_refuse("OPERAND_NOT_MEASURABLE")
    return len(value)

def sfx_merge(*values):
    for value in values:
        if value is not None and not isinstance(value, dict):
            sfx_refuse("OPERAND_NOT_OBJECT")
    result = {}
    for value in values:
        if value is not None:
            result.update(value)
    return result

def sfx_join(value, separator):
    rendered = []
    for member in value:
        if member is None:
            rendered.append("")
        elif isinstance(member, bool):
            rendered.append("true" if member else "false")
        elif sfx_is_number(member):
            rendered.append(sfx_number_text(member))
        elif isinstance(member, str):
            rendered.append(member)
        else:
            sfx_refuse("OPERAND_NOT_PRIMITIVE")
    return str(separator).join(rendered)

def sfx_format(template, values):
    rendered = []
    for key, evaluated in values.items():
        if evaluated is None:
            rendered.append((key, "null"))
        elif isinstance(evaluated, bool):
            rendered.append((key, "true" if evaluated else "false"))
        elif sfx_is_number(evaluated):
            rendered.append((key, sfx_number_text(evaluated)))
        elif isinstance(evaluated, str):
            rendered.append((key, evaluated))
        else:
            sfx_refuse("OPERAND_NOT_PRIMITIVE")
    text = template
    for key, replacement in rendered:
        text = text.replace("{" + key + "}", replacement)
    return text

def sfx_unique(value):
    for member in value:
        if not sfx_is_primitive(member):
            sfx_refuse("OPERAND_NOT_PRIMITIVE")
    seen = []
    for member in value:
        if not any(sfx_strict_equal(prior, member) for prior in seen):
            seen.append(member)
    return seen

def sfx_object_values(value):
    if not isinstance(value, dict):
        sfx_refuse("OPERAND_NOT_OBJECT")
    return [value[key] for key in sorted(value)]

def sfx_parse_json(value):
    if value is None or not isinstance(value, str):
        sfx_refuse("OPERAND_NOT_PRIMITIVE")
    try:
        return json.loads(value)
    except ValueError:
        sfx_refuse("VALUE_NOT_PARSABLE")

def sfx_try_parse_json(value):
    if value is None:
        return {"disposition": "NOT_PARSED", "value": None}
    try:
        return {"disposition": "PARSED", "value": json.loads(value)}
    except ValueError:
        return {"disposition": "NOT_PARSED", "value": None}

def sfx_includes(container, target):
    if isinstance(container, str):
        return target in container
    if isinstance(container, list):
        return any(sfx_strict_equal(member, target) for member in container)
    sfx_refuse("OPERAND_NOT_ADMITTED")

def sfx_intersects(left, right):
    if not isinstance(left, list) or not isinstance(right, list):
        sfx_refuse("OPERAND_NOT_ARRAY")
    return any(any(sfx_strict_equal(member, target) for target in right) for member in left)

def sfx_collection(operation, source, scope, variable, evaluate):
    if not isinstance(source, list):
        sfx_refuse("OPERAND_NOT_ARRAY")
    result = []
    for index, item in enumerate(source):
        next_scope = {**scope, variable: item, variable + "Index": index}
        if operation in ("map", "flat-map"):
            mapped = evaluate(next_scope)
            if operation == "flat-map" and isinstance(mapped, list):
                result.extend(mapped)
            else:
                result.append(mapped)
            continue
        matched = sfx_truthy(evaluate(next_scope))
        if operation == "filter" and matched:
            result.append(item)
        elif operation == "find" and matched:
            return item
        elif operation == "some" and matched:
            return True
        elif operation == "every" and not matched:
            return False
    if operation == "some":
        return False
    if operation == "every":
        return True
    if operation == "find":
        return None
    return result

def sfx_let(scope, bindings, evaluate):
    next_scope = dict(scope)
    for name, binding in bindings:
        next_scope[name] = binding(next_scope)
    return evaluate(next_scope)

def sfx_trim(value):
    return sfx_coerce_text(value).strip()

def sfx_lower_case(value):
    return sfx_coerce_text(value).lower()

def sfx_escape_html(value):
    return (sfx_coerce_text(value)
            .replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
            .replace('"', "&quot;").replace("'", "&#39;"))

def sfx_sha256(value):
    return hashlib.sha256(sfx_coerce_text(value).encode("utf-8")).hexdigest()

def sfx_base64_decode_utf8(value):
    return base64.b64decode(sfx_coerce_text(value)).decode("utf-8")

def sfx_json_stringify(value):
    return json.dumps(value, separators=(",", ":"), ensure_ascii=False)

def sfx_canonicalize(value):
    if isinstance(value, list):
        return [sfx_canonicalize(member) for member in value]
    if isinstance(value, dict):
        return {key: sfx_canonicalize(value[key]) for key in sorted(value)}
    return value

def sfx_directed_graph_closure(value):
    graph_input_valid = isinstance(value, dict)
    graph = value if graph_input_valid else {}
    declared_node_ids = graph.get("nodeIds") if isinstance(graph.get("nodeIds"), list) else []
    declared_edges = graph.get("edges") if isinstance(graph.get("edges"), list) else []
    declared_root_node_ids = graph.get("rootNodeIds") if isinstance(graph.get("rootNodeIds"), list) else []
    declared_terminal_node_ids = graph.get("terminalNodeIds") if isinstance(graph.get("terminalNodeIds"), list) else []
    findings = []
    finding_keys = set()

    def add_finding(code, subject_id):
        key = code + "\\u0000" + subject_id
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

    node_counts = {}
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

    edge_counts = {}
    edges = []
    for edge in declared_edges:
        if (not isinstance(edge, dict)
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

    def normalize_declared_nodes(values, invalid_code, invalid_identity_code):
        for node_id in values:
            if not isinstance(node_id, str) or len(node_id) == 0:
                add_finding(invalid_identity_code, str(node_id))
        normalized = []
        seen = set()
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

    adjacency = {node_id: [] for node_id in node_ids}
    for edge in edges:
        adjacency[edge["from"]].append(edge)
    for outgoing in adjacency.values():
        outgoing.sort(key=lambda edge: (edge["to"], edge["edgeId"]))

    def closure_from(start_node_id):
        reached = {start_node_id}
        frontier = [start_node_id]
        passes = 0
        while frontier:
            next_frontier = set()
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
    reachable_node_set = set()
    for root_node_id in root_node_ids:
        reachable_node_set.update(closures[root_node_id][0])
    reachable_node_ids = sorted(reachable_node_set)
    unreachable_node_ids = [node_id for node_id in node_ids if node_id not in reachable_node_set]

    traversal_node_ids = []
    traversal_edge_ids = []
    traversed_nodes = set()
    traversed_edges = set()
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

    terminal_reachability = [
        {"nodeId": node_id, "terminalNodeIds": [reached for reached in closures[node_id][0] if reached in terminal_node_set]}
        for node_id in node_ids
    ]
    assigned_cycle_nodes = set()
    cycle_components = []
    for node_id in node_ids:
        if node_id in assigned_cycle_nodes:
            continue
        mutually_reachable = [
            candidate for candidate in node_ids
            if candidate in closures[node_id][0] and node_id in closures[candidate][0]
        ]
        has_self_loop = any(edge["from"] == node_id and edge["to"] == node_id for edge in edges)
        if len(mutually_reachable) > 1 or has_self_loop:
            assigned_cycle_nodes.update(mutually_reachable)
            cycle_components.append(mutually_reachable)
    cycle_components.sort(key=lambda component: "\\u0000".join(component))
    cycle_component_by_node = {}
    for index, component in enumerate(cycle_components):
        for node_id in component:
            cycle_component_by_node[node_id] = index
    cycle_edge_ids = sorted(
        edge["edgeId"] for edge in edges
        if edge["from"] in cycle_component_by_node
        and cycle_component_by_node.get(edge["from"]) == cycle_component_by_node.get(edge["to"])
    )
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
`;
}
