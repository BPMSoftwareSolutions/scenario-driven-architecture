import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  BoundCapabilityExecution,
  CellAltitude,
  CompiledOperation,
  ExecutionPattern,
  ExecutionPatternCatalog,
  ExecutionPatternDecision,
  PatternRegistration
} from "../../projection/model/execution-pattern.js";
import type { ConsumerProjectionTarget, JsonRecord } from "../model/consumer-workspace-facts.js";
import { MechanicRegistry } from "./mechanic-registry.js";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../../..");
const SCENARIO_CELL_PREFIX = "cell:scenario:";
const TRANSFORMATION_AUTHORITY = "operation:sda-authority-transformation-port.v1";
const EFFECT_PORT_AUTHORITIES = new Set([
  "operation:sda-external-credential-reference-binding-port.v1",
  "operation:sda-governed-http-exchange-port.v1"
]);
const EFFECT_PORT_MECHANICS = new Set([
  "sda-external-credential-reference-binding-port.v1",
  "sda-governed-http-exchange-port.v1"
]);
const ALTITUDES = new Set<string>(["scenario", "mechanic", "provider", "physical"]);
const GROUP_PATTERN_TYPES = new Set(["selection", "broadcast", "join", "recurrence", "failure", "cancellation"]);

function patternSegments(patternType: string): readonly string[] {
  return patternType.split(/[^a-zA-Z0-9]+/).filter((segment) => segment.length > 0);
}

function derivedCodegenExport(target: ConsumerProjectionTarget, patternType: string): string {
  const segments = patternSegments(patternType);
  if (target === "python") return `codegen_${segments.map((segment) => segment.toLowerCase()).join("_")}`;
  const pascal = segments.map((segment) => segment[0]!.toUpperCase() + segment.slice(1).toLowerCase()).join("");
  return target === "node" ? `codegen${pascal}` : `Emit${pascal}`;
}

/**
 * The registered codegen resolver for one pattern type, located through the
 * target's mechanic registry. A missing registration, module, or codegen export
 * is a hard refusal: the caller must never fall back to the runtime resolver.
 */
export function resolveCodegenPatternRegistration(
  repositoryRoot: string,
  registry: {
    readonly providerModuleRoot: string;
    readonly executionPatternRegistrations: readonly PatternRegistration[];
  },
  target: ConsumerProjectionTarget,
  patternType: string
): PatternRegistration {
  const rows = registry.executionPatternRegistrations.filter((row) => row.patternType === patternType);
  const registration = rows.find((row) => row.mode === "codegen") ?? rows[0];
  if (registration === undefined) {
    throw new Error(`CAPABILITY_PROJECTION_PATTERN_CODEGEN_UNRESOLVED: '${patternType}'`);
  }
  const modulePath = path.join(repositoryRoot, registry.providerModuleRoot, registration.providerModule);
  if (!fs.existsSync(modulePath)) {
    throw new Error(`CAPABILITY_PROJECTION_PATTERN_CODEGEN_UNRESOLVED: '${patternType}'`);
  }
  const exportName = registration.mode === "codegen" ? registration.providerExport : derivedCodegenExport(target, patternType);
  const source = fs.readFileSync(modulePath, "utf8");
  const declared = target === "python"
    ? new RegExp(`(?:^|\\n)\\s*(?:def\\s+)?${exportName}\\s*(?:=|\\()`).test(source)
    : new RegExp(`\\b${exportName}\\b`).test(source);
  if (!declared) {
    throw new Error(`CAPABILITY_PROJECTION_PATTERN_CODEGEN_UNRESOLVED: '${patternType}'`);
  }
  return registration;
}

// The transition-v2 claim is separate from the executable topology kind, so routes
// carry the canonical mapping: sequence->narrowing, selection->expanding,
// broadcast->expanding, join->converging, recurrence->recurring,
// return/failure/cancellation->terminating; every other kind is preserving.
const SEMANTIC_PROGRESS: Readonly<Record<string, string>> = Object.freeze({
  sequence: "narrowing",
  selection: "expanding",
  broadcast: "expanding",
  join: "converging",
  recurrence: "recurring",
  return: "terminating",
  failure: "terminating",
  cancellation: "terminating"
});

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`CAPABILITY_PATTERN_BINDER_INVALID_${label}`);
  }
  return value as JsonRecord;
}

function optionalRecord(value: unknown): JsonRecord | undefined {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonRecord) : undefined;
}

function records(value: unknown, label: string): readonly JsonRecord[] {
  if (!Array.isArray(value)) throw new Error(`CAPABILITY_PATTERN_BINDER_INVALID_${label}`);
  return value.map((item) => record(item, label));
}

function optionalRecords(value: unknown): readonly JsonRecord[] {
  if (!Array.isArray(value)) return [];
  return value.map((item) => optionalRecord(item)).filter((item): item is JsonRecord => item !== undefined);
}

function text(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0) {
    throw new Error(`CAPABILITY_PATTERN_BINDER_INVALID_${label}`);
  }
  return value;
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function strings(value: unknown): readonly string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
}

