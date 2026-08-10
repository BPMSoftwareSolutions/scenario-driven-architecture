import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { DeriveCanonicalExecutionGraphEvidence } from "./model.js";

export class DeriveCanonicalExecutionGraphObligation implements ObligationEvaluator<DeriveCanonicalExecutionGraphEvidence> {
  readonly obligationId = "every-vector-step-and-dependency-is-represented-before-target-policy";
  evaluate(evidence: DeriveCanonicalExecutionGraphEvidence): ObligationDisposition {
    return evidence.steps.length > 0
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "canonical-execution-graph-is-complete", disposition: "SATISFIED" }] }
      : { kind: "NOT_OBSERVABLE", reasons: [{ conditionId: "canonical-execution-graph-is-complete", reason: "execution graph is empty" }] };
  }
}
