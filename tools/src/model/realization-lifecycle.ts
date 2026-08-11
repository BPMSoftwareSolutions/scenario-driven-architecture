import { sha256Digest } from "../enterprise/control-plane/canonical-json.js";

export type RealizationProofDisposition = "SATISFIED" | "NOT_SATISFIED" | "NOT_OBSERVABLE";

export interface CausalRealizationLineage {
  readonly lineageType: "sda-causal-realization-lineage.v1";
  readonly lineageId: string;
  readonly targetRealizationId: string;
  readonly realizationId: string;
  readonly planId: string;
  readonly planDigest: string;
  readonly target: { readonly targetId: string; readonly environmentProfileDigest: string };
  readonly policyDecisionDigest: string;
  readonly lineageDigest: string;
  readonly [member: string]: unknown;
}

export interface RealizationStageEvidence {
  readonly stageEvidenceType: "sda-realization-stage-evidence.v1";
  readonly stageEvidenceId: string;
  readonly realizationId: string;
  readonly targetRealizationId: string;
  readonly targetId: string;
  readonly stage: "ADMISSION" | "RESOLUTION" | "PROJECTION" | "DISPATCH" | "APPLY" | "OBSERVATION" | "PROOF" | "EVICTION";
  readonly disposition: "SUCCEEDED" | "BLOCKED" | "FAILED" | "NOT_OBSERVABLE" | "SKIPPED";
  readonly sequence: number;
  readonly startedAt: string;
  readonly completedAt: string;
  readonly previousStageEvidenceDigest: string | null;
  readonly evidenceDigest: string;
  readonly [member: string]: unknown;
}

export interface RealizationTargetProof {
  readonly targetId: string;
  readonly targetRealizationId: string;
  readonly lineageDigest: string;
  readonly lineageDisposition: "COMPLETE" | "INCOMPLETE";
  readonly obligations: readonly { readonly disposition: RealizationProofDisposition }[];
  readonly experiences: readonly { readonly disposition: RealizationProofDisposition }[];
  readonly disposition: RealizationProofDisposition;
  readonly [member: string]: unknown;
}

export interface RealizationProof {
  readonly proofType: "sda-realization-proof.v1";
  readonly proofId: string;
  readonly realizationId: string;
  readonly planId: string;
  readonly planDigest: string;
  readonly targetProofs: readonly RealizationTargetProof[];
  readonly crossTargetEquivalence: {
    readonly disposition: RealizationProofDisposition | "NOT_APPLICABLE";
  };
  readonly aggregateDisposition: RealizationProofDisposition;
  readonly stageEvidenceDigests: readonly string[];
  readonly proofDigest: string;
  readonly [member: string]: unknown;
}

export interface CapabilityAvailability {
  readonly availabilityType: "sda-capability-availability.v1";
  readonly capabilityRegistration: {
    readonly registrationId: string;
    readonly registrationDigest: string;
    readonly state: "REGISTERED" | "DEPRECATED" | "REVOKED";
  };
  readonly eligible: boolean;
  readonly state: "COLD" | "APPLYING" | "ACTIVE" | "PROVED" | "DEGRADED" | "UNAVAILABLE" | "REVOKED";
  readonly activeTargetRealizationIds: readonly string[];
  readonly latestProof: null | {
    readonly proofId: string;
    readonly proofDigest: string;
    readonly disposition: RealizationProofDisposition;
  };
  readonly derivationInputDigests: readonly string[];
  readonly availabilityDigest: string;
  readonly [member: string]: unknown;
}

export interface RealizationLifecycleFixture {
  readonly fixtureType: "sda-realization-lifecycle-fixture.v1";
  readonly lineage: CausalRealizationLineage;
  readonly stages: readonly RealizationStageEvidence[];
  readonly proof: RealizationProof;
  readonly availability: CapabilityAvailability;
}

export function digestLifecycleArtifact(value: object, digestField: string): string {
  const digestable = { ...(value as Record<string, unknown>) };
  delete digestable[digestField];
  return sha256Digest(digestable);
}

export function stageEvidenceChainIsCoherent(stages: readonly RealizationStageEvidence[]): boolean {
  if (stages.length === 0) return false;
  const ordered = [...stages].sort((left, right) => left.sequence - right.sequence);
  if (new Set(ordered.map((stage) => stage.sequence)).size !== ordered.length) return false;
  for (const [index, stage] of ordered.entries()) {
    if (stage.evidenceDigest !== digestLifecycleArtifact(stage, "evidenceDigest") ||
        stage.startedAt > stage.completedAt) return false;
    const previous = ordered[index - 1];
    if (index === 0 ? stage.previousStageEvidenceDigest !== null :
      stage.previousStageEvidenceDigest !== previous?.evidenceDigest) return false;
    if (previous && (stage.realizationId !== previous.realizationId ||
        stage.targetRealizationId !== previous.targetRealizationId)) return false;
  }
  return true;
}

export function realizationProofIsCoherent(proof: RealizationProof): boolean {
  if (proof.proofDigest !== digestLifecycleArtifact(proof, "proofDigest") || proof.targetProofs.length === 0) return false;
  const targetSatisfied = proof.targetProofs.every((target) =>
    target.disposition === "SATISFIED" &&
    target.lineageDisposition === "COMPLETE" &&
    target.obligations.length > 0 && target.obligations.every((item) => item.disposition === "SATISFIED") &&
    target.experiences.length > 0 && target.experiences.every((item) => item.disposition === "SATISFIED"));
  if (proof.aggregateDisposition === "SATISFIED") {
    const equivalenceSatisfied = proof.targetProofs.length === 1
      ? proof.crossTargetEquivalence.disposition === "NOT_APPLICABLE"
      : proof.crossTargetEquivalence.disposition === "SATISFIED";
    return targetSatisfied && equivalenceSatisfied;
  }
  return !targetSatisfied || proof.crossTargetEquivalence.disposition === "NOT_SATISFIED" ||
    proof.crossTargetEquivalence.disposition === "NOT_OBSERVABLE";
}

export function capabilityAvailabilityIsCoherent(availability: CapabilityAvailability): boolean {
  if (availability.availabilityDigest !== digestLifecycleArtifact(availability, "availabilityDigest")) return false;
  if (availability.state === "COLD") {
    return availability.capabilityRegistration.state === "REGISTERED" && availability.eligible &&
      availability.activeTargetRealizationIds.length === 0;
  }
  if (availability.state === "REVOKED") {
    return availability.capabilityRegistration.state === "REVOKED" && !availability.eligible &&
      availability.activeTargetRealizationIds.length === 0;
  }
  if (["APPLYING", "ACTIVE", "PROVED", "DEGRADED"].includes(availability.state)) {
    return availability.activeTargetRealizationIds.length > 0;
  }
  return true;
}
