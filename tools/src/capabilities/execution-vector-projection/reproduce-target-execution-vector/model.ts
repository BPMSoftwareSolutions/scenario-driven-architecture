import type { SourceFact } from "../../../model/semantic-model.js";
import type { ProjectionPlan } from "../../../projection/model/projection-plan.js";
import type { StructuralProjectionProfile } from "../../../projection/model/projection-profile.js";
import type { TargetExecutionGraph } from "../../../projection/model/target-execution-graph.js";

export interface ReproduceTargetExecutionVectorInput {
  readonly targetGraph: TargetExecutionGraph;
  readonly profile: SourceFact<StructuralProjectionProfile>;
}
export type ReproduceTargetExecutionVectorEvidence = ProjectionPlan;
export function isReproduceTargetExecutionVectorInput(value: unknown): value is ReproduceTargetExecutionVectorInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<ReproduceTargetExecutionVectorInput>;
  return typeof input.targetGraph === "object" && typeof input.profile === "object";
}
export function isExecutionProjectionPlanEvidence(value: unknown): value is ProjectionPlan {
  return !!value && typeof value === "object" && (value as Partial<ProjectionPlan>).planType === "projection-plan.v1";
}
