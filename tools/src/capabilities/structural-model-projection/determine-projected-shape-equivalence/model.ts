import type { SourceFact } from "../../../model/semantic-model.js";
import type { ProjectionPlan } from "../../../projection/model/projection-plan.js";
import type { ShapeEvidence } from "../../../projection/model/shape-evidence.js";

export interface AdmittedSourceFile {
  readonly path: string;
  readonly content: string;
}

export interface DetermineShapeEquivalenceInput {
  readonly plan: ProjectionPlan;
  readonly admittedSource: SourceFact<readonly AdmittedSourceFile[]>;
}

export type DetermineShapeEquivalenceEvidence = ShapeEvidence;

export function isDetermineShapeEquivalenceInput(value: unknown): value is DetermineShapeEquivalenceInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<DetermineShapeEquivalenceInput>;
  return typeof input.plan === "object" && typeof input.admittedSource === "object";
}

export function isDetermineShapeEquivalenceEvidence(value: unknown): value is DetermineShapeEquivalenceEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<ShapeEvidence>;
  return Array.isArray(evidence.results) &&
    typeof evidence.matchCount === "number" &&
    typeof evidence.totalCount === "number";
}
