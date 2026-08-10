import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { PreservationEvidence } from "./model.js";
export class PreserveAdmittedProjectionObligation implements ObligationEvaluator<PreservationEvidence> {
  readonly obligationId = "previously-admitted-and-untargeted-artifacts-remain-byte-identical";
  evaluate(evidence: PreservationEvidence): ObligationDisposition {
    return { kind: evidence.preserved ? "SATISFIED" : "NOT_SATISFIED", conditionEvidence: [{ conditionId: "failed-regeneration-preserves-admitted-bytes", disposition: evidence.preserved ? "SATISFIED" : "NOT_SATISFIED" }] };
  }
}