export function carrierCellRef(value: string): string {
  return semanticId(value);
}

function semanticId(value: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9._:-]+/g, ".")
    .replace(/^[._:-]+/, "")
    .replace(/[._:-]+$/, "");
  return (normalized.length > 0 ? normalized : "value").slice(0, 200);
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sorted(values: readonly string[]): readonly string[] {
  return [...new Set(values)].sort(compare);
}

function data(contractId: string): JsonRecord {
  return Object.freeze({ dataType: semanticId(contractId) });
}

function decision(field: string, values?: readonly unknown[], fallback?: unknown): ExecutionPatternDecision {
  return Object.freeze({
    field,
    ...(values !== undefined ? { values: Object.freeze([...values]) } : {}),
    ...(fallback !== undefined ? { default: fallback } : {})
  });
}

function byField(left: ExecutionPatternDecision, right: ExecutionPatternDecision): number {
  return compare(left.field, right.field);
}

function progressOf(kind: string): string {
  return SEMANTIC_PROGRESS[kind] ?? "preserving";
}

function edgeProgress(edge: JsonRecord): string {
  return progressOf(text(edge.kind, "EDGE_KIND"));
}

function groupIdByEdge(edgeGroups: readonly JsonRecord[]): ReadonlyMap<string, string> {
  const byEdge = new Map<string, string>();
  for (const group of edgeGroups) {
    const groupId = optionalText(group.groupId);
    if (groupId === undefined) continue;
    for (const edgeId of strings(group.edgeIds)) {
      if (!byEdge.has(edgeId)) byEdge.set(edgeId, groupId);
    }
  }
  return byEdge;
}

function edgeRouteTopology(edge: JsonRecord, groupIdByEdgeId: ReadonlyMap<string, string>): JsonRecord {
  const groupId = optionalText(edge.groupId) ?? groupIdByEdgeId.get(text(edge.edgeId, "EDGE_ID"));
  const joinSlotId = optionalText(edge.joinSlotId);
  const selectsVariant = optionalText(edge.selectsVariant);
  const bindingAuthorityId = optionalText(edge.bindingAuthorityId);
  return Object.freeze({
    edgeKind: text(edge.kind, "EDGE_KIND"),
    ...(groupId !== undefined ? { groupId: semanticId(groupId) } : {}),
    ...(joinSlotId !== undefined ? { joinSlotId: semanticId(joinSlotId) } : {}),
    ...(selectsVariant !== undefined ? { selectsVariant: semanticId(selectsVariant) } : {}),
    ...(bindingAuthorityId !== undefined ? { bindingAuthorityId: semanticId(bindingAuthorityId) } : {})
  });
}

function edgeFrom(edge: JsonRecord): string {
  return text(record(edge.from, "EDGE_FROM").cellId, "FROM_CELL_ID");
}

function edgeTo(edge: JsonRecord): string {
  return text(record(edge.to, "EDGE_TO").cellId, "TO_CELL_ID");
}

function localRoute(edge: JsonRecord, view: GraphView): JsonRecord {
  return Object.freeze({
    fromCellId: cellRef(edgeFrom(edge)),
    toCellId: cellRef(edgeTo(edge)),
    product: semanticId(text(edge.edgeContractId, "EDGE_CONTRACT_ID")),
    semanticProgress: edgeProgress(edge),
    ...edgeRouteTopology(edge, view.groupIdByEdgeId)
  });
}

function compareRoutes(left: JsonRecord, right: JsonRecord): number {
  return compare(
    `${text(left.fromCellId, "FROM_CELL_ID")}\u0000${text(left.toCellId, "TO_CELL_ID")}`,
    `${text(right.fromCellId, "FROM_CELL_ID")}\u0000${text(right.toCellId, "TO_CELL_ID")}`
  );
}

interface GraphView {
  readonly capabilityId: string;
  readonly cells: readonly JsonRecord[];
  readonly edges: readonly JsonRecord[];
  readonly decompositions: readonly JsonRecord[];
  readonly edgeGroups: readonly JsonRecord[];
  readonly recurrenceAuthorities: readonly JsonRecord[];
  readonly requiredProviderSlots: readonly JsonRecord[];
  readonly groupIdByEdgeId: ReadonlyMap<string, string>;
}

function graphView(graph: JsonRecord): GraphView {
  const canonical = optionalRecord(graph.canonicalGraph) ?? graph;
  const authority = optionalRecord(canonical.authority);
  const edgeGroups = optionalRecords(canonical.edgeGroups);
  return Object.freeze({
    capabilityId: semanticId(text(
      authority?.capabilityId ?? canonical.capabilityId ?? graph.capabilityId,
      "CAPABILITY_ID"
    )),
    cells: records(canonical.cells, "CELLS"),
    edges: optionalRecords(canonical.edges),
    decompositions: optionalRecords(canonical.decompositions),
    edgeGroups,
    recurrenceAuthorities: optionalRecords(canonical.recurrenceAuthorities),
    requiredProviderSlots: optionalRecords(canonical.requiredProviderSlots),
    groupIdByEdgeId: groupIdByEdge(edgeGroups)
  });
}

