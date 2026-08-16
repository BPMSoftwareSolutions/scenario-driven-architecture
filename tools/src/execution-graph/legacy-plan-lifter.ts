import { sha256 } from "./canonical-json.js";
import type { ExecutionCell, ExecutionEdge, JsonObject, JsonValue, SemanticExecutionGraph } from "./model.js";
import { normalizeGraph } from "./normalizer.js";
import { SemanticExecutionGraphValidator } from "./validator.js";

function object(value: JsonValue | undefined, label: string): JsonObject {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error(`LEGACY_PLAN_INVALID_${label}`);
  return value;
}

function array(value: JsonValue | undefined, label: string): readonly JsonValue[] {
  if (!Array.isArray(value)) throw new Error(`LEGACY_PLAN_INVALID_${label}`);
  return value;
}

function text(value: JsonValue | undefined, label: string): string {
  if (typeof value !== "string" || value.length === 0) throw new Error(`LEGACY_PLAN_INVALID_${label}`);
  return value;
}

export interface LiftedLegacyPlan {
  readonly graph: SemanticExecutionGraph;
  readonly sourceMap: Readonly<Record<string, readonly string[]>>;
  readonly compatibilityDisposition: "LIFTED_LINEAR_PLAN";
}

export function liftLegacyLinearPlan(plan: JsonObject): LiftedLegacyPlan {
  const planType = text(plan.executionEmbodimentPlanType, "TYPE");
  if (planType !== "consumer-execution-embodiment-plan.v1" && planType !== "consumer-execution-embodiment-plan.v2") throw new Error("LEGACY_PLAN_LIFTER_UNSUPPORTED_TYPE");
  const capabilityId = text(plan.capabilityId, "CAPABILITY_ID");
  const rootNodeId = text(plan.rootNodeId, "ROOT_NODE_ID");
  const nodes = array(plan.nodes, "NODES").map((value) => object(value, "NODE"));
  const cells: ExecutionCell[] = [];
  const edges: ExecutionEdge[] = [];
  const decompositions: SemanticExecutionGraph["decompositions"][number][] = [];
  const slots: SemanticExecutionGraph["requiredProviderSlots"][number][] = [];
  const sourceMap: Record<string, readonly string[]> = {};
  const digest = sha256(plan);
  for (const [nodeIndex, node] of nodes.entries()) {
    const nodeId = text(node.nodeId, "NODE_ID");
    const scenario = object(node.scenario, "SCENARIO");
    const input = object(scenario.input, "INPUT");
    const outcome = object(scenario.outcome, "OUTCOME");
    const scenarioCellId = `cell:scenario:${nodeId}`;
    const pointer = `plan#/nodes/${nodeIndex}`;
    cells.push(Object.freeze({
      cellId: scenarioCellId,
      semanticAddress: `${capabilityId}/legacy/${nodeId}`,
      altitude: "scenario",
      parentCellId: null,
      input: Object.freeze({ portId: `${scenarioCellId}:input`, contractId: text(object(input.contract, "INPUT_CONTRACT").contractId, "INPUT_CONTRACT_ID") }),
      execution: Object.freeze({ kind: "scenario", authorityId: text(object(scenario.event, "EVENT").executionAuthorityId, "AUTHORITY_ID"), authorityDigest: digest, protocolRef: "cell-execution-protocol.v1" }),
      outcome: Object.freeze({ portId: `${scenarioCellId}:outcome`, contractId: text(object(outcome.contract, "OUTCOME_CONTRACT").contractId, "OUTCOME_CONTRACT_ID"), variants: Object.freeze([node.transition === null ? "TERMINAL" : "SUCCESS"]) }),
      sourcePointers: Object.freeze([pointer]), sourceAuthorityDigests: Object.freeze([digest]),
      ...(node.transition === null ? { terminal: true } : {})
    }));
    sourceMap[scenarioCellId] = Object.freeze([pointer]);
    const operations = array(node.operations, "OPERATIONS").map((value) => object(value, "OPERATION"));
    if (operations.length === 0) throw new Error(`LEGACY_PLAN_LIFTER_AMBIGUOUS_EMPTY_NODE: '${nodeId}'.`);
    const operationIds: string[] = [];
    for (const [operationIndex, operation] of operations.entries()) {
      const kind = typeof operation.kind === "string" ? operation.kind : "invoke-port";
      if (!new Set(["invoke-port", "invoke-scenario", "project-state"]).has(kind)) throw new Error(`LEGACY_PLAN_LIFTER_UNREPRESENTABLE_OPERATION: '${kind}'.`);
      const operationId = text(operation.operationId, "OPERATION_ID");
      const cellId = `cell:mechanic:${operationId}`;
      const slotId = `slot:${cellId}`;
      operationIds.push(cellId);
      cells.push(Object.freeze({
        cellId, semanticAddress: `${capabilityId}/legacy/${nodeId}/${operationId}`, altitude: "mechanic", parentCellId: scenarioCellId,
        input: Object.freeze({ portId: `${cellId}:input`, contractId: operationIndex === 0 ? text(object(input.contract, "INPUT_CONTRACT").contractId, "INPUT_CONTRACT_ID") : "semantic-value.v1" }),
        execution: Object.freeze({ kind: "mechanic", authorityId: `legacy:${kind}`, authorityDigest: sha256(operation), protocolRef: "cell-execution-protocol.v1", providerSlotId: slotId, configuration: operation }),
        outcome: Object.freeze({ portId: `${cellId}:outcome`, contractId: operationIndex === operations.length - 1 ? text(object(outcome.contract, "OUTCOME_CONTRACT").contractId, "OUTCOME_CONTRACT_ID") : "semantic-value.v1", variants: Object.freeze(["SUCCESS"]) }),
        sourcePointers: Object.freeze([`${pointer}/operations/${operationIndex}`]), sourceAuthorityDigests: Object.freeze([digest])
      }));
      slots.push(Object.freeze({ slotId, cellId, mechanicId: `legacy-${kind}`, profileConstraints: Object.freeze(["compatibility-only"]) }));
      if (operationIndex > 0) edges.push(sequenceEdge(`edge:legacy:${nodeId}:${operationIndex}`, cells.find((cell) => cell.cellId === operationIds[operationIndex - 1])!, cells.at(-1)!, digest, pointer));
    }
    const last = cells.find((cell) => cell.cellId === operationIds.at(-1))!;
    edges.push(Object.freeze({ edgeId: `edge:return:${nodeId}`, kind: "return", from: Object.freeze({ cellId: last.cellId, portId: last.outcome.portId }), to: Object.freeze({ cellId: scenarioCellId, portId: `${scenarioCellId}:outcome` }), edgeContractId: last.outcome.contractId, authorityDigest: digest, sourcePointers: Object.freeze([pointer]) }));
    decompositions.push(Object.freeze({ parentCellId: scenarioCellId, entryCellIds: Object.freeze([operationIds[0]!]), exitCellIds: Object.freeze([operationIds.at(-1)!]), returnBindingAuthorityId: `binding:return:${nodeId}` }));
  }
  for (const [nodeIndex, node] of nodes.entries()) {
    if (node.transition === null) continue;
    const transition = object(node.transition, "TRANSITION");
    const from = cells.find((cell) => cell.cellId === `cell:scenario:${text(node.nodeId, "NODE_ID")}`)!;
    const to = cells.find((cell) => cell.cellId === `cell:scenario:${text(transition.nextNodeId, "NEXT_NODE_ID")}`);
    if (!to) throw new Error(`LEGACY_PLAN_LIFTER_MISSING_NEXT_NODE: '${String(transition.nextNodeId)}'.`);
    edges.push(sequenceEdge(`edge:legacy-transition:${nodeIndex}`, from, to, digest, `plan#/nodes/${nodeIndex}/transition`));
  }
  const graph = normalizeGraph(Object.freeze({
    graphType: "sda-semantic-execution-graph.v1", graphId: `graph:${capabilityId}`, graphVersion: "1.0.0", rootCellId: `cell:scenario:${rootNodeId}`,
    authority: Object.freeze({ capabilityId, authorityDigest: digest, sourceRefs: Object.freeze(["legacy-consumer-execution-plan"]) }),
    cells: Object.freeze(cells), edges: Object.freeze(edges), decompositions: Object.freeze(decompositions), edgeGroups: Object.freeze([]), recurrenceAuthorities: Object.freeze([]), requiredProviderSlots: Object.freeze(slots)
  }));
  const admission = new SemanticExecutionGraphValidator().validate(graph);
  if (admission.disposition !== "ADMITTED") throw new Error(`LEGACY_PLAN_LIFTER_REJECTED: ${JSON.stringify(admission.findings)}`);
  return Object.freeze({ graph, sourceMap: Object.freeze(sourceMap), compatibilityDisposition: "LIFTED_LINEAR_PLAN" });
}

function sequenceEdge(edgeId: string, from: ExecutionCell, to: ExecutionCell, digest: string, pointer: string): ExecutionEdge {
  return Object.freeze({ edgeId, kind: "sequence", from: Object.freeze({ cellId: from.cellId, portId: from.outcome.portId }), to: Object.freeze({ cellId: to.cellId, portId: to.input.portId }), edgeContractId: to.input.contractId, authorityDigest: digest, sourcePointers: Object.freeze([pointer]), ...(from.outcome.contractId !== to.input.contractId ? { bindingAuthorityId: `binding:${edgeId}` } : {}) });
}
