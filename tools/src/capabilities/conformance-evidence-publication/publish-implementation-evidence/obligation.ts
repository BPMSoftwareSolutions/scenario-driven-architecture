import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { PublishImplementationEvidenceEvidence } from "./model.js";

export class PublishImplementationEvidenceObligation implements ObligationEvaluator<PublishImplementationEvidenceEvidence> {
  readonly obligationId = "published-evidence-includes-source-inputs-environment-dispositions-and-digest";

  evaluate(evidence: PublishImplementationEvidenceEvidence): ObligationDisposition {
    const satisfied = evidence.conformanceType === "scenario-kernel-admission-result.v1" &&
      /^sha256:[0-9a-f]{64}$/.test(evidence.proofInputDigest) &&
      !Number.isNaN(Date.parse(evidence.generatedAt)) &&
      evidence.obligations.length > 0 &&
      evidence.obligations.every((item) =>
        item.scenarioId.length > 0 && item.obligationId.length > 0 && item.evidenceRef.length > 0);
    return {
      kind: satisfied ? "SATISFIED" : "NOT_SATISFIED",
      conditionEvidence: [{
        conditionId: "published-artifact-is-current-attributable-and-complete",
        disposition: satisfied ? "SATISFIED" : "NOT_SATISFIED"
      }]
    };
  }
}
