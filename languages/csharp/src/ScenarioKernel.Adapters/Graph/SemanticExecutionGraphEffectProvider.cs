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
        CreatePlatformEffectProvider((Func<string, JsonObject, JsonNode?, JsonObject?, JsonNode?>?)null, host);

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

    /// <summary>
    /// Asynchronous dispatch overload. Effect ports that reach a governed
    /// physical boundary (credential binding, HTTPS exchange) resolve across an
    /// await, so the dispatch receives the scheduler's cancellation token and
    /// graph context rather than blocking a thread.
    /// </summary>
    public static GraphProvider CreatePlatformEffectProvider(
        Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>> dispatch,
        JsonObject? host = null) =>
        async (input, context, cancellationToken) =>
        {
            var binding = context.Configuration?["binding"] as JsonObject;
            var configuration = binding?["configuration"] as JsonObject ?? context.Configuration ?? new JsonObject();
            var mechanicId = binding?["platformCapabilityId"]?.GetValue<string>() ?? string.Empty;
            var outcome = await dispatch(mechanicId, configuration, input, context, host, cancellationToken)
                .ConfigureAwait(false);
            return new GraphProviderOutcome(outcome);
        };
}
