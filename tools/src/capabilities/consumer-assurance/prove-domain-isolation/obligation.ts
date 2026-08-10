import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ProveDomainIsolationEvidence } from "./model.js";
export class ProveDomainIsolationObligation implements ObligationEvaluator<ProveDomainIsolationEvidence> {
  readonly obligationId = "no-external-domain-term-or-rule-is-embedded-in-sda-mechanics";
  evaluate(evidence: ProveDomainIsolationEvidence): ObligationDisposition {
    return evidence.valid
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "consumer-tooling-and-generic-fixtures-remain-domain-neutral", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{ conditionId: "consumer-tooling-and-generic-fixtures-remain-domain-neutral", disposition: "NOT_SATISFIED", detail: JSON.stringify(evidence.violations) }] };
  }
}