function cellIdOf(cell: JsonRecord): string {
  return text(cell.cellId, "CELL_ID");
}

function cellRef(cellId: string): string {
  return semanticId(cellId);
}

function executionOf(cell: JsonRecord): JsonRecord {
  return record(cell.execution, "EXECUTION");
}

function altitudeOf(cell: JsonRecord): CellAltitude {
  const altitude = text(cell.altitude, "ALTITUDE");
  if (!ALTITUDES.has(altitude)) throw new Error(`CAPABILITY_PATTERN_BINDER_INVALID_ALTITUDE: '${altitude}'`);
  return altitude as CellAltitude;
}

function inputContractId(cell: JsonRecord | undefined): string {
  if (!cell) throw new Error("CAPABILITY_PATTERN_BINDER_INVALID_EDGE_ENDPOINT");
  return semanticId(text(record(cell.input, "INPUT").contractId, "CONTRACT_ID"));
}

function outcomeContractId(cell: JsonRecord | undefined): string {
  if (!cell) throw new Error("CAPABILITY_PATTERN_BINDER_INVALID_EDGE_ENDPOINT");
  return semanticId(text(record(cell.outcome, "OUTCOME").contractId, "CONTRACT_ID"));
}

function portData(cell: JsonRecord, port: "input" | "outcome"): JsonRecord {
  return data(text(record(cell[port], "PORT").contractId, "CONTRACT_ID"));
}

function outcomeVariants(cell: JsonRecord): readonly string[] {
  const variants = strings(record(cell.outcome, "OUTCOME").variants);
  const normalized = variants.length > 0 ? variants.map(semanticId) : [cell.terminal === true ? "terminal" : "success"];
  return sorted(normalized);
}

function responsibilityOf(cell: JsonRecord): JsonRecord {
  const authorityId = semanticId(text(executionOf(cell).authorityId, "AUTHORITY_ID"));
  return Object.freeze({
    responsibilityId: semanticId(`responsibility:${cellIdOf(cell)}`),
    statement: `Execute ${authorityId}`
  });
}

function scenarioIdOf(cell: JsonRecord): string {
  const id = cellIdOf(cell);
  return semanticId(id.startsWith(SCENARIO_CELL_PREFIX) ? id.slice(SCENARIO_CELL_PREFIX.length) : id);
}

function scenarioRoute(edge: JsonRecord, view: GraphView): JsonRecord {
  const targetCellId = edgeTo(edge);
  const targetScenarioId = targetCellId.startsWith(SCENARIO_CELL_PREFIX)
    ? semanticId(targetCellId.slice(SCENARIO_CELL_PREFIX.length)) : undefined;
  return Object.freeze({
    routeId: semanticId(text(edge.edgeId, "EDGE_ID")),
    ...(targetScenarioId !== undefined ? { targetScenarioId } : {}),
    productId: semanticId(text(edge.edgeContractId, "EDGE_CONTRACT_ID")),
    semanticProgress: edgeProgress(edge),
    ...edgeRouteTopology(edge, view.groupIdByEdgeId)
  });
}

interface CircuitMaps {
  readonly mechanicCircuits: readonly JsonRecord[];
  readonly providerCircuits: readonly JsonRecord[];
  readonly mechanicByParent: ReadonlyMap<string, string>;
  readonly providerByCell: ReadonlyMap<string, string>;
}

