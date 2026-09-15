import type { JsonRecord } from "../model/consumer-workspace-facts.js";

export interface EmittedExpression {
  readonly expression: string;
  readonly bindings: readonly string[];
}

function isExpression(value: unknown): value is JsonRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value) && typeof (value as JsonRecord).op === "string";
}

function literal(value: unknown): string {
  return JSON.stringify(value) ?? "null";
}

function emit(node: unknown, bound: ReadonlySet<string>, bindings: Set<string>): string {
  if (node === null || typeof node !== "object" || Array.isArray(node)) return literal(node);
  if (!isExpression(node)) {
    throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${String((node as JsonRecord).op)}'`);
  }
  const child = (value: unknown, nextBound: ReadonlySet<string> = bound): string => emit(value, nextBound, bindings);
  const op = String(node.op);
  switch (op) {
    case "literal": return `structuredClone(${literal(node.value)})`;
    case "path": {
      const from = typeof node.from === "string" && node.from.length > 0 ? node.from : "input";
      if (!bound.has(from)) bindings.add(from);
      return `sfxValueAt(scope[${literal(from)}], ${literal(node.path)})`;
    }
    case "object": {
      const fields = node.fields;
      if (fields === null || typeof fields !== "object" || Array.isArray(fields)) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'object'`);
      }
      const entries = Object.entries(fields as JsonRecord)
        .map(([key, value]) => `[${literal(key)}, (${child(value)} ?? null)]`);
      return `Object.fromEntries([${entries.join(", ")}])`;
    }
    case "array": {
      const items = Array.isArray(node.items) ? node.items : [];
      return `[${items.map((item) => `(${child(item)} ?? null)`).join(", ")}]`;
    }
    case "merge": {
      const values = Array.isArray(node.values) ? node.values : [];
      return `sfxMerge(${values.map((value) => child(value)).join(", ")})`;
    }
    case "map":
    case "flat-map": {
      const method = op === "map" ? "map" : "flatMap";
      const as = String(node.as);
      const nextBound = new Set(bound);
      nextBound.add(as);
      nextBound.add(`${as}Index`);
      const scope = `{ ...scope, [${literal(as)}]: item, [${literal(`${as}Index`)}]: index }`;
      return `((__source, scope) => __source.${method}((item, index) => ((scope) => ${child(node.value, nextBound)})(${scope})))((${child(node.from)}), scope)`;
    }
    case "filter": {
      const as = String(node.as);
      const nextBound = new Set(bound);
      nextBound.add(as);
      nextBound.add(`${as}Index`);
      const scope = `{ ...scope, [${literal(as)}]: item, [${literal(`${as}Index`)}]: index }`;
      return `((__source, scope) => __source.filter((item, index) => sfxTruthy(((scope) => ${child(node.where, nextBound)})(${scope}))))(${child(node.from)}, scope)`;
    }
    case "find":
    case "some":
    case "every": {
      const as = String(node.as);
      const nextBound = new Set(bound);
      nextBound.add(as);
      const scope = `{ ...scope, [${literal(as)}]: item }`;
      const call = `__source.${op}((item) => sfxTruthy(((scope) => ${child(node.where, nextBound)})(${scope})))`;
      return op === "find"
        ? `((__source, scope) => (${call} ?? null))(${child(node.from)}, scope)`
        : `((__source, scope) => ${call})(${child(node.from)}, scope)`;
    }
    case "includes": return `(${child(node.in)}).includes(${child(node.value)})`;
    case "intersects": return `sfxIntersects(${child(node.left)}, ${child(node.right)})`;
    case "equals": return `sfxEquals(${child(node.left)}, ${child(node.right)})`;
    case "length": return `sfxLength(${child(node.value)})`;
    case "greater-than": return `sfxGreaterThan(${child(node.left)}, ${child(node.right)})`;
    case "if": return `(sfxTruthy(${child(node.when)}) ? ${child(node.then)} : ${child(node.else)})`;
    case "unique": return `sfxUnique(${child(node.value)})`;
    case "object-values": return `sfxObjectValues(${child(node.value)})`;
    case "join": return `sfxJoin(${child(node.value)}, ${literal(node.separator ?? "")})`;
    case "format": {
      const values = node.values;
      if (values === null || typeof values !== "object" || Array.isArray(values)) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'format'`);
      }
      const entries = Object.entries(values as JsonRecord).map(([key, value]) => `[${literal(key)}, (${child(value)})]`);
      return `sfxFormat(${literal(node.template)}, Object.fromEntries([${entries.join(", ")}]))`;
    }
    case "trim": return `sfxTrim(${child(node.value)})`;
    case "lower-case": return `sfxLowerCase(${child(node.value)})`;
    case "escape-html": return `sfxEscapeHtml(${child(node.value)})`;
    case "sha256": return `sfxSha256(${child(node.value)})`;
    case "base64-decode-utf8": return `sfxBase64DecodeUtf8(${child(node.value)})`;
    case "json-stringify": return `sfxJsonStringify(${child(node.value)})`;
    case "canonicalize": return `sfxCanonicalize(${child(node.value)})`;
    case "directed-graph-closure": return `sfxDirectedGraphClosure(${child(node.value)})`;
    case "parse-json": return `sfxParseJson(${child(node.value)})`;
    case "try-parse-json": return `sfxTryParseJson(${child(node.value)})`;
    case "let": {
      const declarations = node.bindings;
      if (declarations === null || typeof declarations !== "object" || Array.isArray(declarations)) {
        throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: 'let'`);
      }
      const steps: string[] = [];
      let nextBound = new Set(bound);
      for (const [name, value] of Object.entries(declarations as JsonRecord)) {
        const scope = `{ ...scope, [${literal(name)}]: (${child(value, nextBound)}) }`;
        steps.push(`scope = ${scope};`);
        nextBound = new Set(nextBound);
        nextBound.add(name);
      }
      return `((scope) => { ${steps.join(" ")} return ${child(node.value, nextBound)}; })(scope)`;
    }
    default:
      throw new Error(`CAPABILITY_PROJECTION_MECHANIC_UNRESOLVED: '${op}'`);
  }
}

export function emitExpression(ast: unknown): EmittedExpression {
  const bindings = new Set<string>();
  const expression = emit(ast, new Set<string>(), bindings);
  return Object.freeze({ expression, bindings: Object.freeze([...bindings].sort()) });
}

export function expressionPrelude(): string {
  return `function sfxValueAt(source, dottedPath) {
  return valueAt(source, dottedPath) ?? null;
}
function sfxTruthy(value) {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  if (value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}
function sfxNotAdmitted(code) {
  const error = new Error(code);
  error.code = code;
  throw error;
}
function sfxIsPrimitive(value) {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}
function sfxIsObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}
function sfxEquals(left, right) {
  if (!sfxIsPrimitive(left) || !sfxIsPrimitive(right)) sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  return left === right;
}
function sfxGreaterThan(left, right) {
  const ordered = (typeof left === "number" && typeof right === "number") || (typeof left === "string" && typeof right === "string");
  if (!ordered) sfxNotAdmitted("OPERAND_NOT_ORDERED");
  return left > right;
}
function sfxLength(value) {
  if (typeof value !== "string" && !Array.isArray(value)) sfxNotAdmitted("OPERAND_NOT_MEASURABLE");
  return value.length;
}
function sfxMerge(...values) {
  for (const value of values) if (value !== null && !sfxIsObject(value)) sfxNotAdmitted("OPERAND_NOT_OBJECT");
  return Object.assign({}, ...values);
}
function sfxJoin(value, separator) {
  for (const member of value) if (member !== null && member !== undefined && typeof member === "object") sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  return value.join(separator);
}
function sfxFormat(template, values) {
  const coerced = Object.entries(values).map(([key, value]) => {
    if (value === null || value === undefined) return [key, "null"];
    if (typeof value === "boolean") return [key, value ? "true" : "false"];
    if (typeof value === "number") return [key, String(value)];
    if (typeof value === "string") return [key, value];
    sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  });
  return coerced.reduce((text, [key, value]) => text.replaceAll("{" + key + "}", value), template);
}
function sfxUnique(value) {
  for (const member of value) if (!sfxIsPrimitive(member)) sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  return [...new Set(value)];
}
function sfxObjectValues(value) {
  if (!sfxIsObject(value)) sfxNotAdmitted("OPERAND_NOT_OBJECT");
  return Object.keys(value).sort().map((key) => value[key]);
}
function sfxParseJson(value) {
  if (value === null || typeof value !== "string") sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  try { return JSON.parse(value); }
  catch { sfxNotAdmitted("VALUE_NOT_PARSABLE"); }
}
function sfxTryParseJson(value) {
  if (value === null || value === undefined) return { disposition: "NOT_PARSED", value: null };
  try { return { disposition: "PARSED", value: JSON.parse(value) }; }
  catch { return { disposition: "NOT_PARSED", value: null }; }
}
function sfxIntersects(left, right) {
  const members = new Set(right);
  return left.some((value) => members.has(value));
}
function sfxTrim(value) {
  return String(value).trim();
}
function sfxLowerCase(value) {
  return String(value).toLowerCase();
}
function sfxEscapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
}
function sfxSha256(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}
function sfxBase64DecodeUtf8(value) {
  return Buffer.from(String(value), "base64").toString("utf8");
}
function sfxJsonStringify(value) {
  return JSON.stringify(value);
}
function sfxCanonicalize(value) {
  if (Array.isArray(value)) return value.map(sfxCanonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, sfxCanonicalize(value[key])]));
}
function sfxDirectedGraphClosure(value) {
  const graphInputValid = Boolean(value && typeof value === "object" && !Array.isArray(value));
  const graph = graphInputValid ? value : {};
  const declaredNodeIds = Array.isArray(graph.nodeIds) ? graph.nodeIds : [];
  const declaredEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const declaredRootNodeIds = Array.isArray(graph.rootNodeIds) ? graph.rootNodeIds : [];
  const declaredTerminalNodeIds = Array.isArray(graph.terminalNodeIds) ? graph.terminalNodeIds : [];
  const findings = [];
  const findingKeys = new Set();
  const addFinding = (code, subjectId) => {
    const key = code + "\\u0000" + subjectId;
    if (findingKeys.has(key)) return;
    findingKeys.add(key);
    findings.push({ code, subjectId });
  };
  const lexical = (left, right) => left < right ? -1 : left > right ? 1 : 0;
  if (!graphInputValid) addFinding("GRAPH_INPUT_INVALID", "input");
  if (!Array.isArray(graph.nodeIds)) addFinding("GRAPH_NODE_IDS_REQUIRED", "nodeIds");
  if (!Array.isArray(graph.edges)) addFinding("GRAPH_EDGES_REQUIRED", "edges");
  if (!Array.isArray(graph.rootNodeIds)) addFinding("GRAPH_ROOT_NODE_IDS_REQUIRED", "rootNodeIds");
  if (!Array.isArray(graph.terminalNodeIds)) addFinding("GRAPH_TERMINAL_NODE_IDS_REQUIRED", "terminalNodeIds");
  const nodeCounts = new Map();
  for (const nodeId of declaredNodeIds) {
    if (typeof nodeId !== "string" || nodeId.length === 0) {
      addFinding("GRAPH_NODE_ID_INVALID", String(nodeId));
      continue;
    }
    nodeCounts.set(nodeId, (nodeCounts.get(nodeId) ?? 0) + 1);
  }
  for (const [nodeId, count] of nodeCounts) {
    if (count > 1) addFinding("GRAPH_NODE_ID_DUPLICATE", nodeId);
  }
  const nodeIds = [...nodeCounts.keys()].sort(lexical);
  const nodeSet = new Set(nodeIds);
  const edgeCounts = new Map();
  const edges = [];
  for (const edge of declaredEdges) {
    if (!edge || typeof edge !== "object" || Array.isArray(edge)
      || typeof edge.edgeId !== "string" || edge.edgeId.length === 0
      || typeof edge.from !== "string" || edge.from.length === 0
      || typeof edge.to !== "string" || edge.to.length === 0) {
      addFinding("GRAPH_EDGE_INVALID", String(edge?.edgeId ?? ""));
      continue;
    }
    edgeCounts.set(edge.edgeId, (edgeCounts.get(edge.edgeId) ?? 0) + 1);
    edges.push({ edgeId: edge.edgeId, from: edge.from, to: edge.to });
  }
  for (const [edgeId, count] of edgeCounts) {
    if (count > 1) addFinding("GRAPH_EDGE_ID_DUPLICATE", edgeId);
  }
  edges.sort((left, right) => lexical(left.edgeId, right.edgeId)
    || lexical(left.from, right.from) || lexical(left.to, right.to));
  for (const edge of edges) {
    if (!nodeSet.has(edge.from)) addFinding("GRAPH_EDGE_SOURCE_UNRESOLVED", edge.edgeId);
    if (!nodeSet.has(edge.to)) addFinding("GRAPH_EDGE_TARGET_UNRESOLVED", edge.edgeId);
  }
  const normalizeDeclaredNodes = (values, invalidCode, invalidIdentityCode) => {
    for (const nodeId of values) {
      if (typeof nodeId !== "string" || nodeId.length === 0) addFinding(invalidIdentityCode, String(nodeId));
    }
    const normalized = [...new Set(values.filter((nodeId) => typeof nodeId === "string" && nodeId.length > 0))].sort(lexical);
    for (const nodeId of normalized) if (!nodeSet.has(nodeId)) addFinding(invalidCode, nodeId);
    return normalized.filter((nodeId) => nodeSet.has(nodeId));
  };
  const rootNodeIds = normalizeDeclaredNodes(declaredRootNodeIds, "GRAPH_ROOT_NODE_UNRESOLVED", "GRAPH_ROOT_NODE_ID_INVALID");
  const terminalNodeIds = normalizeDeclaredNodes(declaredTerminalNodeIds, "GRAPH_TERMINAL_NODE_UNRESOLVED", "GRAPH_TERMINAL_NODE_ID_INVALID");
  const terminalNodeSet = new Set(terminalNodeIds);
  findings.sort((left, right) => lexical(left.code, right.code) || lexical(left.subjectId, right.subjectId));
  if (findings.length > 0) {
    return {
      disposition: "REJECTED",
      nodeIds,
      edgeIds: [...new Set(edges.map((edge) => edge.edgeId))].sort(lexical),
      rootNodeIds,
      terminalNodeIds,
      reachableNodeIds: [],
      unreachableNodeIds: nodeIds,
      traversalNodeIds: [],
      traversalEdgeIds: [],
      reachablePairs: [],
      terminalReachability: [],
      cycleComponents: [],
      cycleEdgeIds: [],
      fixedPointPasses: 0,
      findings
    };
  }
  const adjacency = new Map(nodeIds.map((nodeId) => [nodeId, []]));
  for (const edge of edges) adjacency.get(edge.from).push(edge);
  for (const outgoing of adjacency.values()) outgoing.sort((left, right) => lexical(left.to, right.to) || lexical(left.edgeId, right.edgeId));
  const closureFrom = (startNodeId) => {
    const reached = new Set([startNodeId]);
    let frontier = [startNodeId];
    let passes = 0;
    while (frontier.length > 0) {
      const next = new Set();
      for (const nodeId of frontier.sort(lexical)) {
        for (const edge of adjacency.get(nodeId)) {
          if (!reached.has(edge.to)) {
            reached.add(edge.to);
            next.add(edge.to);
          }
        }
      }
      frontier = [...next];
      passes += 1;
    }
    return { reached: [...reached].sort(lexical), passes };
  };
  const closures = new Map(nodeIds.map((nodeId) => [nodeId, closureFrom(nodeId)]));
  const reachablePairs = nodeIds.flatMap((from) => closures.get(from).reached.map((to) => ({ from, to })));
  const reachableNodeSet = new Set(rootNodeIds.flatMap((rootNodeId) => closures.get(rootNodeId).reached));
  const reachableNodeIds = [...reachableNodeSet].sort(lexical);
  const unreachableNodeIds = nodeIds.filter((nodeId) => !reachableNodeSet.has(nodeId));
  const traversalNodeIds = [];
  const traversalEdgeIds = [];
  const traversedNodes = new Set();
  const traversedEdges = new Set();
  let frontier = [...rootNodeIds];
  while (frontier.length > 0) {
    const nodeId = frontier.shift();
    if (traversedNodes.has(nodeId)) continue;
    traversedNodes.add(nodeId);
    traversalNodeIds.push(nodeId);
    for (const edge of adjacency.get(nodeId)) {
      if (!traversedEdges.has(edge.edgeId)) {
        traversedEdges.add(edge.edgeId);
        traversalEdgeIds.push(edge.edgeId);
      }
      if (!traversedNodes.has(edge.to)) frontier.push(edge.to);
    }
    frontier.sort(lexical);
  }
  const terminalReachability = nodeIds.map((nodeId) => ({
    nodeId,
    terminalNodeIds: closures.get(nodeId).reached.filter((reachableNodeId) => terminalNodeSet.has(reachableNodeId))
  }));
  const assignedCycleNodes = new Set();
  const cycleComponents = [];
  for (const nodeId of nodeIds) {
    if (assignedCycleNodes.has(nodeId)) continue;
    const mutuallyReachable = nodeIds.filter((candidateNodeId) =>
      closures.get(nodeId).reached.includes(candidateNodeId)
      && closures.get(candidateNodeId).reached.includes(nodeId));
    const hasSelfLoop = edges.some((edge) => edge.from === nodeId && edge.to === nodeId);
    if (mutuallyReachable.length > 1 || hasSelfLoop) {
      for (const member of mutuallyReachable) assignedCycleNodes.add(member);
      cycleComponents.push(mutuallyReachable);
    }
  }
  cycleComponents.sort((left, right) => lexical(left.join("\\u0000"), right.join("\\u0000")));
  const cycleComponentByNode = new Map(cycleComponents.flatMap((component, index) => component.map((nodeId) => [nodeId, index])));
  const cycleEdgeIds = edges
    .filter((edge) => cycleComponentByNode.has(edge.from)
      && cycleComponentByNode.get(edge.from) === cycleComponentByNode.get(edge.to))
    .map((edge) => edge.edgeId)
    .sort(lexical);
  return {
    disposition: "CLOSED",
    nodeIds,
    edgeIds: edges.map((edge) => edge.edgeId),
    rootNodeIds,
    terminalNodeIds,
    reachableNodeIds,
    unreachableNodeIds,
    traversalNodeIds,
    traversalEdgeIds,
    reachablePairs,
    terminalReachability,
    cycleComponents,
    cycleEdgeIds,
    fixedPointPasses: Math.max(0, ...[...closures.values()].map((closure) => closure.passes)),
    findings: []
  };
}
`;
}
