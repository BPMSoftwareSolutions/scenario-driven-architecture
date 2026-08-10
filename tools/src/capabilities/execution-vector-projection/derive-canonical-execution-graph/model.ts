import type { SourceFact } from "../../../model/semantic-model.js";
import type { CanonicalExecutionGraph } from "../../../projection/model/canonical-execution-graph.js";

export interface DeriveCanonicalExecutionGraphInput { readonly vector: SourceFact<unknown> }
export type DeriveCanonicalExecutionGraphEvidence = CanonicalExecutionGraph;

export function isDeriveCanonicalExecutionGraphInput(value: unknown): value is DeriveCanonicalExecutionGraphInput {
  return !!value && typeof value === "object" && typeof (value as Partial<DeriveCanonicalExecutionGraphInput>).vector === "object";
}
export function isCanonicalExecutionGraphEvidence(value: unknown): value is CanonicalExecutionGraph {
  return !!value && typeof value === "object" && (value as Partial<CanonicalExecutionGraph>).vectorType === "scenario-kernel-execution-vector.v1";
}
