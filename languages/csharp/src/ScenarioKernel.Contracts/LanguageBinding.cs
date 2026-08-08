namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/language-binding.schema.json.

public sealed record LanguageBindingProjectReferences(
    string? Contracts = null,
    string? Kernel = null,
    string? Execution = null,
    string? Adapters = null,
    string? Generated = null,
    string? ConformanceTests = null);

public sealed record LanguageBinding(
    string KernelSpecification,
    string Language,
    string ImplementationId,
    IReadOnlyList<string> Implements,
    string ConformanceCorpus,
    string? Name = null,
    string? Status = null,
    string? ImplementationVersion = null,
    string? ImplementationDigest = null,
    LanguageBindingProjectReferences? ProjectReferences = null,
    string? Created = null)
{
    public const string BindingType = "scenario-kernel-language-binding.v1";
}
