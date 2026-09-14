using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Scheduler-shaped platform-effect provider, symmetric to the pure factory.
/// Dispatches the cell's declared mechanic to a host-supplied effect port (or a
/// host platform-effect dispatcher) and returns the outcome.
/// </summary>
public static class SemanticExecutionGraphEffectProvider
{
    public static GraphProvider CreatePlatformEffectProvider(JsonObject? host = null) =>
        CreatePlatformEffectProvider(null, host);

    public static GraphProvider CreatePlatformEffectProvider(
        Func<string, JsonObject, JsonNode?, JsonObject?, JsonNode?>? dispatch,
        JsonObject? host = null) =>
        (input, context, cancellationToken) =>
        {
            var binding = context.Configuration?["binding"] as JsonObject;
            var configuration = binding?["configuration"] as JsonObject ?? context.Configuration ?? new JsonObject();
            var mechanicId = binding?["platformCapabilityId"]?.GetValue<string>() ?? string.Empty;
            if (dispatch is null)
                throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{mechanicId}'");
            return ValueTask.FromResult(new GraphProviderOutcome(dispatch(mechanicId, configuration, input, host)));
        };
}
