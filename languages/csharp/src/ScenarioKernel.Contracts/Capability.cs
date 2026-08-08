namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/capability.schema.json.

public sealed record CapabilityBackground(string Reference);

// The schema's "scenarios" array is oneOf[Scenario, {scenarioId}] — a
// reference-or-inline union. Modeled here as one plain record with an
// optional inline Scenario rather than a polymorphic type/interface
// hierarchy: the semantic model is canonical, the language embodiment is
// language-specific, and a manufactured base type isn't justified yet.
public sealed record ScenarioReference(
    string ScenarioId,
    Scenario? Scenario = null);

public sealed record Capability(
    string CapabilityId,
    UserStory UserStory,
    IReadOnlyList<ScenarioReference> Scenarios,
    string? Name = null,
    IReadOnlyList<string>? Mode = null,
    CapabilityBackground? Background = null,
    IReadOnlyList<InterfaceBinding>? Interfaces = null,
    IReadOnlyList<ScenarioTransition>? Transitions = null,
    string? RootScenarioId = null)
{
    public const string CapabilityType = "scenario-driven-capability.v1";
}
