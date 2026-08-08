namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/scenario-input.schema.json. This is input
// AUTHORITY — the contract a scenario admits — not the runtime input
// payload. Runtime data belongs on ScenarioExecution.
public sealed record ScenarioInput(
    string InputId,
    ContractReference Contract,
    string? SemanticType = null);
