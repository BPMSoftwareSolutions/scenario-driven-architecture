namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/scenario.schema.json.
// Scenario = Input + Event + Outcome, exactly one of each.
public sealed record Scenario(
    string ScenarioId,
    ScenarioInput Input,
    ScenarioEvent Event,
    ScenarioOutcome Outcome,
    string? Name = null,
    string? Description = null,
    GherkinBinding? Gherkin = null);