function buildCircuits(view: GraphView, cellById: ReadonlyMap<string, JsonRecord>,
    slotMechanicByCell: ReadonlyMap<string, string>): CircuitMaps {
  const mechanicCircuits: JsonRecord[] = [];
  const providerCircuits: JsonRecord[] = [];
  const mechanicByParent = new Map<string, string>();
  const providerByCell = new Map<string, string>();
  const decompositions = [...view.decompositions].sort((left, right) =>
    compare(text(left.parentCellId, "PARENT_CELL_ID"), text(right.parentCellId, "PARENT_CELL_ID")));
  for (const decomposition of decompositions) {
    const parentCellId = text(decomposition.parentCellId, "PARENT_CELL_ID");
    const parent = cellById.get(parentCellId);
    if (!parent) continue;
    const authorityId = optionalText(executionOf(parent).authorityId);
    if (authorityId !== TRANSFORMATION_AUTHORITY) continue;
    const projectionId = semanticId(`circuit:mechanic:${parentCellId}`);
    const fragmentCells = view.cells
      .filter((cell) => optionalText(cell.parentCellId) === parentCellId)
      .sort((left, right) => compare(cellIdOf(left), cellIdOf(right)));
    const fragmentCellIds = new Set(fragmentCells.map(cellIdOf));
    const cells = fragmentCells.map((cell) => Object.freeze({
      cellId: cellRef(cellIdOf(cell)),
      input: portData(cell, "input"),
      mechanicId: semanticId(slotMechanicByCell.get(cellIdOf(cell)) ?? text(executionOf(cell).authorityId, "AUTHORITY_ID")),
      result: Object.freeze({
        dataType: semanticId(text(record(cell.outcome, "OUTCOME").contractId, "CONTRACT_ID")),
        variants: Object.freeze([...outcomeVariants(cell)])
      })
    }));
    const routes = view.edges
      .filter((edge) => fragmentCellIds.has(edgeFrom(edge)) &&
        (fragmentCellIds.has(edgeTo(edge)) || edgeTo(edge) === parentCellId))
      .map((edge) => localRoute(edge, view))
      .sort(compareRoutes);
    mechanicByParent.set(parentCellId, projectionId);
    mechanicCircuits.push(Object.freeze({
      mechanicProjectionType: "mechanic-circuit.v1",
      projectionId,
      parentExecutionCellId: cellRef(parentCellId),
      rootCellId: cellRef(strings(decomposition.entryCellIds)[0] ?? parentCellId),
      cells: Object.freeze(cells),
      routes: Object.freeze(routes)
    }));
  }
  const providerCells = [...view.cells].sort((left, right) => compare(cellIdOf(left), cellIdOf(right)));
  for (const cell of providerCells) {
    const id = cellIdOf(cell);
    const authorityId = optionalText(executionOf(cell).authorityId);
    const mechanicId = slotMechanicByCell.get(id);
    const altitude = altitudeOf(cell);
    const isProvider = altitude === "provider" || altitude === "physical" ||
      (authorityId !== undefined && EFFECT_PORT_AUTHORITIES.has(authorityId)) ||
      (mechanicId !== undefined && EFFECT_PORT_MECHANICS.has(mechanicId));
    if (!isProvider) continue;
    const projectionId = semanticId(`circuit:provider:${id}`);
    const configuration = optionalRecord(executionOf(cell).configuration);
    const binding = optionalRecord(configuration?.binding);
    const boundary = optionalText(configuration?.portId) ?? optionalText(binding?.portId) ?? `boundary:${id}`;
    const effect = optionalText(binding?.platformCapabilityId) ?? optionalText(configuration?.platformCapabilityId) ??
      authorityId ?? id;
    const routes = view.edges
      .filter((edge) => edgeFrom(edge) === id || edgeTo(edge) === id)
      .map((edge) => localRoute(edge, view))
      .sort(compareRoutes);
    providerByCell.set(id, projectionId);
    providerCircuits.push(Object.freeze({
      providerCircuitType: "provider-circuit.v1",
      projectionId,
      parentExecutionCellId: cellRef(optionalText(cell.parentCellId) ?? id),
      rootCellId: cellRef(id),
      cells: Object.freeze([Object.freeze({
        cellId: cellRef(id),
        physicalInput: portData(cell, "input"),
        nativeOperation: Object.freeze({
          operationId: semanticId(authorityId ?? id),
          boundary,
          effect
        }),
        physicalResult: portData(cell, "outcome")
      })]),
      routes: Object.freeze(routes)
    }));
  }
  return Object.freeze({
    mechanicCircuits: Object.freeze(mechanicCircuits),
    providerCircuits: Object.freeze(providerCircuits),
    mechanicByParent,
    providerByCell
  });
}

function executionCell(cell: JsonRecord, circuits: CircuitMaps): JsonRecord {
  const id = cellIdOf(cell);
  const mechanicProjectionRef = circuits.mechanicByParent.get(id);
  const providerProjectionRef = circuits.providerByCell.get(id);
  return Object.freeze({
    cellId: cellRef(id),
    altitude: altitudeOf(cell),
    input: portData(cell, "input"),
    responsibility: responsibilityOf(cell),
    result: Object.freeze({
      dataType: semanticId(text(record(cell.outcome, "OUTCOME").contractId, "CONTRACT_ID")),
      variants: Object.freeze([...outcomeVariants(cell)])
    }),
    ...(mechanicProjectionRef !== undefined ? { mechanicProjectionRef } : {}),
    providerProjectionRefs: Object.freeze(providerProjectionRef !== undefined ? [providerProjectionRef] : [])
  });
}

interface ScenarioParts {
  readonly feature: JsonRecord;
  readonly scenarioCell: JsonRecord;
  readonly projection: JsonRecord;
}

