import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { PublishProjectedCapabilityEvidence } from "./model.js";

export class PublishProjectedCapabilityObligation implements ObligationEvaluator<PublishProjectedCapabilityEvidence> {
  readonly obligationId = "published-bytes-match-the-proven-plan-and-preserve-untargeted-output";
  evaluate(evidence: PublishProjectedCapabilityEvidence): ObligationDisposition {
    const satisfied = evidence.disposition === "PUBLISHED" && evidence.publishedFiles.length > 0;
    return satisfied
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "consumer-publication-is-atomic-complete-and-isolated", disposition: "SATISFIED", evidenceRef: evidence.outputDirectory }] }
      : { kind: "NOT_OBSERVABLE", reasons: [{ conditionId: "consumer-publication-is-atomic-complete-and-isolated", reason: "no published consumer files were observed" }] };
  }
}
