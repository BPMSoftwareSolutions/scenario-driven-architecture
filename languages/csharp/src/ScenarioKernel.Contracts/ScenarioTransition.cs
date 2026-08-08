namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/scenario-transition.schema.json.
// bindingAuthorityId is optional only for a direct contract-to-contract
// pass-through (from.contractId == to.contractId) — see
// kernel/semantic-authority/transitions/binding-authority.semantic-authority.json.
// That equivalence check is not something this record can express or
// enforce by itself; it's a semantic-authority-layer rule, not a shape rule.
public sealed record ScenarioTransitionFrom(
    string ScenarioId,
    string OutcomeId,
    string ContractId);

public sealed record ScenarioTransitionTo(
    string ScenarioId,
    string InputId,
    string ContractId);

public sealed record ScenarioTransition(
    string TransitionId,
    ScenarioTransitionFrom From,
    ScenarioTransitionTo To,
    string SemanticProgress,
    string? BindingAuthorityId = null);
