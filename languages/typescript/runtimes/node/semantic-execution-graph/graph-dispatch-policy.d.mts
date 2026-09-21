import type { JsonObject, JsonValue } from "./model.js";

export declare const HOST_MAXIMUM_ACTIVE_BRANCHES: 8;
export declare const HOST_MAXIMUM_IN_FLIGHT_EFFECTS: 8;
export declare const ADMITTED_EXECUTION_FEATURES: readonly string[];
export declare function admitsExecutionFeature(feature: string): boolean;
export declare function admitDispatch(dispatchAuthorities: readonly JsonValue[], requiredExecutionFeatures: readonly string[]): JsonObject;
export declare function planDispatch(dispatchAuthority: JsonObject, ready: readonly JsonValue[], activeCount: number, availableBranchPermits: number, availableEffectPermits: number, cancelled: boolean, deadlineExpired: boolean): JsonObject;
export declare function reduceCompletion(dispatchAuthority: JsonObject, joinAuthority: JsonObject, completion: JsonObject, state: JsonObject): JsonObject;
export declare function admitJoin(joinAuthority: JsonObject, slots: JsonObject): JsonObject;
