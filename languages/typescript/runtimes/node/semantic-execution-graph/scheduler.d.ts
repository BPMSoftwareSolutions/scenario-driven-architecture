import type { GraphExecutionResult, JsonObject, JsonValue, RealizationOverlay, SemanticExecutionCell, SemanticExecutionEdge, SemanticExecutionGraph } from "./model.js";
import type { ConsumerExecutionEmbodimentPlanV4 } from "./plan-v4.js";
export interface GraphProviderOutcome {
    readonly outcomeValue: JsonValue;
    readonly outcomeVariant?: string;
    readonly disposition?: "completed" | "rejected" | "failed" | "cancelled" | "held";
}
export declare const SETTLEMENT_OUTCOME_PAYLOAD_BYTE_BOUND: number;
export declare function settlementOutcomeEnvelope(cell: { readonly outcome?: { readonly contractId?: string } } | undefined, outcome: { readonly outcomeValue?: JsonValue }): JsonObject;
export interface GraphEffectTestimony {
    readonly effectId: string;
    readonly primitiveProfileId: string;
    readonly cellExecutionId: string;
    readonly providerProfileId: string;
    readonly inputDigest: string;
    readonly outcomeDigest: string;
}
export interface GraphExecutionContext {
    readonly graphId: string;
    readonly cellId: string;
    readonly cellExecutionId: string;
    readonly rootExecutionId: string;
    readonly providerProfileId?: string;
    readonly iterationId?: string;
    readonly configuration?: Readonly<Record<string, JsonValue>>;
    invokePhysicalEffect<T extends JsonValue>(primitiveProfileId: string, input: JsonValue, effect: () => Promise<T> | T): Promise<T>;
}
export type GraphProvider = (input: JsonValue, context: GraphExecutionContext) => Promise<GraphProviderOutcome | JsonValue> | GraphProviderOutcome | JsonValue;
export type ContractAdmission = (contractId: string, value: JsonValue, direction: "input" | "outcome", cellId: string) => boolean;
export interface GraphSchedulerOptions {
    readonly providers: Readonly<Record<string, GraphProvider>>;
    readonly admitContract?: ContractAdmission;
    readonly rootExecutionId?: string;
    readonly planType?: "consumer-execution-embodiment-plan.v3" | "consumer-execution-embodiment-plan.v4";
    readonly effectSink?: (testimony: GraphEffectTestimony) => void;
    readonly cancelled?: () => boolean;
    readonly now?: () => string;
    readonly monotonic?: () => number;
    readonly onTestimony?: (entry: JsonObject) => void;
    readonly projectBinding?: (bindingAuthorityId: string, input: JsonValue, context: Readonly<{
        edge: SemanticExecutionEdge;
        sourceCell: SemanticExecutionCell;
        targetCell: SemanticExecutionCell;
        rootExecutionId: string;
        sourceCellExecutionId: string;
    }>) => Promise<JsonValue> | JsonValue;
}
export declare class GraphTokenScheduler {
    #private;
    constructor(graph: SemanticExecutionGraph | ConsumerExecutionEmbodimentPlanV4, overlay: RealizationOverlay, options: GraphSchedulerOptions);
    constructor(graph: ConsumerExecutionEmbodimentPlanV4, options: GraphSchedulerOptions);
    readonly dispatchAdmission: JsonObject | undefined;
    readonly planType: string | undefined;
    execute(input: JsonValue): Promise<GraphExecutionResult>;
    private admit;
    private executeCell;
    private selectEdges;
    private complete;
    private result;
}
