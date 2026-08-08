namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/scenario-event.schema.json.
public sealed record ScenarioEvent(
    string EventId,
    string ExecutionAuthorityId,
    string? ExecutionAuthorityVersion = null,
    string? ExecutionAuthorityDigest = null);
