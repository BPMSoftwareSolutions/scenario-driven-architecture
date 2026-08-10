import type { ConsumerProjectionTarget } from "../../../consumer-projection/model/consumer-workspace-facts.js";
import type { ConsumerProjectionEquivalenceEvidence, ConsumerTargetExecutionFact } from "../../../consumer-projection/proof/projection-equivalence-observer.js";
export interface ProveCrossTargetProjectionEquivalenceInput {
  readonly workspaceId: string;
  readonly capabilityId: string;
  readonly targets: readonly ConsumerProjectionTarget[];
  readonly executions: readonly ConsumerTargetExecutionFact[];
}
export type ProveCrossTargetProjectionEquivalenceEvidence = ConsumerProjectionEquivalenceEvidence;
export function isProveCrossTargetProjectionEquivalenceInput(value: unknown): value is ProveCrossTargetProjectionEquivalenceInput {
  const input = value as Partial<ProveCrossTargetProjectionEquivalenceInput> | null;
  return typeof input?.workspaceId === "string" && typeof input.capabilityId === "string" && Array.isArray(input.targets) && input.targets.length >= 2 && Array.isArray(input.executions);
}
export function isProveCrossTargetProjectionEquivalenceEvidence(value: unknown): value is ProveCrossTargetProjectionEquivalenceEvidence {
  const evidence = value as Partial<ProveCrossTargetProjectionEquivalenceEvidence> | null;
  return evidence?.equivalenceType === "consumer-projection-equivalence.v1" && Array.isArray(evidence.fixtures) && Array.isArray(evidence.targets);
}