function buildScenarios(view: GraphView, cellById: ReadonlyMap<string, JsonRecord>,
    circuits: CircuitMaps): readonly ScenarioParts[] {
  const scenarioCells = view.cells
    .filter((cell) => altitudeOf(cell) === "scenario")
    .sort((left, right) => compare(scenarioIdOf(left), scenarioIdOf(right)));
  return scenarioCells.map((cell, index) => {
    const scenarioCellId = cellIdOf(cell);
    const scenarioId = scenarioIdOf(cell);
    const authorityId = semanticId(text(executionOf(cell).authorityId, "AUTHORITY_ID"));
    const projectionId = semanticId(`projection:${scenarioId}`);
    const event = Object.freeze({
      eventId: semanticId(`event:${scenarioId}`),
      actionId: authorityId,
      responsibility: Object.freeze({
        responsibilityId: semanticId(`responsibility:${scenarioId}`),
        statement: `Execute ${authorityId}`
      }),
      executionProjectionRef: projectionId
    });
    const outcome = Object.freeze({
      outcomeId: semanticId(`outcome:${scenarioId}`),
      experience: optionalText(cell.semanticAddress) ?? scenarioId,
      product: portData(cell, "outcome"),
      variants: Object.freeze(outcomeVariants(cell).map((variantId) => Object.freeze({
        variantId,
        terminal: variantId === "terminal"
      })))
    });
    const routes = Object.freeze(view.edges
      .filter((edge) => edgeFrom(edge) === scenarioCellId)
      .map((edge) => scenarioRoute(edge, view))
      .sort((left, right) => compare(text(left.routeId, "ROUTE_ID"), text(right.routeId, "ROUTE_ID"))));
    const scenario = Object.freeze({
      scenarioId,
      input: portData(cell, "input"),
      event,
      outcome,
      routes
    });
    const childCells = view.cells
      .filter((child) => optionalText(child.parentCellId) === scenarioCellId && altitudeOf(child) !== "scenario")
      .sort((left, right) => compare(cellIdOf(left), cellIdOf(right)));
    if (childCells.length === 0) throw new Error(`CAPABILITY_PATTERN_BINDER_INVALID_SCENARIO_CELLS: '${scenarioId}'`);
    const childCellIds = new Set(childCells.map(cellIdOf));
    const projectionRoutes = Object.freeze(view.edges
      .filter((edge) => childCellIds.has(edgeFrom(edge)) &&
        (childCellIds.has(edgeTo(edge)) || edgeTo(edge) === scenarioCellId))
      .map((edge) => localRoute(edge, view))
      .sort(compareRoutes));
    const scenarioDecomposition = view.decompositions.find((decomposition) =>
      optionalText(decomposition.parentCellId) === scenarioCellId);
    const projection = Object.freeze({
      eventExecutionProjectionType: "event-execution-projection.v1",
      projectionId,
      eventId: event.eventId,
      actionId: event.actionId,
      parentScenarioId: scenarioId,
      input: portData(cell, "input"),
      result: portData(cell, "outcome"),
      rootCellId: cellRef(strings(scenarioDecomposition?.entryCellIds)[0] ?? scenarioCellId),
      cells: Object.freeze(childCells.map((child) => executionCell(child, circuits))),
      routes: projectionRoutes
    });
    return Object.freeze({
      feature: Object.freeze({
        featureId: semanticId(`feature:${scenarioId}`),
        name: scenarioId,
        scenarios: Object.freeze([scenario])
      }),
      scenarioCell: Object.freeze({
        scenarioCellType: "scenario-cell.v1",
        scenarioId,
        sequence: index + 1,
        input: scenario.input,
        event,
        outcome,
        routes
      }),
      projection
    });
  });
}

