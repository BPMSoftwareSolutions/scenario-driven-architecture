import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { GovernedPlacementEvidence } from "./model.js";

const CONDITION_ID = "every-governed-document-is-correctly-placed-and-paired";

export class GovernedPlacementObligation implements ObligationEvaluator<GovernedPlacementEvidence> {
  readonly obligationId = "every-governed-document-is-correctly-placed-and-paired-or-has-a-finding";

  evaluate(evidence: GovernedPlacementEvidence): ObligationDisposition {
    return {
      kind: evidence.conforming ? "SATISFIED" : "NOT_SATISFIED",
      conditionEvidence: [{
        conditionId: CONDITION_ID,
        disposition: evidence.conforming ? "SATISFIED" : "NOT_SATISFIED",
        detail: evidence.conforming ? "all governed documents are correctly placed and paired" : `${evidence.violations.length} governed placement finding(s)`
      }]
    };
  }
}
