namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/scenario-outcome.schema.json. This is
// outcome AUTHORITY — the contract a scenario produces — not the runtime
// execution output. Runtime data belongs on ScenarioExecution.
public sealed record ScenarioOutcome(
    string OutcomeId,
    ContractReference Contract,
    string? SemanticType = null,
    bool Terminal = false);
