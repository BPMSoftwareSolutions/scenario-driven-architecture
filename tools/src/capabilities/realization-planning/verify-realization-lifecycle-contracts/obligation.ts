import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { RealizationLifecycleContractEvidence } from "./model.js";

export class VerifyRealizationLifecycleContractsObligation implements ObligationEvaluator<RealizationLifecycleContractEvidence> {
  readonly obligationId = "lifecycle-artifacts-preserve-causal-and-independent-lifetimes";

  evaluate(evidence: RealizationLifecycleContractEvidence): ObligationDisposition {
    return evidence.disposition === "COHERENT"
      ? {
        kind: "SATISFIED",
        conditionEvidence: [{
          conditionId: "lineage-stage-proof-and-availability-contracts-are-content-addressed-and-coherent",
          disposition: "SATISFIED"
        }]
      }
      : {
        kind: "NOT_SATISFIED",
        conditionEvidence: evidence.findings.map((finding) => ({
          conditionId: "lineage-stage-proof-and-availability-contracts-are-content-addressed-and-coherent",
          disposition: "NOT_SATISFIED",
          detail: `${finding.code}: ${finding.detail}`
        }))
      };
  }
}
