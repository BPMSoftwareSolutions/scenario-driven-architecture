import type { CanonicalScenarioGraphEvidence } from "../../../consumer-projection/model/canonical-consumer-capability.js";
import type { PlatformResponsibilityResolutionEvidence } from "../../../consumer-projection/model/platform-responsibility-resolution.js";
import type { ConsumerProjectionTarget, ConsumerSourceAdmissionEvidence } from "../../../consumer-projection/model/consumer-workspace-facts.js";

export interface ResolvePlatformResponsibilitiesInput {
  readonly sourceAdmission: ConsumerSourceAdmissionEvidence;
  readonly graph: CanonicalScenarioGraphEvidence;
  readonly targets: readonly ConsumerProjectionTarget[];
}
export type ResolvePlatformResponsibilitiesEvidence = PlatformResponsibilityResolutionEvidence;
export function isResolvePlatformResponsibilitiesInput(value: unknown): value is ResolvePlatformResponsibilitiesInput {
  const input = value as Partial<ResolvePlatformResponsibilitiesInput> | null;
  return input?.sourceAdmission?.evidenceType === "consumer-source-admission-evidence.v1" &&
    input.graph?.evidenceType === "canonical-consumer-scenario-graph-evidence.v1" && Array.isArray(input.targets) && input.targets.length > 0;
}
export function isResolvePlatformResponsibilitiesEvidence(value: unknown): value is ResolvePlatformResponsibilitiesEvidence {
  const evidence = value as Partial<ResolvePlatformResponsibilitiesEvidence> | null;
  return evidence?.evidenceType === "platform-responsibility-resolution-evidence.v1" && !!evidence.resolutions &&
    Array.isArray(evidence.admittedPlatformCapabilities) && (evidence.disposition === "RESOLVED" || evidence.disposition === "MISSING");
}