function lowerPatterns(view: GraphView, cellById: ReadonlyMap<string, JsonRecord>,
    operationCellIds: ReadonlySet<string>, codegenPatternTypes: ReadonlySet<string>): readonly ExecutionPattern[] {
  const edgesById = new Map<string, JsonRecord>(view.edges.map((edge) => [text(edge.edgeId, "EDGE_ID"), edge] as const));
  const recurrenceById = new Map<string, JsonRecord>(view.recurrenceAuthorities.map((authority) =>
    [text(authority.recurrenceAuthorityId, "RECURRENCE_AUTHORITY_ID"), authority] as const));
  const patterns: ExecutionPattern[] = [];
  for (const group of view.edgeGroups) {
    const kind = text(group.kind, "GROUP_KIND");
    if (!GROUP_PATTERN_TYPES.has(kind)) continue;
    const groupId = text(group.groupId, "GROUP_ID");
    const groupEdgeIds = strings(group.edgeIds);
    const groupEdges = groupEdgeIds
      .map((edgeId) => edgesById.get(edgeId))
      .filter((edge): edge is JsonRecord => edge !== undefined);
    if (groupEdges.length === 0) continue;
    const fromIds = sorted(groupEdges.map(edgeFrom));
    const toIds = sorted(groupEdges.map(edgeTo));
    const joinCellId = optionalText(group.joinCellId);
    const participants = sorted([...fromIds, ...toIds, ...(joinCellId ? [joinCellId] : [])]);
    const firstFromId = fromIds[0];
    const orderedParticipants = kind === "selection" && firstFromId !== undefined
      ? [firstFromId, ...participants.filter((cellId) => cellId !== firstFromId)]
      : participants;
    const decisions: ExecutionPatternDecision[] = [];
    const dataRefs = [groupId, ...groupEdgeIds, ...(joinCellId ? [joinCellId] : [])];
    const policy = optionalText(group.policy);
    if (policy) dataRefs.push(policy);
    let selection: ExecutionPattern["selection"];
    let join: ExecutionPattern["join"];
    let recurrence: ExecutionPattern["recurrence"];
    if (kind === "selection") {
      const variantsByBranch = new Map<string, string[]>();
      for (const edge of groupEdges) {
        const branchCellId = cellRef(edgeTo(edge));
        const variants = variantsByBranch.get(branchCellId) ?? [];
        variants.push(text(edge.selectsVariant, "SELECTS_VARIANT"));
        variantsByBranch.set(branchCellId, variants);
      }
      const defaultEdgeId = optionalText(group.defaultEdgeId);
      const defaultEdge = defaultEdgeId !== undefined ? edgesById.get(defaultEdgeId) : undefined;
      const defaultDecisionId = defaultEdge !== undefined ? cellRef(edgeTo(defaultEdge)) : undefined;
      for (const [branchCellId, variants] of [...variantsByBranch.entries()].sort(([left], [right]) => compare(left, right))) {
        decisions.push(decision(branchCellId, sorted(variants), branchCellId === defaultDecisionId ? true : undefined));
      }
      if (defaultDecisionId !== undefined) selection = Object.freeze({ defaultDecisionId });
    } else if (kind === "join") {
      const requiredSlotIds = sorted(strings(group.requiredSlotIds).map(semanticId));
      if (joinCellId !== undefined && (policy === "all-required" || policy === "first-admitted") && requiredSlotIds.length > 0) {
        join = Object.freeze({
          policy,
          requiredSlotIds: Object.freeze(requiredSlotIds),
          joinCellId: cellRef(joinCellId)
        });
      }
    } else if (kind === "recurrence") {
      let recurrenceAuthorityId: string | undefined;
      for (const edge of groupEdges) {
        recurrenceAuthorityId = optionalText(edge.recurrenceAuthorityId);
        if (recurrenceAuthorityId) break;
      }
      const authority = recurrenceAuthorityId ? recurrenceById.get(recurrenceAuthorityId) : undefined;
      if (recurrenceAuthorityId) dataRefs.push(recurrenceAuthorityId);
      if (authority) {
        const declared = strings(authority.continuationVariants).map(semanticId);
        const single = optionalText(authority.continuationVariant);
        const continuationVariants = sorted(declared.length > 0 ? declared : single !== undefined ? [semanticId(single)] : []);
        const stopVariant = optionalText(authority.stopVariant);
        const maximumIterations = typeof authority.maximumIterations === "number" && Number.isInteger(authority.maximumIterations)
          ? authority.maximumIterations : undefined;
        const cancellationPolicy = optionalText(authority.cancellationPolicy);
        if (continuationVariants.length > 0 && stopVariant !== undefined && maximumIterations !== undefined &&
            maximumIterations >= 1 &&
            (cancellationPolicy === "immediate" || cancellationPolicy === "route-cancelled" || cancellationPolicy === "complete-current")) {
          recurrence = Object.freeze({
            continuationVariants: Object.freeze(continuationVariants),
            stopVariant: semanticId(stopVariant),
            maximumIterations,
            cancellationPolicy
          });
        }
      }
    }
    const firstFrom = cellById.get(fromIds[0] ?? "");
    const inputContract = kind === "join" ? outcomeContractId(firstFrom) : inputContractId(firstFrom);
    const outputContract = kind === "join"
      ? outcomeContractId(cellById.get(joinCellId ?? toIds[0] ?? ""))
      : outcomeContractId(firstFrom);
    patterns.push(Object.freeze({
      patternId: semanticId(groupId),
      patternType: kind as ExecutionPattern["patternType"],
      ...(codegenPatternTypes.has(kind) ? { mode: "codegen" as const } : {}),
      participantCellIds: Object.freeze(orderedParticipants.map(cellRef)),
      inputContractId: inputContract,
      outputContractId: outputContract,
      decisions: Object.freeze(decisions.sort(byField)),
      invariants: Object.freeze([]),
      dataRefs: Object.freeze(sorted(dataRefs.map(semanticId))),
      ...(selection !== undefined ? { selection } : {}),
      ...(join !== undefined ? { join } : {}),
      ...(recurrence !== undefined ? { recurrence } : {})
    }));
  }
  for (const edge of view.edges) {
    if (edge.kind !== "sequence") continue;
    const from = edgeFrom(edge);
    const to = edgeTo(edge);
    if (!operationCellIds.has(from) || !operationCellIds.has(to)) continue;
    const edgeId = text(edge.edgeId, "EDGE_ID");
    patterns.push(Object.freeze({
      patternId: semanticId(edgeId),
      patternType: "sequence",
      ...(codegenPatternTypes.has("sequence") ? { mode: "codegen" as const } : {}),
      participantCellIds: Object.freeze(sorted([from, to]).map(cellRef)),
      inputContractId: inputContractId(cellById.get(from)),
      outputContractId: outcomeContractId(cellById.get(to)),
      decisions: Object.freeze([]),
      invariants: Object.freeze([]),
      dataRefs: Object.freeze([semanticId(edgeId)])
    }));
  }
  for (const decomposition of view.decompositions) {
    const parentCellId = text(decomposition.parentCellId, "PARENT_CELL_ID");
    const entryCellIds = strings(decomposition.entryCellIds);
    const exitCellIds = strings(decomposition.exitCellIds);
    const returnBindingAuthorityId = text(decomposition.returnBindingAuthorityId, "RETURN_BINDING_AUTHORITY_ID");
    const resolvedEntries = entryCellIds.length > 0 ? entryCellIds : [parentCellId];
    const resolvedExits = exitCellIds.length > 0 ? exitCellIds : [parentCellId];
    // An effect-port operation descends through its provider cell (the bound
    // effect provider) into its physical cell (the physical invocation) before
    // returning to the operation. Only that descent runs provider then physical
    // cells; every other decomposition keeps its exit-inlining behavior.
    const descent = resolvedEntries.every((cellId) => cellById.get(cellId) !== undefined && altitudeOf(cellById.get(cellId)!) === "provider") &&
      resolvedExits.every((cellId) => cellById.get(cellId) !== undefined && altitudeOf(cellById.get(cellId)!) === "physical");
    patterns.push(Object.freeze({
      patternId: semanticId(`decomposition:${parentCellId}`),
      patternType: "decomposition",
      ...(codegenPatternTypes.has("decomposition") ? { mode: "codegen" as const } : {}),
      participantCellIds: Object.freeze(sorted(resolvedExits.map(cellRef))),
      inputContractId: inputContractId(cellById.get(parentCellId)),
      outputContractId: outcomeContractId(cellById.get(parentCellId)),
      decisions: Object.freeze([]),
      invariants: Object.freeze([]),
      dataRefs: Object.freeze(sorted([semanticId(returnBindingAuthorityId)])),
      decomposition: Object.freeze({
        entryCellIds: Object.freeze(resolvedEntries.map(semanticId)),
        exitCellIds: Object.freeze(resolvedExits.map(semanticId)),
        returnBindingAuthorityId: semanticId(returnBindingAuthorityId),
        ...(descent ? { descent: true } : {})
      })
    }));
  }
  for (const cell of view.cells) {
    const execution = executionOf(cell);
    const configuration = optionalRecord(execution.configuration);
    const authorityId = optionalText(execution.authorityId);
    if (authorityId !== "operation:for-each" && optionalText(configuration?.kind) !== "for-each") continue;
    const collectionContractId = optionalText(configuration?.collectionContractId);
    const collectionValuePath = optionalText(configuration?.collectionValuePath);
    const elementContractId = optionalText(configuration?.elementContractId);
    const body = optionalText(configuration?.bodyProviderSlotId) ?? optionalText(configuration?.bodyCapabilityId);
    const maximumIterations = typeof configuration?.maximumIterations === "number" ? configuration.maximumIterations : undefined;
    const forEach = collectionValuePath !== undefined && elementContractId !== undefined && body !== undefined &&
      maximumIterations !== undefined && Number.isInteger(maximumIterations) && maximumIterations >= 1
      ? Object.freeze({
          collectionValuePath,
          elementContractId: semanticId(elementContractId),
          maximumIterations,
          bodyCellId: semanticId(body)
        })
      : undefined;
    patterns.push(Object.freeze({
      patternId: cellRef(cellIdOf(cell)),
      patternType: "for-each",
      ...(codegenPatternTypes.has("for-each") ? { mode: "codegen" as const } : {}),
      participantCellIds: Object.freeze([cellRef(cellIdOf(cell))]),
      inputContractId: inputContractId(cell),
      outputContractId: outcomeContractId(cell),
      decisions: Object.freeze([]),
      invariants: Object.freeze([]),
      dataRefs: Object.freeze(sorted([
        ...(collectionContractId ? [semanticId(collectionContractId)] : []),
        ...(collectionValuePath ? [semanticId(`collection-path:${collectionValuePath}`)] : []),
        ...(body ? [semanticId(`body:${body}`)] : [])
      ])),
      ...(forEach !== undefined ? { forEach } : {})
    }));
  }
  return patterns;
}

