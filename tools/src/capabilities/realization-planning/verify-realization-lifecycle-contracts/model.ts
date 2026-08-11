import type { RealizationLifecycleFixture } from "../../../model/realization-lifecycle.js";

export type LifecycleContractFindingCode =
  | "AVAILABILITY_INCOHERENT"
  | "AVAILABILITY_PROOF_HISTORY_MISSING"
  | "EVICTION_COLD_AVAILABILITY_MISSING"
  | "LINEAGE_DIGEST_INVALID"
  | "LINEAGE_PROOF_MISMATCH"
  | "PROOF_INCOHERENT"
  | "PROOF_STAGE_EVIDENCE_MISSING"
  | "STAGE_EVIDENCE_CHAIN_INVALID";

export interface LifecycleContractFinding {
  readonly code: LifecycleContractFindingCode;
  readonly detail: string;
}

export interface RealizationLifecycleContractEvidence {
  readonly evidenceType: "sda-realization-lifecycle-contract-evidence.v1";
  readonly disposition: "COHERENT" | "BLOCKED";
  readonly artifactDigests: {
    readonly lineageDigest: string;
    readonly stageEvidenceDigests: readonly string[];
    readonly proofDigest: string;
    readonly availabilityDigest: string;
  };
  readonly findings: readonly LifecycleContractFinding[];
}

export function isRealizationLifecycleFixture(value: unknown): value is RealizationLifecycleFixture {
  if (!value || typeof value !== "object") return false;
  const fixture = value as Partial<RealizationLifecycleFixture>;
  return fixture.fixtureType === "sda-realization-lifecycle-fixture.v1" &&
    !!fixture.lineage && Array.isArray(fixture.stages) && fixture.stages.length > 0 &&
    !!fixture.proof && !!fixture.availability;
}

export function isRealizationLifecycleContractEvidence(value: unknown): value is RealizationLifecycleContractEvidence {
  if (!value || typeof value !== "object") return false;
  const evidence = value as Partial<RealizationLifecycleContractEvidence>;
  return evidence.evidenceType === "sda-realization-lifecycle-contract-evidence.v1" &&
    (evidence.disposition === "COHERENT" || evidence.disposition === "BLOCKED") &&
    !!evidence.artifactDigests && Array.isArray(evidence.findings) &&
    (evidence.disposition === "COHERENT" ? evidence.findings.length === 0 : evidence.findings.length > 0);
}
