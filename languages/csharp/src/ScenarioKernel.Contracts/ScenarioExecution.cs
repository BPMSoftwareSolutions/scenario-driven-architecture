namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/scenario-execution.schema.json. This is
// runtime TESTIMONY, not definition authority — the one place actual input
// and outcome payload data belongs. The schema leaves "input"/"outcome"
// open ({}), so they're intentionally untyped here too (object?), not
// something this project should narrow on its own.
public sealed record ScenarioExecution(
    string ExecutionId,
    string ScenarioId,
    string RootExecutionId,
    object? Input,
    ScenarioEvent Event,
    string? ParentExecutionId = null,
    object? Outcome = null,
    string? Disposition = null);