function cellExpression(configuration: JsonRecord | undefined): unknown {
  if (!configuration) return undefined;
  const direct = optionalRecord(configuration.expression);
  if (direct) return direct;
  const bindingConfiguration = optionalRecord(optionalRecord(configuration.binding)?.configuration);
  const nested = optionalRecord(bindingConfiguration?.expression);
  if (nested) return nested;
  return typeof configuration.op === "string" ? configuration : undefined;
}

function rawOutcomeVariants(cell: JsonRecord): readonly string[] {
  return Object.freeze([...strings(record(cell.outcome, "OUTCOME").variants)]);
}

function operationPortId(configuration: JsonRecord | undefined): string | undefined {
  return optionalText(configuration?.portId) ?? optionalText(optionalRecord(configuration?.binding)?.portId);
}

function buildOperations(view: GraphView, cellById: ReadonlyMap<string, JsonRecord>,
    registry: MechanicRegistry): readonly CompiledOperation[] {
  const operations = view.requiredProviderSlots.map((slot) => {
    const cellId = text(slot.cellId, "SLOT_CELL_ID");
    const cell = cellById.get(cellId);
    if (!cell) throw new Error(`CAPABILITY_PATTERN_BINDER_INVALID_SLOT_CELL: '${cellId}'`);
    const mechanicId = text(slot.mechanicId, "SLOT_MECHANIC_ID");
    const configuration = optionalRecord(executionOf(cell).configuration);
    const resolution = registry.resolve(mechanicId, configuration);
    const providerModule = resolution.profileModule.length > 0 ? resolution.profileModule : resolution.portModule;
    const providerExport = resolution.profileExport.length > 0 ? resolution.profileExport : resolution.portExport;
    const expression = cellExpression(configuration);
    const portId = operationPortId(configuration);
    const providerSlotId = optionalText(executionOf(cell).providerSlotId);
    return Object.freeze({
      operationId: semanticId(optionalText(configuration?.operationId) ?? text(slot.slotId, "SLOT_ID")),
      cellId,
      altitude: altitudeOf(cell),
      mechanicId,
      providerProfileId: resolution.profileId,
      ...(providerModule.length > 0 ? { providerModule } : {}),
      ...(providerExport.length > 0 ? { providerExport } : {}),
      ...(expression !== undefined ? { expression } : {}),
      ...(configuration !== undefined ? { configuration } : {}),
      ...(portId !== undefined ? { portId } : {}),
      ...(providerSlotId !== undefined ? { providerSlotId } : {}),
      invocation: resolution.invocation,
      effectClassification: resolution.effectClassification,
      sourceUnit: resolution.sourceUnit,
      ...(resolution.portModule.length > 0 ? { portModule: resolution.portModule } : {}),
      ...(resolution.portExport.length > 0 ? { portExport: resolution.portExport } : {}),
      resultVariants: rawOutcomeVariants(cell)
    });
  });
  return Object.freeze(operations.sort((left, right) => compare(left.operationId, right.operationId)));
}

