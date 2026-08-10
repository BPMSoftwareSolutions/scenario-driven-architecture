import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { StageProjectedCandidateEvidence } from "./model.js";
export class StageProjectedCandidateObligation implements ObligationEvaluator<StageProjectedCandidateEvidence> {
  readonly obligationId = "staging-does-not-modify-the-admitted-implementation";
  evaluate(evidence: StageProjectedCandidateEvidence): ObligationDisposition {
    const satisfied = evidence.stagingDirectory.length > 0 && !evidence.admittedBytesModified;
    return { kind: satisfied ? "SATISFIED" : "NOT_SATISFIED", conditionEvidence: [{ conditionId: "candidate-is-staged-outside-the-admitted-destination", disposition: satisfied ? "SATISFIED" : "NOT_SATISFIED" }] };
  }
}
