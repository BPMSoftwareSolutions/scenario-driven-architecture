namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/user-story.schema.json.
public sealed record UserStory(
    string Actor,
    string Intent,
    string Outcome);
