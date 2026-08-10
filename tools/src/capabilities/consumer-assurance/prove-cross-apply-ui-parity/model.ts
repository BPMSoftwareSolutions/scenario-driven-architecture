import type {
  UiAuthorityIdentity, UiExperienceCoverage, UiParityEvidence, UiTestimony, UiVectorCorpus, UiWiringConformance
} from "../../../ui-parity/model/ui-parity.js";

export interface ProveCrossApplyUiParityInput {
  readonly identity: UiAuthorityIdentity;
  readonly vectors: UiVectorCorpus;
  readonly coverage: UiExperienceCoverage;
  readonly wpfTestimony: UiTestimony;
  readonly reactTestimony: UiTestimony;
  readonly wpfWiring: UiWiringConformance;
  readonly reactWiring: UiWiringConformance;
}

export type ProveCrossApplyUiParityEvidence = UiParityEvidence;

export function isProveCrossApplyUiParityInput(value: unknown): value is ProveCrossApplyUiParityInput {
  const input = value as Partial<ProveCrossApplyUiParityInput> | null;
  return input?.identity?.identityType === "consumer-ui-authority-identity.v1" &&
    input.vectors?.vectorCorpusType === "consumer-ui-vector-corpus.v1" &&
    input.coverage?.coverageType === "consumer-ui-experience-coverage.v1" &&
    input.wpfTestimony?.embodimentTarget === "wpf" && input.reactTestimony?.embodimentTarget === "react" &&
    input.wpfWiring?.embodimentTarget === "wpf" && input.reactWiring?.embodimentTarget === "react";
}

export function isProveCrossApplyUiParityEvidence(value: unknown): value is ProveCrossApplyUiParityEvidence {
  const evidence = value as Partial<ProveCrossApplyUiParityEvidence> | null;
  return evidence?.parityEvidenceType === "consumer-ui-parity-evidence.v1" && evidence.gates !== undefined;
}
