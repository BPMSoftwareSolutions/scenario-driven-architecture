export interface ProofDigestArtifact {
  readonly proofInputDigest?: string;
}

export function isSha256Digest(value: unknown): value is string {
  return typeof value === "string" && /^sha256:[0-9a-f]{64}$/.test(value);
}

export function evidenceIsCurrent(
  expectedProofInputDigest: string,
  artifact: ProofDigestArtifact | null | undefined
): boolean {
  return isSha256Digest(expectedProofInputDigest) &&
    isSha256Digest(artifact?.proofInputDigest) &&
    artifact.proofInputDigest === expectedProofInputDigest;
}
