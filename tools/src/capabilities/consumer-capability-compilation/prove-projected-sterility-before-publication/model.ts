import type { ConsumerProjectionPlan } from "../../../consumer-projection/model/consumer-projection-plan.js";
import type { MechanicalSterilityEvidence } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";

export interface ProveProjectedSterilityBeforePublicationInput { readonly plan: ConsumerProjectionPlan }
export type ProveProjectedSterilityBeforePublicationEvidence = MechanicalSterilityEvidence;
export function isProveProjectedSterilityBeforePublicationInput(value: unknown): value is ProveProjectedSterilityBeforePublicationInput {
  return (value as Partial<ProveProjectedSterilityBeforePublicationInput> | null)?.plan?.planType === "consumer-projection-plan.v1";
}
export function isProveProjectedSterilityBeforePublicationEvidence(value: unknown): value is ProveProjectedSterilityBeforePublicationEvidence {
  const evidence = value as Partial<ProveProjectedSterilityBeforePublicationEvidence> | null;
  return evidence?.conformanceType === "projected-artifact-mechanical-sterility.v1" &&
    Array.isArray(evidence.violations) && !!evidence.forbiddenExecutableMechanics;
}
