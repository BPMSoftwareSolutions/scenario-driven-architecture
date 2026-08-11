import type { UiAuthorityIdentity, UiClaimantEvidence, UiExperienceCoverage, UiObjectModel, UiParityEvidence, UiVectorCorpus } from "../../../ui-parity/model/ui-parity.js";

export interface ProveCrossApplyUiParityInput {
  readonly identity: UiAuthorityIdentity;
  readonly objectModel: UiObjectModel;
  readonly vectors: UiVectorCorpus;
  readonly coverage: UiExperienceCoverage;
  readonly claimants: readonly UiClaimantEvidence[];
}

export type ProveCrossApplyUiParityEvidence = UiParityEvidence;

export function isProveCrossApplyUiParityInput(value: unknown): value is ProveCrossApplyUiParityInput {
  const input = value as Partial<ProveCrossApplyUiParityInput> | null;
  return input?.identity?.identityType === "consumer-ui-authority-identity.v1" &&
    input.objectModel?.objectModelType === "consumer-ui-object-model.v1" &&
    input.vectors?.vectorCorpusType === "consumer-ui-vector-corpus.v1" &&
    input.coverage?.coverageType === "consumer-ui-experience-coverage.v1" && Array.isArray(input.claimants) && input.claimants.length >= 2 &&
    input.claimants.every((claimant) => claimant.target === claimant.testimony?.embodimentTarget &&
      claimant.target === claimant.presentation?.embodimentTarget && claimant.target === claimant.wiring?.embodimentTarget &&
      claimant.target === claimant.structure?.embodimentTarget && claimant.testimony?.testimonyType === "consumer-ui-testimony.v1" &&
      claimant.presentation?.presentationTestimonyType === "consumer-ui-presentation-testimony.v1" &&
      claimant.wiring?.wiringConformanceType === "consumer-ui-wiring-conformance.v1" &&
      claimant.structure?.structuralTestimonyType === "consumer-ui-structural-testimony.v1");
}

export function isProveCrossApplyUiParityEvidence(value: unknown): value is ProveCrossApplyUiParityEvidence {
  const evidence = value as Partial<ProveCrossApplyUiParityEvidence> | null;
  return evidence?.parityEvidenceType === "consumer-ui-parity-evidence.v1" && evidence.gates !== undefined && evidence.targetGates !== undefined;
}
