using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// Projects one edge carrier through its admitted projection binding authority.
/// The authority is data from the plan's binding sidecar; the mechanics stay in
/// the adapters so a projected body never constructs platform behavior itself.
/// </summary>
public static class ProjectedEdgeBindings
{
    public const string DeclarativeStateProjection = "sda-declarative-state-projection.v1";
    public const string AuthorityStateProjection = "sda-authority-state-projection.v1";

    public static JsonNode? Project(JsonObject authority, JsonNode? value, JsonNode? rootInput)
    {
        if (authority["binding"] is not JsonObject binding) return value?.DeepClone();
        var capability = binding["platformCapabilityId"]?.GetValue<string>() ?? string.Empty;
        var configuration = binding["configuration"] as JsonObject ?? new JsonObject();
        if (string.Equals(capability, DeclarativeStateProjection, StringComparison.Ordinal))
            return configuration["output"]?.DeepClone();
        if (string.Equals(capability, AuthorityStateProjection, StringComparison.Ordinal))
            return new SemanticTransformationEngine().Transform(
                configuration["expression"]?.AsObject()
                    ?? throw new InvalidOperationException("UNDECLARED_EDGE_BINDING_MECHANIC: '" + capability + "'"),
                value,
                rootInput);
        throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: '" + capability + "'");
    }
}
