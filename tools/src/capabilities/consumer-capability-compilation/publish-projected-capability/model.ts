import type { ConsumerProjectionPlan, ConsumerPublicationEvidence } from "../../../consumer-projection/model/consumer-projection-plan.js";
import type { MechanicalSterilityEvidence } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";

export interface PublishProjectedCapabilityInput {
  readonly plan: ConsumerProjectionPlan;
  readonly sterility: MechanicalSterilityEvidence;
  readonly failureInjection?: "before-publish";
}
export type PublishProjectedCapabilityEvidence = ConsumerPublicationEvidence;
export function isPublishProjectedCapabilityInput(value: unknown): value is PublishProjectedCapabilityInput {
  const input = value as Partial<PublishProjectedCapabilityInput> | null;
  return input?.plan?.planType === "consumer-projection-plan.v1" && input.sterility?.conformanceType === "projected-artifact-mechanical-sterility.v1";
}
export function isPublishProjectedCapabilityEvidence(value: unknown): value is PublishProjectedCapabilityEvidence {
  const evidence = value as Partial<PublishProjectedCapabilityEvidence> | null;
  return evidence?.evidenceType === "consumer-capability-publication-evidence.v1" && evidence.disposition === "PUBLISHED" &&
    typeof evidence.outputDirectory === "string" && Array.isArray(evidence.publishedFiles);
}
