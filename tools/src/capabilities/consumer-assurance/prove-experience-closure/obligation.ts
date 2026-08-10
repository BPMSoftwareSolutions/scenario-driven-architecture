import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveExperienceClosureEvidence } from "./model.js";
export class ProveExperienceClosureObligation implements ObligationEvaluator<ProveExperienceClosureEvidence> {
  readonly obligationId = "every-promised-experience-condition-has-an-explicit-observation-disposition";
  evaluate(evidence: ProveExperienceClosureEvidence): ObligationDisposition {
    return evidence.disposition === "OBSERVABLY_TRUE"
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "consumer-experience-is-realized-by-observed-runtime-outcomes", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{ conditionId: "consumer-experience-is-realized-by-observed-runtime-outcomes", disposition: "NOT_SATISFIED" }] };
  }
}
