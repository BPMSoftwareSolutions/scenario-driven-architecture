import type { ConsumerProjectionPlan } from "../../../consumer-projection/model/consumer-projection-plan.js";
import type { MechanicalSterilityEvidence } from "../../../consumer-projection/proof/mechanical-sterility-evaluator.js";
export interface ProveMechanicalSterilityInput { readonly plan: ConsumerProjectionPlan }
export type ProveMechanicalSterilityEvidence = MechanicalSterilityEvidence;
export function isProveMechanicalSterilityInput(value: unknown): value is ProveMechanicalSterilityInput {
  return (value as Partial<ProveMechanicalSterilityInput> | null)?.plan?.planType === "consumer-projection-plan.v1";
}
export function isProveMechanicalSterilityEvidence(value: unknown): value is ProveMechanicalSterilityEvidence {
  return (value as Partial<ProveMechanicalSterilityEvidence> | null)?.conformanceType === "projected-artifact-mechanical-sterility.v1";
}
