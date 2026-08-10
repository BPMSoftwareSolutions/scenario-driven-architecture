import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveMechanicalSterilityEvidence } from "./model.js";
export class ProveMechanicalSterilityObligation implements ObligationEvaluator<ProveMechanicalSterilityEvidence> {
  readonly obligationId = "every-projected-artifact-is-mechanical-or-has-a-precise-violation";
  evaluate(evidence: ProveMechanicalSterilityEvidence): ObligationDisposition {
    return evidence.disposition === "PURE_PROJECTION_CONFORMS"
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "projected-executable-files-contain-no-hidden-mechanics", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{ conditionId: "projected-executable-files-contain-no-hidden-mechanics", disposition: "NOT_SATISFIED", detail: JSON.stringify(evidence.violations) }] };
  }
}
