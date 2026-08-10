import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ExecutionVectorAdmissionEvidence } from "./model.js";
export class ExecutionVectorAdmissionObligation implements ObligationEvaluator<ExecutionVectorAdmissionEvidence> {
  readonly obligationId = "every-declared-step-and-ordering-constraint-is-admitted";
  evaluate(evidence: ExecutionVectorAdmissionEvidence): ObligationDisposition {
    if (!evidence.found) return { kind: "NOT_OBSERVABLE", reasons: [{ conditionId: "canonical-execution-vector-is-schema-admitted", reason: evidence.errors[0] ?? "execution vector unavailable" }] };
    return { kind: evidence.valid ? "SATISFIED" : "NOT_SATISFIED", conditionEvidence: [{ conditionId: "canonical-execution-vector-is-schema-admitted", disposition: evidence.valid ? "SATISFIED" : "NOT_SATISFIED", evidenceRef: evidence.executionVectorPath }] };
  }
}
