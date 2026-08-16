import type { JsonObject, RealizationOverlay, SemanticExecutionGraph } from "./model.js";
import { canonicalGraphDigest, realizedGraphDigest } from "./normalizer.js";
import { SemanticExecutionGraphValidator } from "./validator.js";

export interface ConsumerExecutionEmbodimentPlanV3 {
  readonly executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3";
  readonly target: string;
  readonly capabilityId: string;
  readonly canonicalGraph: SemanticExecutionGraph;
  readonly canonicalGraphDigest: string;
  readonly realizationOverlay: RealizationOverlay;
  readonly realizedGraphDigest: string;
  readonly sourceMap: Readonly<Record<string, readonly string[]>>;
  readonly contractCatalog: JsonObject;
  readonly bindingAuthorities: readonly JsonObject[];
  readonly cellProtocolVersion: "cell-execution-protocol.v1";
  readonly conformanceClosures: readonly string[];
  readonly expectedCanonicalTopology: JsonObject;
  readonly executionPolicy: {
    readonly scheduler: "graph-token-scheduler.v1";
    readonly logicalOrdering: "deterministic";
    readonly undeclaredControlFlow: "reject";
  };
  readonly effectPolicy: {
    readonly graphIssuedContextRequired: true;
    readonly providerTestimonyRequired: true;
  };
}

export function createPlanV3(graph: SemanticExecutionGraph, overlay: RealizationOverlay,
    sourceMap: Readonly<Record<string, readonly string[]>>, contractCatalog: JsonObject = {},
    bindingAuthorities: readonly JsonObject[] = []): ConsumerExecutionEmbodimentPlanV3 {
  const admission = new SemanticExecutionGraphValidator().validate(graph, overlay);
  if (admission.disposition !== "ADMITTED") throw new Error(`PLAN_V3_GRAPH_REJECTED: ${JSON.stringify(admission.findings)}`);
  return Object.freeze({
    executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v3",
    target: overlay.targetId,
    capabilityId: graph.authority.capabilityId,
    canonicalGraph: graph,
    canonicalGraphDigest: canonicalGraphDigest(graph),
    realizationOverlay: overlay,
    realizedGraphDigest: realizedGraphDigest(graph, overlay),
    sourceMap,
    contractCatalog,
    bindingAuthorities: Object.freeze([...bindingAuthorities]),
    cellProtocolVersion: "cell-execution-protocol.v1",
    conformanceClosures: Object.freeze(["graph-admission", "provider-slot-coverage", "planned-observed-topology", "canonical-path-parity", "effect-lineage"]),
    expectedCanonicalTopology: {
      rootCellId: graph.rootCellId,
      cellIds: [...graph.cells.map((cell) => cell.cellId)].sort(),
      edgeIds: [...graph.edges.map((edge) => edge.edgeId)].sort()
    },
    executionPolicy: Object.freeze({ scheduler: "graph-token-scheduler.v1", logicalOrdering: "deterministic", undeclaredControlFlow: "reject" }),
    effectPolicy: Object.freeze({ graphIssuedContextRequired: true, providerTestimonyRequired: true })
  });
}
