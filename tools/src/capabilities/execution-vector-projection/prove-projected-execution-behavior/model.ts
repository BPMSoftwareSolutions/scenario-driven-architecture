import type { ToolchainResult } from "../../../projection/toolchain/target-toolchain.js";

export interface ProveProjectedExecutionBehaviorInput {
  readonly toolchain: ToolchainResult;
  readonly behavior: ToolchainResult;
  readonly fixtureCount: number;
}
export type ProveProjectedExecutionBehaviorEvidence = ProveProjectedExecutionBehaviorInput;
export function isProjectedExecutionProofInput(value: unknown): value is ProveProjectedExecutionBehaviorInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<ProveProjectedExecutionBehaviorInput>;
  return typeof input.toolchain === "object" && typeof input.behavior === "object" && typeof input.fixtureCount === "number";
}
export const isProjectedExecutionProofEvidence = isProjectedExecutionProofInput;
