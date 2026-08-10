import type { CanonicalScenarioGraphEvidence } from "../../../consumer-projection/model/canonical-consumer-capability.js";
import type { ConsumerSourceAdmissionEvidence } from "../../../consumer-projection/model/consumer-workspace-facts.js";

export interface ComposeCanonicalScenarioGraphInput { readonly sourceAdmission: ConsumerSourceAdmissionEvidence }
export type ComposeCanonicalScenarioGraphEvidence = CanonicalScenarioGraphEvidence;

export function isComposeCanonicalScenarioGraphInput(value: unknown): value is ComposeCanonicalScenarioGraphInput {
  return (value as Partial<ComposeCanonicalScenarioGraphInput> | null)?.sourceAdmission?.evidenceType === "consumer-source-admission-evidence.v1";
}
export function isComposeCanonicalScenarioGraphEvidence(value: unknown): value is ComposeCanonicalScenarioGraphEvidence {
  const evidence = value as Partial<ComposeCanonicalScenarioGraphEvidence> | null;
  return evidence?.evidenceType === "canonical-consumer-scenario-graph-evidence.v1" && !!evidence.capability &&
    Array.isArray(evidence.scenarios) && Array.isArray(evidence.transitions) && Array.isArray(evidence.sourceRefs);
}
