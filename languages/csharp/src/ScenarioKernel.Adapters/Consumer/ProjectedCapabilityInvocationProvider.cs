using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// The native C# body for the composed port
/// <c>sda-projected-capability-invocation-port.v2</c> (composition
/// <c>invoke-binding-v2</c>). It gives the kernel's graph scheduler the same
/// semantics as the Node compatibility provider: compose the declared child
/// application, verify its binding and authority digests, execute it, and bind
/// the outcome at the declared result path or replace the carrier. Effects
/// dispatch through the host's governed effect seam so one invocation keeps one
/// credential context and no Node runtime is consulted.
/// </summary>
public static class ProjectedCapabilityInvocationProvider
{
    public static GraphProvider CreateProjectedCapabilityInvocationProvider(
        Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>? invokePlatformEffect = null,
        Action<JsonObject>? observationSink = null,
        Func<string, string, CancellationToken, ValueTask<JsonObject?>>? resolveDeclaredApplication = null)
    {
        var platform = new ProjectedConsumerPlatform(invokePlatformEffect is null
            ? null
            : (mechanicId, configuration, input, rootExecutionId, token) =>
                invokePlatformEffect(
                    mechanicId,
                    configuration,
                    input,
                    new GraphExecutionContext(
                        "projected-capability-invocation",
                        "projected-capability-invocation",
                        "projected-capability-invocation",
                        rootExecutionId,
                        null,
                        null,
                        null,
                        null),
                    null,
                    token), observationSink, resolveDeclaredApplication);
        return platform.GraphProvider;
    }

    /// <summary>
    /// The direct entry, the same shape in every kernel: (configuration, state,
    /// context). The configuration is the port's declared configuration (a bound
    /// cell's <c>{binding: {configuration}}</c> is unwrapped), the state is the
    /// parent carrier, and the context carries the invocation root. A JSON context
    /// cannot carry the host's application resolver, so it is the explicit
    /// <paramref name="resolveDeclaredApplication"/> seam; with none bound a
    /// reference form fails closed. The value is the invocation's outcome value.
    /// </summary>
    public static ValueTask<JsonNode?> InvokeProjectedCapability(
        JsonObject? configuration, JsonNode? state, JsonObject? context = null,
        Func<string, string, CancellationToken, ValueTask<JsonObject?>>? resolveDeclaredApplication = null,
        CancellationToken cancellationToken = default) =>
        new ProjectedConsumerPlatform(resolveDeclaredApplication: resolveDeclaredApplication).InvokeBindingV2Async(
            configuration ?? new JsonObject(),
            state,
            context?["rootExecutionId"] is JsonValue root && root.TryGetValue<string>(out var rootExecutionId) && rootExecutionId.Length > 0
                ? rootExecutionId
                : "projected-capability-invocation",
            cancellationToken);
}
