import type {
  LanguageMechanicProfileResolution,
  MechanicConformanceFacts
} from "../../../consumer-projection/model/platform-mechanic-conformance.js";

export type DeterminePlatformMechanicConformanceInput = MechanicConformanceFacts;
export type DeterminePlatformMechanicConformanceEvidence = LanguageMechanicProfileResolution;
export function isDeterminePlatformMechanicConformanceInput(value: unknown): value is DeterminePlatformMechanicConformanceInput {
  const input = value as Partial<DeterminePlatformMechanicConformanceInput> | null;
  return !!input?.authority && !!input.catalog && Array.isArray(input.bindings) && !!input.observations && !!input.currentProofDigests &&
    !!input.kernelAdmissions && input.availableCapabilityIds instanceof Set;
}
export function isDeterminePlatformMechanicConformanceEvidence(value: unknown): value is DeterminePlatformMechanicConformanceEvidence {
  const evidence = value as Partial<DeterminePlatformMechanicConformanceEvidence> | null;
  return evidence?.resolutionType === "sda-language-mechanic-profile-resolution.v1" && typeof evidence.profileId === "string" && Array.isArray(evidence.languages);
}
