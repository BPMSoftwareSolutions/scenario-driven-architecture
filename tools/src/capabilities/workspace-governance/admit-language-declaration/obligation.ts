import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { LanguageDeclarationEvidence } from "./model.js";

const CONDITION_ID = "every-required-declaration-element-has-an-explicit-disposition";

export class LanguageDeclarationObligation implements ObligationEvaluator<LanguageDeclarationEvidence> {
  readonly obligationId = "every-required-declaration-element-has-an-explicit-disposition";

  evaluate(evidence: LanguageDeclarationEvidence): ObligationDisposition {
    if (evidence.conformanceClaimErrors.includes("conformance manifest not found")) {
      return {
        kind: "NOT_OBSERVABLE",
        reasons: [{ conditionId: CONDITION_ID, reason: "conformance manifest not found" }]
      };
    }
    const satisfied = evidence.bindingValid && evidence.conformanceClaimValid;
    return {
      kind: satisfied ? "SATISFIED" : "NOT_SATISFIED",
      conditionEvidence: [{
        conditionId: CONDITION_ID,
        disposition: satisfied ? "SATISFIED" : "NOT_SATISFIED",
        evidenceRef: evidence.manifestPath
      }]
    };
  }
}
