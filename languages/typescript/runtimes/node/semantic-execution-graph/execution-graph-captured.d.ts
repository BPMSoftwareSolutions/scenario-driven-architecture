import type { CellAltitude, CellExecutionKind, EdgeKind, SemanticExecutionGraph } from "./model.js";
export declare const EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE = "execution-graph-captured.v1";
export interface ExecutionGraphCapturedPort {
    readonly portId: string;
    readonly contractId: string;
}
export interface ExecutionGraphCapturedOutcomePort extends ExecutionGraphCapturedPort {
    readonly variants?: readonly string[];
    readonly variantClassifications?: {
        readonly [variant: string]: string;
    };
}
export interface ExecutionGraphCapturedCell {
    readonly cellId: string;
    readonly altitude: CellAltitude;
    readonly kind: CellExecutionKind;
    readonly authorityId: string;
    readonly parentCellId: string | null;
    readonly semanticAddress: string;
    readonly ports: {
        readonly input: ExecutionGraphCapturedPort;
        readonly outcome: ExecutionGraphCapturedOutcomePort;
    };
}
export interface ExecutionGraphCapturedEndpoint {
    readonly cellId: string;
    readonly portId: string;
}
export interface ExecutionGraphCapturedEdge {
    readonly edgeId: string;
    readonly kind: EdgeKind;
    readonly from: ExecutionGraphCapturedEndpoint;
    readonly to: ExecutionGraphCapturedEndpoint;
    readonly selectsVariant?: string;
    readonly groupId?: string;
}
export interface ExecutionGraphCapturedRecord {
    readonly observationType: typeof EXECUTION_GRAPH_CAPTURED_OBSERVATION_TYPE;
    readonly graphId: string;
    readonly canonicalGraphDigest: string;
    readonly rootExecutionId?: string;
    readonly cells: readonly ExecutionGraphCapturedCell[];
    readonly edges: readonly ExecutionGraphCapturedEdge[];
}
export declare function executionGraphCapturedRecord(canonicalGraph: SemanticExecutionGraph, canonicalGraphDigest: string, rootExecutionId?: string): ExecutionGraphCapturedRecord;
