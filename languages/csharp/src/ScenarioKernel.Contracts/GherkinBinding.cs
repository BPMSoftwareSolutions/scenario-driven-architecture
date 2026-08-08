namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/gherkin-binding.schema.json.
public sealed record GherkinStep(
    string SemanticRef,
    string Text);

public sealed record GherkinBinding(
    GherkinStep Given,
    GherkinStep When,
    GherkinStep Then,
    string? FeatureId = null);
