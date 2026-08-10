import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveProjectedSterilityBeforePublicationEvidence } from "./model.js";

export class ProveProjectedSterilityBeforePublicationObligation implements ObligationEvaluator<ProveProjectedSterilityBeforePublicationEvidence> {
  readonly obligationId = "every-planned-executable-file-has-an-explicit-sterility-disposition";
  evaluate(evidence: ProveProjectedSterilityBeforePublicationEvidence): ObligationDisposition {
    return evidence.disposition === "PURE_PROJECTION_CONFORMS"
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "planned-consumer-executables-are-mechanically-sterile", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{
        conditionId: "planned-consumer-executables-are-mechanically-sterile",
        disposition: "NOT_SATISFIED",
        detail: JSON.stringify(evidence.violations)
      }] };
  }
}