export function bindCapabilityExecution(graph: JsonRecord,
    options?: {
      readonly target?: string;
      readonly registry?: MechanicRegistry;
      readonly codegenPatterns?: readonly string[];
    }): BoundCapabilityExecution {
  const view = graphView(graph);
  const target = (options?.target ?? "node") as ConsumerProjectionTarget;
  const registry = options?.registry ?? MechanicRegistry.load(REPOSITORY_ROOT, target);
  const codegenPatternTypes = new Set(options?.codegenPatterns ?? []);
  const cellById = new Map<string, JsonRecord>(view.cells.map((cell) => [cellIdOf(cell), cell] as const));
  const slotMechanicByCell = new Map<string, string>();
  for (const slot of view.requiredProviderSlots) {
    slotMechanicByCell.set(text(slot.cellId, "SLOT_CELL_ID"), text(slot.mechanicId, "SLOT_MECHANIC_ID"));
  }
  const scenarioCellIds = new Set(view.cells
    .filter((cell) => altitudeOf(cell) === "scenario")
    .map(cellIdOf));
  const operationCellIds = new Set(view.cells
    .filter((cell) => {
      const parent = optionalText(cell.parentCellId);
      return parent !== undefined && scenarioCellIds.has(parent) && altitudeOf(cell) !== "scenario";
    })
    .map(cellIdOf));
  const circuits = buildCircuits(view, cellById, slotMechanicByCell);
  const scenarios = buildScenarios(view, cellById, circuits);
  if (scenarios.length === 0) throw new Error("CAPABILITY_PATTERN_BINDER_INVALID_SCENARIOS");
  const carrier = Object.freeze({
    carrierType: "fractal-execution-carrier.v1",
    capabilityId: view.capabilityId,
    features: Object.freeze(scenarios
      .map((parts) => parts.feature)
      .sort((left, right) => compare(text(left.featureId, "FEATURE_ID"), text(right.featureId, "FEATURE_ID")))),
    scenarioCells: Object.freeze(scenarios
      .map((parts) => parts.scenarioCell)
      .sort((left, right) => compare(text(left.scenarioId, "SCENARIO_ID"), text(right.scenarioId, "SCENARIO_ID")))),
    eventExecutionProjections: Object.freeze(scenarios
      .map((parts) => parts.projection)
      .sort((left, right) => compare(text(left.projectionId, "PROJECTION_ID"), text(right.projectionId, "PROJECTION_ID")))),
    mechanicCircuits: Object.freeze([...circuits.mechanicCircuits]
      .sort((left, right) => compare(text(left.projectionId, "PROJECTION_ID"), text(right.projectionId, "PROJECTION_ID")))),
    providerCircuits: Object.freeze([...circuits.providerCircuits]
      .sort((left, right) => compare(text(left.projectionId, "PROJECTION_ID"), text(right.projectionId, "PROJECTION_ID"))))
  });
  const patternCatalog: ExecutionPatternCatalog = Object.freeze({
    catalogType: "execution-pattern-catalog.v1",
    patterns: Object.freeze([...lowerPatterns(view, cellById, operationCellIds, codegenPatternTypes)]
      .sort((left, right) => compare(left.patternId, right.patternId)))
  });
  return Object.freeze({
    carrier,
    patternCatalog,
    operations: buildOperations(view, cellById, registry)
  });
}
