import type { SourceFact } from "../../../model/semantic-model.js";
import type { CanonicalExecutionGraph } from "../../../projection/model/canonical-execution-graph.js";
import type { StructuralProjectionProfile } from "../../../projection/model/projection-profile.js";
import type { TargetExecutionGraph } from "../../../projection/model/target-execution-graph.js";

export interface DeriveTargetExecutionGraphInput {
  readonly canonical: CanonicalExecutionGraph;
  readonly profile: SourceFact<StructuralProjectionProfile>;
}
export type DeriveTargetExecutionGraphEvidence = TargetExecutionGraph;
export function isDeriveTargetExecutionGraphInput(value: unknown): value is DeriveTargetExecutionGraphInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<DeriveTargetExecutionGraphInput>;
  return typeof input.canonical === "object" && typeof input.profile === "object";
}
export function isTargetExecutionGraphEvidence(value: unknown): value is TargetExecutionGraph {
  return !!value && typeof value === "object" && (value as Partial<TargetExecutionGraph>).graphType === "target-execution-graph.v1";
}
