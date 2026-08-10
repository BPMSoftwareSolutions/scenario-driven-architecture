import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveCrossApplyUiParityEvidence } from "./model.js";

export class ProveCrossApplyUiParityObligation implements ObligationEvaluator<ProveCrossApplyUiParityEvidence> {
  readonly obligationId = "every-ui-embodiment-preserves-semantic-and-presentation-experience-native-wiring-and-projected-origin";
  evaluate(evidence: ProveCrossApplyUiParityEvidence): ObligationDisposition {
    const satisfied = evidence.crossApplyDisposition === "CROSS_APPLY_UI_CONFORMANT" && evidence.experienceParity === "PASS";
    return {
      kind: satisfied ? "SATISFIED" : "NOT_SATISFIED",
      conditionEvidence: [{
        conditionId: "same-authority-closes-equivalent-experience-across-admitted-ui-embodiments",
        disposition: satisfied ? "SATISFIED" : "NOT_SATISFIED"
      }]
    };
  }
}
