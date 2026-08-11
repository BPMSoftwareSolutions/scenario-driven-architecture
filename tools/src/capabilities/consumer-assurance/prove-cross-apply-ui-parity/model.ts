import type {
  UiAuthorityIdentity, UiExperienceCoverage, UiObjectModel, UiParityEvidence, UiPresentationTestimony, UiStructuralTestimony,
  UiTestimony, UiVectorCorpus, UiWiringConformance
} from "../../../ui-parity/model/ui-parity.js";

export interface ProveCrossApplyUiParityInput {
  readonly identity: UiAuthorityIdentity;
  readonly objectModel: UiObjectModel;
  readonly vectors: UiVectorCorpus;
  readonly coverage: UiExperienceCoverage;
  readonly wpfTestimony: UiTestimony;
  readonly reactTestimony: UiTestimony;
  readonly wpfPresentation: UiPresentationTestimony;
  readonly reactPresentation: UiPresentationTestimony;
  readonly wpfWiring: UiWiringConformance;
  readonly reactWiring: UiWiringConformance;
  readonly wpfStructure: UiStructuralTestimony;
  readonly reactStructure: UiStructuralTestimony;
}

export type ProveCrossApplyUiParityEvidence = UiParityEvidence;

export function isProveCrossApplyUiParityInput(value: unknown): value is ProveCrossApplyUiParityInput {
  const input = value as Partial<ProveCrossApplyUiParityInput> | null;
  return input?.identity?.identityType === "consumer-ui-authority-identity.v1" &&
    input.objectModel?.objectModelType === "consumer-ui-object-model.v1" &&
    input.vectors?.vectorCorpusType === "consumer-ui-vector-corpus.v1" &&
    input.coverage?.coverageType === "consumer-ui-experience-coverage.v1" &&
    input.wpfTestimony?.embodimentTarget === "wpf" && input.reactTestimony?.embodimentTarget === "react" &&
    input.wpfPresentation?.presentationTestimonyType === "consumer-ui-presentation-testimony.v1" && input.wpfPresentation.embodimentTarget === "wpf" &&
    input.reactPresentation?.presentationTestimonyType === "consumer-ui-presentation-testimony.v1" && input.reactPresentation.embodimentTarget === "react" &&
    input.wpfWiring?.embodimentTarget === "wpf" && input.reactWiring?.embodimentTarget === "react" &&
    input.wpfStructure?.structuralTestimonyType === "consumer-ui-structural-testimony.v1" && input.wpfStructure.embodimentTarget === "wpf" &&
    input.reactStructure?.structuralTestimonyType === "consumer-ui-structural-testimony.v1" && input.reactStructure.embodimentTarget === "react";
}

export function isProveCrossApplyUiParityEvidence(value: unknown): value is ProveCrossApplyUiParityEvidence {
  const evidence = value as Partial<ProveCrossApplyUiParityEvidence> | null;
  return evidence?.parityEvidenceType === "consumer-ui-parity-evidence.v1" && evidence.gates !== undefined;
}
