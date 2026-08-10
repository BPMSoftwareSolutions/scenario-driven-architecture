import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { PromotionEvidence } from "./model.js";
export class PromoteProvenImplementationObligation implements ObligationEvaluator<PromotionEvidence> {
  readonly obligationId = "publication-is-atomic-and-manifest-matches-promoted-bytes";
  evaluate(evidence: PromotionEvidence): ObligationDisposition {
    const satisfied = evidence.proofConforming && evidence.committed && evidence.exactManifest;
    return { kind: satisfied ? "SATISFIED" : "NOT_SATISFIED", conditionEvidence: [{ conditionId: "proven-plan-is-atomically-published-with-exact-manifest", disposition: satisfied ? "SATISFIED" : "NOT_SATISFIED" }] };
  }
}
