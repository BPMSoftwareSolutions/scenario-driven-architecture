import type { SourceFact } from "../../../model/semantic-model.js";
import type { CanonicalTypeGraph } from "../../../projection/model/canonical-type-graph.js";
import type { StructuralProjectionProfile } from "../../../projection/model/projection-profile.js";
import type { TargetProjectionGraph } from "../../../projection/model/target-projection-graph.js";

export interface DeriveTargetProjectionGraphInput {
  readonly canonical: CanonicalTypeGraph;
  readonly profile: SourceFact<StructuralProjectionProfile>;
}

export type DeriveTargetProjectionGraphEvidence = TargetProjectionGraph;

export function isDeriveTargetProjectionGraphInput(value: unknown): value is DeriveTargetProjectionGraphInput {
  if (!value || typeof value !== "object") return false;
  const input = value as Partial<DeriveTargetProjectionGraphInput>;
  return typeof input.canonical === "object" && typeof input.profile === "object";
}

export function isTargetProjectionGraphEvidence(value: unknown): value is DeriveTargetProjectionGraphEvidence {
  return !!value && typeof value === "object" && (value as Partial<TargetProjectionGraph>).graphType === "target-projection-graph.v1";
}
