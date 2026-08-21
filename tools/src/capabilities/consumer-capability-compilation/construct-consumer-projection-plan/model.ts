import type { CanonicalScenarioGraphEvidence } from "../../../consumer-projection/model/canonical-consumer-capability.js";
import type { ConsumerProjectionPlanEvidence } from "../../../consumer-projection/model/consumer-projection-plan.js";
import type { PlatformResponsibilityResolutionEvidence } from "../../../consumer-projection/model/platform-responsibility-resolution.js";
import type {
  ConsumerCrossApplyProofProfile,
  ConsumerProjectionTarget,
  ConsumerSourceAdmissionEvidence
} from "../../../consumer-projection/model/consumer-workspace-facts.js";

export interface ConstructConsumerProjectionPlanInput {
  readonly sourceAdmission: ConsumerSourceAdmissionEvidence;
  readonly graph: CanonicalScenarioGraphEvidence;
  readonly responsibilityEvidence: PlatformResponsibilityResolutionEvidence;
  readonly targets: readonly ConsumerProjectionTarget[];
  readonly preserveUntargeted: boolean;
  readonly proofProfile?: ConsumerCrossApplyProofProfile;
}
export type ConstructConsumerProjectionPlanEvidence = ConsumerProjectionPlanEvidence;
export function isConstructConsumerProjectionPlanInput(value: unknown): value is ConstructConsumerProjectionPlanInput {
  const input = value as Partial<ConstructConsumerProjectionPlanInput> | null;
  return input?.sourceAdmission?.evidenceType === "consumer-source-admission-evidence.v1" &&
    input.graph?.evidenceType === "canonical-consumer-scenario-graph-evidence.v1" &&
    input.responsibilityEvidence?.evidenceType === "platform-responsibility-resolution-evidence.v1" &&
    Array.isArray(input.targets) && typeof input.preserveUntargeted === "boolean" &&
    (input.proofProfile === undefined || input.proofProfile.proofProfileType === "consumer-cross-apply-proof-profile.v1");
}
export function isConstructConsumerProjectionPlanEvidence(value: unknown): value is ConstructConsumerProjectionPlanEvidence {
  const evidence = value as Partial<ConstructConsumerProjectionPlanEvidence> | null;
  return evidence?.evidenceType === "consumer-projection-plan-evidence.v1" && evidence.plan?.planType === "consumer-projection-plan.v1" &&
    Array.isArray(evidence.plan.files) && !!evidence.capability && !!evidence.queries;
}
