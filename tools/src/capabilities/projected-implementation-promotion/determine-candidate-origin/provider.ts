import type { ResponsibilityProvider } from "../../../ports/capability-ports.js";
import type { CandidateOriginEvidence, DetermineCandidateOriginInput } from "./model.js";
export class DetermineCandidateOriginProvider implements ResponsibilityProvider<DetermineCandidateOriginInput, CandidateOriginEvidence> {
  readonly responsibilityId = "derive-candidate-source-origin";
  async execute(input: DetermineCandidateOriginInput): Promise<CandidateOriginEvidence> {
    const projectedCount = input.plan.files.filter((file) => file.sourcePointers.length > 0).length;
    const handWrittenCount = input.plan.files.length - projectedCount;
    return { origin: projectedCount && handWrittenCount ? "MIXED" : projectedCount ? "PROJECTED" : handWrittenCount ? "HAND_AUTHORED" : "UNKNOWN", projectedCount, handWrittenCount };
  }
}
