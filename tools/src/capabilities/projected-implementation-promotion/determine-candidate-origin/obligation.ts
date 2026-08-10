import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { CandidateOriginEvidence } from "./model.js";
export class DetermineCandidateOriginObligation implements ObligationEvaluator<CandidateOriginEvidence> {
  readonly obligationId = "every-candidate-file-has-an-explicit-origin";
  evaluate(evidence: CandidateOriginEvidence): ObligationDisposition {
    return evidence.origin === "UNKNOWN" ? { kind: "NOT_OBSERVABLE", reasons: [{ conditionId: "candidate-origin-is-attributable", reason: "candidate has no attributable files" }] } : { kind: "SATISFIED", conditionEvidence: [{ conditionId: "candidate-origin-is-attributable", disposition: "SATISFIED" }] };
  }
}
