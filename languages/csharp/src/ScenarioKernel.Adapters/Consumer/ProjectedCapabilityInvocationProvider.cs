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
}
