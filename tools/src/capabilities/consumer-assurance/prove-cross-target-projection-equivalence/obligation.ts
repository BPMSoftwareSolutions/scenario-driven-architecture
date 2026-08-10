import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveCrossTargetProjectionEquivalenceEvidence } from "./model.js";
export class ProveCrossTargetProjectionEquivalenceObligation implements ObligationEvaluator<ProveCrossTargetProjectionEquivalenceEvidence> {
  readonly obligationId = "every-fixture-has-an-explicit-equivalence-disposition-for-every-target";
  evaluate(evidence: ProveCrossTargetProjectionEquivalenceEvidence): ObligationDisposition {
    return evidence.disposition === "BEHAVIORALLY_EQUIVALENT"
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "all-projected-targets-preserve-outcome-and-lineage", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{ conditionId: "all-projected-targets-preserve-outcome-and-lineage", disposition: "NOT_SATISFIED" }] };
  }
}
