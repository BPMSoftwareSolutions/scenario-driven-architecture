// Projected from kernel/schemas/scenario-transition.schema.json.
// bindingAuthorityId is optional only for a direct contract-to-contract
// pass-through (from.contractId === to.contractId) — see
// kernel/semantic-authority/transitions/binding-authority.semantic-authority.json.
// That equivalence check is not something this type can express or enforce
// by itself; it's a semantic-authority-layer rule, not a shape rule.

export interface ScenarioTransitionFrom {
  scenarioId: string;
  outcomeId: string;
  contractId: string;
}

export interface ScenarioTransitionTo {
  scenarioId: string;
  inputId: string;
  contractId: string;
}

export type SemanticProgress = "narrowing" | "termination";

export interface ScenarioTransition {
  transitionId: string;
  from: ScenarioTransitionFrom;
  to: ScenarioTransitionTo;
  semanticProgress: SemanticProgress;
  bindingAuthorityId?: string;
}
