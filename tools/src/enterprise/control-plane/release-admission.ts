import type { ClockPort } from "../../ports/infrastructure-ports.js";

export interface GateEvidence {
  readonly gate: string;
  readonly disposition: "SATISFIED" | "NOT_SATISFIED" | "NOT_OBSERVABLE";
  readonly evidenceRef: string;
  readonly digest: string;
}

export interface ReleaseAdmission {
  readonly admissionType: "sda-release-admission.v1";
  readonly environment: string;
  readonly bundleDigest: string;
  readonly requiredGates: readonly string[];
  readonly gateEvidence: readonly GateEvidence[];
  readonly disposition: "RELEASE_ADMITTED" | "RELEASE_BLOCKED";
  readonly decidedAt: string;
}

export function evaluateReleaseAdmission(options: {
  readonly environment: string;
  readonly bundleDigest: string;
  readonly requiredGates: readonly string[];
  readonly gateEvidence: readonly GateEvidence[];
  readonly clock: ClockPort;
}): ReleaseAdmission {
  const evidenceByGate = new Map(options.gateEvidence.map((evidence) => [evidence.gate, evidence]));
  const admitted = options.requiredGates.every((gate) =>
    evidenceByGate.get(gate)?.disposition === "SATISFIED");
  return {
    admissionType: "sda-release-admission.v1",
    environment: options.environment,
    bundleDigest: options.bundleDigest,
    requiredGates: [...options.requiredGates],
    gateEvidence: [...options.gateEvidence],
    disposition: admitted ? "RELEASE_ADMITTED" : "RELEASE_BLOCKED",
    decidedAt: options.clock.now()
  };
}
