import crypto from "node:crypto";
import { valueAt } from "./native-mechanic-primitives.mjs";

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.keys(value).sort().map((key) => [key, canonicalize(value[key])]));
}

function directedGraphClosure(value) {
  const graphInputValid = Boolean(value && typeof value === "object" && !Array.isArray(value));
  const graph = graphInputValid ? value : {};
  const declaredNodeIds = Array.isArray(graph.nodeIds) ? graph.nodeIds : [];
  const declaredEdges = Array.isArray(graph.edges) ? graph.edges : [];
  const declaredRootNodeIds = Array.isArray(graph.rootNodeIds) ? graph.rootNodeIds : [];
  const declaredTerminalNodeIds = Array.isArray(graph.terminalNodeIds) ? graph.terminalNodeIds : [];
  const findings = [];
  const findingKeys = new Set();
  const addFinding = (code, subjectId) => {
    const key = `${code}\u0000${subjectId}`;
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
  cycleComponents.sort((left, right) => lexical(left.join("\u0000"), right.join("\u0000")));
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

// Every helper below is a declared prelude statement of the evaluator module, so
// an embodied port ships the same bytes the provider executes, and the differential
// corpus exercises the shipped closure rather than a reconstruction of it.

// Absence is one value: a missing path segment, a find with no match and an
// absent literal all produce null. A target-specific second empty value, such
// as JavaScript undefined, is not portable.
function sfxValueAt(source, dottedPath) {
  return valueAt(source, dottedPath) ?? null;
}

// Empty collections are false. The declared if note already says an empty value
// is false, and every non-JavaScript target reads it that way naturally.
function sfxTruthy(value) {
  if (value === null || value === undefined || value === false) return false;
  if (typeof value === "number") return value !== 0 && !Number.isNaN(value);
  if (value === "") return false;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

// A refusal is a result. Where a declared ruling does not admit an operand, the
// evaluator throws an error carrying the neutral code; every target surfaces the
// same code however its language surfaces errors.
// `declared` marks the expression's own refuse (conformance/suites/value-graph-cell-outcome.v1.json);
// the evaluator's operand rulings stay undeclared.
function sfxNotAdmitted(code, declared = false) {
  const error = new Error(code);
  error.code = code;
  if (declared) error.declared = true;
  throw error;
}

function sfxIsPrimitive(value) {
  return value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function sfxIsObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

// Primitive values only; a non-primitive operand is not admitted. Strict
// equality of a composite is either reference identity or deep structure, and
// reference identity cannot survive a language boundary.
function sfxEquals(left, right) {
  if (!sfxIsPrimitive(left) || !sfxIsPrimitive(right)) sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  return left === right;
}

// Two numbers or two strings; anything else is not admitted. Cross-type
// comparison is defined by coercion rules that differ per target.
function sfxGreaterThan(left, right) {
  const ordered = (typeof left === "number" && typeof right === "number") || (typeof left === "string" && typeof right === "string");
  if (!ordered) sfxNotAdmitted("OPERAND_NOT_ORDERED");
  return left > right;
}

// Arrays and strings have a declared length; anything else is not admitted.
function sfxLength(value) {
  if (typeof value !== "string" && !Array.isArray(value)) sfxNotAdmitted("OPERAND_NOT_MEASURABLE");
  return value.length;
}

// Integer arithmetic is exact over the IEEE-754 safe integer domain. A result
// outside that domain is not admitted; it is never wrapped, rounded or
// saturated. Division truncates toward zero and modulo has the dividend's sign.
const sfxSafeIntegerMin = BigInt(Number.MIN_SAFE_INTEGER);
const sfxSafeIntegerMax = BigInt(Number.MAX_SAFE_INTEGER);

function sfxIntegerOperand(value) {
  if (typeof value !== "number" || !Number.isFinite(value) || !Number.isInteger(value))
    sfxNotAdmitted("OPERAND_NOT_INTEGER");
  if (!Number.isSafeInteger(value)) sfxNotAdmitted("OPERAND_NOT_SAFE_INTEGER");
  return BigInt(value);
}

function sfxIntegerResult(value) {
  if (value < sfxSafeIntegerMin || value > sfxSafeIntegerMax) sfxNotAdmitted("INTEGER_OVERFLOW");
  return Number(value);
}

function sfxIntegerArithmetic(left, right, operation) {
  const a = sfxIntegerOperand(left);
  const b = sfxIntegerOperand(right);
  switch (operation) {
    case "add": return sfxIntegerResult(a + b);
    case "subtract": return sfxIntegerResult(a - b);
    case "multiply": return sfxIntegerResult(a * b);
    case "divide":
      if (b === 0n) sfxNotAdmitted("DIVISION_BY_ZERO");
      return sfxIntegerResult(a / b);
    case "modulo":
      if (b === 0n) sfxNotAdmitted("MODULO_BY_ZERO");
      return sfxIntegerResult(a % b);
    default: throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '${operation}'`);
  }
}

// Objects and absent values only; a scalar or array operand has no declared
// merge meaning and each target would invent one.
function sfxMerge(...values) {
  for (const value of values) if (value !== null && !sfxIsObject(value)) sfxNotAdmitted("OPERAND_NOT_OBJECT");
  return Object.assign({}, ...values);
}

// Prototype-pollution segments are refused before any clone or write. The
// refusal is a result, not a value.
const sfxPrototypeSegments = new Set(["__proto__", "prototype", "constructor"]);

// Bind a value at a dotted path within a clone of the carrier. An empty path
// or empty segment is refused with PATH_NOT_DECLARED; a non-object carrier or
// intermediate is never admitted as a carrier, but a non-object intermediate is
// replaced by an object so a declared mapping always materializes its shape.
// The source carrier is never mutated.
function sfxBindPath(carrier, path, value) {
  if (typeof path !== "string") sfxNotAdmitted("OPERAND_NOT_TEXT");
  const segments = path.split(".");
  if (path === "" || segments.some((segment) => segment === "")) sfxNotAdmitted("PATH_NOT_DECLARED");
  if (segments.some((segment) => sfxPrototypeSegments.has(segment))) sfxNotAdmitted("PROTOTYPE_SEGMENT_REJECTED");
  const result = structuredClone(carrier);
  let current = result;
  for (const segment of segments.slice(0, -1)) {
    if (!sfxIsObject(current[segment])) current[segment] = {};
    current = current[segment];
  }
  current[segments[segments.length - 1]] = structuredClone(value);
  return result;
}

// Joining is text assembly: absence contributes no text, numbers and booleans
// coerce by their declared text form, and a composite has no portable text form.
function sfxJoin(value, separator, execution = null) {
  for (const member of value) if (member !== null && member !== undefined && typeof member === "object") sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  execution?.text(value.reduce((count, item) => count + (item == null ? 0 : String(item).length), 0) + Math.max(0, value.length - 1) * separator.length);
  return value.join(separator);
}

// Values coerce by the declared table: null renders as "null", booleans as
// "true"/"false", a number by its shortest exact decimal. A composite is not
// admitted. Each placeholder key is replaced once, in declared key order.
function sfxFormat(template, values, execution = null) {
  const coerced = Object.entries(values).map(([key, value]) => {
    if (value === null || value === undefined) return [key, "null"];
    if (typeof value === "boolean") return [key, value ? "true" : "false"];
    if (typeof value === "number") return [key, String(value)];
    if (typeof value === "string") return [key, value];
    sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  });
  return coerced.reduce((text, [key, value]) => {
    const token = `{${key}}`;
    execution?.text(text.length + (text.split(token).length - 1) * (value.length - token.length));
    return text.replaceAll(token, execution ? () => value : value);
  }, template);
}

// Primitive members only; de-duplicating composites requires either reference
// identity or deep structure, the same unresolvable split as equals.
function sfxUnique(value) {
  for (const member of value) if (!sfxIsPrimitive(member)) sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  return [...new Set(value)];
}

// Values enumerate in ascending lexical order of the key, as the declared
// authoringNote states, so traversal stays stable across targets.
function sfxObjectValues(value) {
  if (!sfxIsObject(value)) sfxNotAdmitted("OPERAND_NOT_OBJECT");
  return Object.keys(value).sort().map((key) => value[key]);
}

// parse-json states a parsed value as its outcome. Text that is not JSON is not
// admitted, and recovery belongs to try-parse-json, which declares a disposition.
function sfxParseJson(value) {
  if (value === null || typeof value !== "string") sfxNotAdmitted("OPERAND_NOT_PRIMITIVE");
  try { return JSON.parse(value); }
  catch { sfxNotAdmitted("VALUE_NOT_PARSABLE"); }
}

// Absence is not text to parse; it classifies as not parsed.
function sfxTryParseJson(value) {
  if (value === null || value === undefined) return { disposition: "NOT_PARSED", value: null };
  try { return { disposition: "PARSED", value: JSON.parse(value) }; }
  catch { return { disposition: "NOT_PARSED", value: null }; }
}

export function evaluateExpression(expression, scope, execution = null) {
  execution?.enter();
  try {
    const result = evaluateExpressionCore(expression, scope, execution);
    execution?.inspect(result);
    return result;
  } finally { execution?.leave(); }
}

// Explicit serialization preserves lexical order even for integer-shaped keys.
function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort()
    .map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}

function evaluateExpressionCore(expression, scope, execution) {
  if (expression === null || typeof expression !== "object" || Array.isArray(expression)) return expression;
  const evaluate = (value, nextScope = scope) => evaluateExpression(value, nextScope, execution);
  switch (expression.op) {
    case "document-select":
      if (!execution) sfxNotAdmitted('SEJ_PROGRAM_REQUIRED');
      return execution.select(expression.document, evaluate(expression.selections), expression.stripBom === true);
    case "call":
      if (!execution) sfxNotAdmitted('SEJ_PROGRAM_REQUIRED');
      return execution.call(expression.target, evaluate(expression.value));
    case "refuse": return sfxNotAdmitted(expression.code, true);
    case "type": { const value = evaluate(expression.value); return value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value; }
    case "lookup": {
      let value = evaluate(expression.value);
      const path = evaluate(expression.path);
      if (typeof path !== 'string') sfxNotAdmitted('OPERAND_NOT_TEXT');
      if (!path) return value;
      for (const part of path.split('.')) {
        if (!sfxIsObject(value) || !Object.hasOwn(value, part)) return null;
        value = value[part];
      }
      return value;
    }
    case "bind-path": {
      const carrier = scope[expression.from ?? "input"] ?? null;
      if (!sfxIsObject(carrier)) sfxNotAdmitted("OPERAND_NOT_OBJECT");
      return sfxBindPath(carrier, expression.path, evaluate(expression.value));
    }
    case "object-entries": {
      const value = evaluate(expression.value);
      if (!sfxIsObject(value)) sfxNotAdmitted('OPERAND_NOT_OBJECT');
      return Object.keys(value).sort().map(key => ({ key, value: value[key] }));
    }
    case "object-from-entries": {
      const entries = evaluate(expression.value), keys = new Set();
      if (!Array.isArray(entries)) sfxNotAdmitted('OPERAND_NOT_ARRAY');
      for (const entry of entries) {
        if (!sfxIsObject(entry) || typeof entry.key !== 'string' || !Object.hasOwn(entry, 'value')) sfxNotAdmitted('OPERAND_NOT_ENTRY');
        if (keys.has(entry.key)) sfxNotAdmitted('DUPLICATE_OBJECT_KEY');
        keys.add(entry.key);
      }
      return Object.fromEntries(entries.map(entry => [entry.key, entry.value]));
    }
    case "structural-equals": return canonicalJson(evaluate(expression.left)) === canonicalJson(evaluate(expression.right));
    case "json-canonical": return canonicalJson(evaluate(expression.value));
    case "matches": {
      const value = evaluate(expression.value);
      if (typeof value !== 'string') sfxNotAdmitted('OPERAND_NOT_TEXT');
      const match = new RegExp(expression.pattern, 'u').exec(value);
      return match !== null && match.index === 0 && match[0].length === value.length;
    }
    case "literal": return structuredClone(expression.value);
    case "path": return sfxValueAt(scope[expression.from ?? "input"], expression.path);
    case "object": return Object.fromEntries(Object.entries(expression.fields).map(([key, value]) => [key, evaluate(value) ?? null]));
    case "array": return expression.items.map((item) => evaluate(item) ?? null);
    case "merge": return sfxMerge(...expression.values.map((value) => evaluate(value)));
    case "map": return evaluate(expression.from).map((item, index) => evaluate(expression.value, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    }));
    case "flat-map": return evaluate(expression.from).flatMap((item, index) => evaluate(expression.value, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    }));
    case "filter": return evaluate(expression.from).filter((item, index) => sfxTruthy(evaluate(expression.where, {
      ...scope, [expression.as]: item, [`${expression.as}Index`]: index
    })));
    case "find": return evaluate(expression.from).find((item) => sfxTruthy(evaluate(expression.where, { ...scope, [expression.as]: item }))) ?? null;
    case "some": return evaluate(expression.from).some((item) => sfxTruthy(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "every": return evaluate(expression.from).every((item) => sfxTruthy(evaluate(expression.where, { ...scope, [expression.as]: item })));
    case "includes": return evaluate(expression.in).includes(evaluate(expression.value));
    case "intersects": {
      const right = new Set(evaluate(expression.right));
      return evaluate(expression.left).some((value) => right.has(value));
    }
    case "equals": return sfxEquals(evaluate(expression.left), evaluate(expression.right));
    case "length": return sfxLength(evaluate(expression.value));
    case "greater-than": return sfxGreaterThan(evaluate(expression.left), evaluate(expression.right));
    case "add":
    case "subtract":
    case "multiply":
    case "divide":
    case "modulo":
      return sfxIntegerArithmetic(evaluate(expression.left), evaluate(expression.right), expression.op);
    case "if": return sfxTruthy(evaluate(expression.when)) ? evaluate(expression.then) : evaluate(expression.else);
    case "unique": return sfxUnique(evaluate(expression.value));
    case "object-values": return sfxObjectValues(evaluate(expression.value));
    case "join": return sfxJoin(evaluate(expression.value), expression.separator ?? "", execution);
    case "format": return sfxFormat(expression.template, Object.fromEntries(Object.entries(expression.values).map(([key, value]) => [key, evaluate(value)])), execution);
    case "trim": return String(evaluate(expression.value)).trim();
    case "lower-case": return String(evaluate(expression.value)).toLowerCase();
    case "escape-html": return String(evaluate(expression.value))
      .replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;").replaceAll("'", "&#39;");
    case "sha256": return crypto.createHash("sha256").update(String(evaluate(expression.value))).digest("hex");
    case "base64-decode-utf8": return Buffer.from(String(evaluate(expression.value)), "base64").toString("utf8");
    case "json-stringify": return JSON.stringify(evaluate(expression.value));
    case "canonicalize": return canonicalize(evaluate(expression.value));
    case "directed-graph-closure": return directedGraphClosure(evaluate(expression.value));
    case "parse-json": return sfxParseJson(evaluate(expression.value));
    case "try-parse-json": {
      const value = evaluate(expression.value);
      if (execution && typeof value !== 'string') return { disposition: 'NOT_PARSED', value: null };
      const result = sfxTryParseJson(expression.stripBom === true && typeof value === 'string' ? value.replace(/^\uFEFF/, '') : value);
      try { execution?.inspect(result.value); }
      catch (error) { if (error.code === 'SEJ_VALUE_REJECTED') return { disposition: 'NOT_PARSED', value: null }; throw error; }
      return result;
    }
    case "let": {
      let nextScope = { ...scope };
      for (const [name, value] of Object.entries(expression.bindings)) nextScope = { ...nextScope, [name]: evaluate(value, nextScope) };
      return evaluate(expression.value, nextScope);
    }
    default: throw new Error(`MISSING_SDA_PLATFORM_CAPABILITY: transformation operation '${expression.op}'`);
  }
}
