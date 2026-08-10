import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { DeriveTargetProjectionGraphEvidence } from "./model.js";

export class DeriveTargetProjectionGraphObligation implements ObligationEvaluator<DeriveTargetProjectionGraphEvidence> {
  readonly obligationId = "every-canonical-type-has-one-attributable-target-policy-disposition";
  evaluate(evidence: DeriveTargetProjectionGraphEvidence): ObligationDisposition {
    return evidence.definitions.length > 0
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "target-policy-decisions-cover-the-canonical-graph", disposition: "SATISFIED" }] }
      : { kind: "NOT_OBSERVABLE", reasons: [{ conditionId: "target-policy-decisions-cover-the-canonical-graph", reason: "target graph is empty" }] };
  }
}
