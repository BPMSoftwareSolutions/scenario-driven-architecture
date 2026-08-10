import type { ConsumerSourceAdmissionEvidence, ConsumerWorkspaceFacts } from "../../../consumer-projection/model/consumer-workspace-facts.js";

export interface AdmitConsumerSourceFactsInput { readonly facts: ConsumerWorkspaceFacts }
export type AdmitConsumerSourceFactsEvidence = ConsumerSourceAdmissionEvidence;

export function isAdmitConsumerSourceFactsInput(value: unknown): value is AdmitConsumerSourceFactsInput {
  const input = value as Partial<AdmitConsumerSourceFactsInput> | null;
  return !!input?.facts && input.facts.factsType === "consumer-workspace-facts.v1" && typeof input.facts.workspaceRoot === "string";
}

export function isAdmitConsumerSourceFactsEvidence(value: unknown): value is AdmitConsumerSourceFactsEvidence {
  const evidence = value as Partial<AdmitConsumerSourceFactsEvidence> | null;
  return evidence?.evidenceType === "consumer-source-admission-evidence.v1" && evidence.disposition === "ADMITTED" &&
    Array.isArray(evidence.sourceFacts) && !!evidence.facts;
}
