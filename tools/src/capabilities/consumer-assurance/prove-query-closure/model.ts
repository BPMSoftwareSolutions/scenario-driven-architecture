import type { JsonRecord } from "../../../consumer-projection/model/consumer-workspace-facts.js";
import type { QueryClosureEvidence, QueryObservationFact } from "../../../consumer-projection/proof/query-closure-observer.js";
export interface ProveQueryClosureInput { readonly catalog: JsonRecord; readonly observations: readonly QueryObservationFact[] }
export type ProveQueryClosureEvidence = QueryClosureEvidence;
export function isProveQueryClosureInput(value: unknown): value is ProveQueryClosureInput {
  const input = value as Partial<ProveQueryClosureInput> | null;
  return !!input?.catalog && Array.isArray(input.observations);
}
export function isProveQueryClosureEvidence(value: unknown): value is ProveQueryClosureEvidence {
  const evidence = value as Partial<ProveQueryClosureEvidence> | null;
  return evidence?.conformanceType === "consumer-query-catalog-conformance.v1" && !!evidence.coverage && Array.isArray(evidence.queries);
}
