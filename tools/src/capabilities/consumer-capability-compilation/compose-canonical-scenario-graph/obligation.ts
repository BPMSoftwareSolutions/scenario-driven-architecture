import type { ObligationDisposition } from "../../../model/semantic-model.js";
import type { ObligationEvaluator } from "../../../ports/capability-ports.js";
import type { ComposeCanonicalScenarioGraphEvidence } from "./model.js";

export class ComposeCanonicalScenarioGraphObligation implements ObligationEvaluator<ComposeCanonicalScenarioGraphEvidence> {
  readonly obligationId = "every-consumer-scenario-and-transition-is-explicit-valid-and-traceable";
  evaluate(evidence: ComposeCanonicalScenarioGraphEvidence): ObligationDisposition {
    const scenarioIds = new Set(evidence.scenarios.map((scenario) => scenario.scenarioId));
    const complete = evidence.scenarios.length > 0 && evidence.transitions.every((transition) =>
      scenarioIds.has(transition.from.scenarioId) && scenarioIds.has(transition.to.scenarioId));
    return complete
      ? { kind: "SATISFIED", conditionEvidence: [{ conditionId: "canonical-consumer-graph-has-complete-lineage", disposition: "SATISFIED" }] }
      : { kind: "NOT_SATISFIED", conditionEvidence: [{ conditionId: "canonical-consumer-graph-has-complete-lineage", disposition: "NOT_SATISFIED" }] };
  }
}
