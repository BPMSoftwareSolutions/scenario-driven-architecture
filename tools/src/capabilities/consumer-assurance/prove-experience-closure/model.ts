import type { JsonRecord } from "../../../consumer-projection/model/consumer-workspace-facts.js";
import type { ConsumerExperienceClosureEvidence } from "../../../consumer-projection/proof/experience-closure-observer.js";
export interface ProveExperienceClosureInput {
  readonly capability: JsonRecord;
  readonly fixtures: readonly JsonRecord[];
  readonly results: Readonly<Record<string, JsonRecord>>;
}
export type ProveExperienceClosureEvidence = ConsumerExperienceClosureEvidence;
export function isProveExperienceClosureInput(value: unknown): value is ProveExperienceClosureInput {
  const input = value as Partial<ProveExperienceClosureInput> | null;
  return !!input?.capability && Array.isArray(input.fixtures) && !!input.results;
}
export function isProveExperienceClosureEvidence(value: unknown): value is ProveExperienceClosureEvidence {
  const evidence = value as Partial<ProveExperienceClosureEvidence> | null;
  return evidence?.closureType === "consumer-experience-closure.v1" && typeof evidence.experienceId === "string" && Array.isArray(evidence.fixtures);
}
