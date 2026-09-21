import type { JsonObject, RealizationOverlay, SemanticExecutionGraph } from "./model.js";

export interface SemanticExecutionGraphV2 extends Omit<SemanticExecutionGraph, "graphType" | "edgeGroups"> {
    readonly graphType: "sda-semantic-execution-graph.v2";
    readonly requiredExecutionFeatures?: readonly string[];
    readonly readyArbitration?: "causal-activation-order.v1";
    readonly executionBudget?: JsonObject;
    readonly dispatchAuthorities?: readonly JsonObject[];
    readonly edgeGroups: readonly (SemanticExecutionGraph["edgeGroups"][number] & {
        readonly dispatchAuthorityId?: string;
        readonly completionJoinGroupId?: string;
    })[];
}

export interface ConsumerExecutionEmbodimentPlanV4 {
    readonly executionEmbodimentPlanType: "consumer-execution-embodiment-plan.v4";
    readonly target: string;
    readonly capabilityId: string;
    readonly canonicalGraph: SemanticExecutionGraphV2;
    readonly canonicalGraphDigest: string;
    readonly realizationOverlay: RealizationOverlay;
    readonly realizedGraphDigest: string;
    readonly requiredExecutionFeatures?: readonly string[];
    readonly readyArbitration?: "causal-activation-order.v1";
    readonly executionBudget?: JsonObject;
    readonly dispatchAuthorities?: readonly JsonObject[];
    readonly sourceMap: Readonly<Record<string, readonly string[]>>;
    readonly contractCatalog: JsonObject;
    readonly bindingAuthorities: readonly JsonObject[];
    readonly cellProtocolVersion: "cell-execution-protocol.v1";
    readonly conformanceClosures: readonly string[];
    readonly expectedCanonicalTopology: JsonObject;
    readonly executionPolicy: {
        readonly scheduler: "graph-token-scheduler.v2";
        readonly logicalOrdering: "deterministic";
        readonly undeclaredControlFlow: "reject";
    };
    readonly effectPolicy: {
        readonly graphIssuedContextRequired: true;
        readonly providerTestimonyRequired: true;
    };
}
export declare function createPlanV4(graph: SemanticExecutionGraphV2, overlay: RealizationOverlay, sourceMap: Readonly<Record<string, readonly string[]>>, contractCatalog?: JsonObject, bindingAuthorities?: readonly JsonObject[]): ConsumerExecutionEmbodimentPlanV4;
