import { canonicalGraphDigest, realizedGraphDigest } from "./normalizer.js";
import { SemanticExecutionGraphValidator } from "./validator.js";

// Plan v4 is the carrier for graph v2's declared concurrent dispatch. The
// accepted graph/plan pairs are exact: plan v4 carries graph v2 only. The
// dispatch declaration stays on the canonical graph; the plan copies it for
// carrier parity with the other language hosts.
export function createPlanV4(graph, overlay, sourceMap, contractCatalog = {}, bindingAuthorities = []) {
    if (graph?.graphType !== "sda-semantic-execution-graph.v2")
        throw new Error("PLAN_V4_REQUIRES_GRAPH_V2");
    const admission = new SemanticExecutionGraphValidator().validate(graph, overlay);
    if (admission.disposition !== "ADMITTED")
        throw new Error(`PLAN_V4_GRAPH_REJECTED: ${JSON.stringify(admission.findings)}`);
    return Object.freeze({
        executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v4",
        target: overlay.targetId,
        capabilityId: graph.authority.capabilityId,
        canonicalGraph: graph,
        canonicalGraphDigest: canonicalGraphDigest(graph),
        realizationOverlay: overlay,
        realizedGraphDigest: realizedGraphDigest(graph, overlay),
        ...(graph.requiredExecutionFeatures !== undefined ? { requiredExecutionFeatures: graph.requiredExecutionFeatures } : {}),
        ...(graph.readyArbitration !== undefined ? { readyArbitration: graph.readyArbitration } : {}),
        ...(graph.executionBudget !== undefined ? { executionBudget: graph.executionBudget } : {}),
        ...(graph.dispatchAuthorities !== undefined ? { dispatchAuthorities: graph.dispatchAuthorities } : {}),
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
        executionPolicy: Object.freeze({ scheduler: "graph-token-scheduler.v2", logicalOrdering: "deterministic", undeclaredControlFlow: "reject" }),
        effectPolicy: Object.freeze({ graphIssuedContextRequired: true, providerTestimonyRequired: true })
    });
}
