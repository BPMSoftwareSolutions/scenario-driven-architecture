namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/semantic-primitives.schema.json.
// semanticId/semanticVersion/digest are string patterns in the schema, not
// objects — represented here as plain strings rather than wrapper types.

public sealed record ContractReference(
    string ContractId,
    string? SchemaId = null,
    string? Version = null,
    string? Digest = null);

public sealed record KernelSpecificationReference(
    string SpecificationId,
    string Version,
    string? Digest = null);
