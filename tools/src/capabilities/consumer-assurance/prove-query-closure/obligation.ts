import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveQueryClosureEvidence } from "./model.js";
export class ProveQueryClosureObligation implements ObligationEvaluator<ProveQueryClosureEvidence> {
  readonly obligationId = "every-declared-implemented-query-is-observed-or-explicitly-unproven";
  evaluate(evidence: ProveQueryClosureEvidence): ObligationDisposition {
    return evidence.disposition === "ALL_IMPLEMENTED_QUERIES_OBSERVED"
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "implemented-consumer-queries-have-satisfying-fixture-observations", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{ conditionId: "implemented-consumer-queries-have-satisfying-fixture-observations", disposition: "NOT_SATISFIED" }] };
  }
}
