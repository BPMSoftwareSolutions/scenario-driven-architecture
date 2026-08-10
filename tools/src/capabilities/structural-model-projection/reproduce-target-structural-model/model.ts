import type { SourceFact } from "../../../model/semantic-model.js";
import type { StructuralProjectionProfile } from "../../../projection/model/projection-profile.js";
import type { ProjectionPlan } from "../../../projection/model/projection-plan.js";
import type { TargetProjectionGraph } from "../../../projection/model/target-projection-graph.js";

export interface ReproduceStructuralModelInput {
  readonly targetGraph: TargetProjectionGraph;
  readonly profile: SourceFact<StructuralProjectionProfile>;
}

export type ReproduceStructuralModelEvidence = ProjectionPlan;

export function isReproduceStructuralModelInput(value: unknown): value is ReproduceStructuralModelInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<ReproduceStructuralModelInput>;
  return typeof input.targetGraph === "object" && typeof input.profile === "object";
}

export function isReproduceStructuralModelEvidence(value: unknown): value is ReproduceStructuralModelEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<ProjectionPlan>;
  return typeof evidence.outputDirectory === "string" && Array.isArray(evidence.files);
}
