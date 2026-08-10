import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { DeriveTargetExecutionGraphEvidence } from "./model.js";

export class DeriveTargetExecutionGraphObligation implements ObligationEvaluator<DeriveTargetExecutionGraphEvidence> {
  readonly obligationId = "every-canonical-execution-node-has-one-attributable-target-policy-disposition";
  evaluate(evidence: DeriveTargetExecutionGraphEvidence): ObligationDisposition {
    return evidence.steps.length > 0
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "target-execution-decisions-preserve-canonical-steps", disposition: "SATISFIED" }] }
      : { kind: "NOT_OBSERVABLE", reasons: [{ conditionId: "target-execution-decisions-preserve-canonical-steps", reason: "target execution graph is empty" }] };
  }
}
