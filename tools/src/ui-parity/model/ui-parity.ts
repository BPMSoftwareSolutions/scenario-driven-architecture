import type { JsonRecord } from "../../consumer-projection/model/consumer-workspace-facts.js";

export type UiEmbodimentTarget = "wpf" | "react";
export type UiDimension = "information" | "availability" | "validation" | "state" | "feedback" | "navigation" | "accessibility";
export type UiInteractionDisposition = "COMPLETED" | "BLOCKED_BY_VALIDATION" | "UNAVAILABLE" | "FAILED_TO_REALIZE";

export interface UiAuthorityIdentity extends JsonRecord {
  readonly identityType: "consumer-ui-authority-identity.v1";
  readonly authorityRef: string;
  readonly uiAuthorityType: "consumer-ui-authority.v1";
  readonly applicationId: string;
  readonly experienceConditionIds: readonly string[];
  readonly canonicalization: "recursive-key-order.v1";
  readonly authorityDigest: `sha256:${string}`;
}

export interface UiVectorStep extends JsonRecord {
  readonly stepId: string;
  readonly action: "set-state" | "invoke-action" | "observe";
  readonly target: string;
  readonly value?: unknown;
  readonly dimension?: UiDimension;
}

export interface UiVector extends JsonRecord {
  readonly vectorId: string;
  readonly purpose: string;
  readonly expectedDisposition: UiInteractionDisposition;
  readonly steps: readonly UiVectorStep[];
}

export interface UiVectorCorpus extends JsonRecord {
  readonly vectorCorpusType: "consumer-ui-vector-corpus.v1";
  readonly corpusId: string;
  readonly authorityIdentity: {
    readonly authorityRef: string;
    readonly authorityDigest: `sha256:${string}`;
  };
  readonly vectors: readonly UiVector[];
}

export interface UiExperienceCoverage extends JsonRecord {
  readonly coverageType: "consumer-ui-experience-coverage.v1";
  readonly authorityDigest: `sha256:${string}`;
  readonly vectorCorpusDigest: `sha256:${string}`;
  readonly conditions: readonly {
    readonly conditionId: string;
    readonly vectorIds: readonly string[];
  }[];
}

export interface UiObservation extends JsonRecord {
  readonly target: string;
  readonly value: unknown;
}

export type UiObservations = Readonly<Record<UiDimension, readonly UiObservation[]>>;

export interface UiStepTestimony extends JsonRecord {
  readonly stepId: string;
  readonly semanticAction: UiVectorStep["action"];
  readonly target: string;
  readonly interactionDisposition: UiInteractionDisposition;
  readonly observations: UiObservations;
}

export interface UiVectorTestimony extends JsonRecord {
  readonly vectorId: string;
  readonly interactionDisposition: UiInteractionDisposition;
  readonly steps: readonly UiStepTestimony[];
}

export interface UiTestimony extends JsonRecord {
  readonly testimonyType: "consumer-ui-testimony.v1";
  readonly applicationId: string;
  readonly embodimentTarget: UiEmbodimentTarget;
  readonly authorityDigest: `sha256:${string}`;
  readonly vectorCorpusDigest: `sha256:${string}`;
  readonly executableOrigin: "PROJECTED_ONLY";
  readonly vectorResults: readonly UiVectorTestimony[];
}

export interface UiRequiredInteraction extends JsonRecord {
  readonly semanticKind: "input" | "action";
  readonly refId: string;
}

export interface UiNativeRealization extends UiRequiredInteraction {
  readonly nativeRole: string;
  readonly nativeLocator: string;
}

export interface UiWiringConformance extends JsonRecord {
  readonly wiringConformanceType: "consumer-ui-wiring-conformance.v1";
  readonly applicationId: string;
  readonly embodimentTarget: UiEmbodimentTarget;
  readonly authorityDigest: `sha256:${string}`;
  readonly requiredInteractions: readonly UiRequiredInteraction[];
  readonly realizedInteractions: readonly UiNativeRealization[];
  readonly unboundRequiredInteractions: readonly UiRequiredInteraction[];
  readonly inventedInteractions: readonly UiNativeRealization[];
  readonly disposition: "PASS" | "FAIL";
}

export type UiParityGateId =
  | "AUTHORITY_IDENTITY" | "VECTOR_CORPUS_IDENTITY" | "INFORMATION_PARITY" | "AVAILABILITY_PARITY"
  | "STATE_PARITY" | "ACTION_PARITY" | "VALIDATION_PARITY" | "FEEDBACK_PARITY" | "NAVIGATION_PARITY"
  | "ACCESSIBILITY_PARITY" | "FRAMEWORK_WIRING_WPF" | "FRAMEWORK_WIRING_REACT"
  | "EXECUTABLE_ORIGIN_WPF" | "EXECUTABLE_ORIGIN_REACT" | "EXPERIENCE_PARITY";

export interface UiParityGate extends JsonRecord {
  readonly disposition: "PASS" | "FAIL" | "PROJECTED_ONLY";
  readonly findings: readonly string[];
}

export interface UiParityEvidence extends JsonRecord {
  readonly parityEvidenceType: "consumer-ui-parity-evidence.v1";
  readonly applicationId: string;
  readonly targets: readonly UiEmbodimentTarget[];
  readonly authorityDigest: `sha256:${string}`;
  readonly vectorCorpusDigest: `sha256:${string}`;
  readonly experienceCoverageDigest: `sha256:${string}`;
  readonly gates: Readonly<Record<UiParityGateId, UiParityGate>>;
  readonly crossApplyDisposition: "CROSS_APPLY_UI_CONFORMANT" | "CROSS_APPLY_UI_DIVERGENT";
  readonly experienceParity: "PASS" | "FAIL";
}
