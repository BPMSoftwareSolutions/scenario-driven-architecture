using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The typed host bindings the kernel bootstrap hands to provider factories
/// and port mechanics. The declared authority is JSON data; the host's own
/// delegates (the pinned read runner, the governed effect dispatcher and the
/// scheduler's observation sink) travel here, never as JSON.
/// </summary>
public sealed class KernelHostBindings
{
    public JsonObject? Metadata { get; init; }

    public Func<string, JsonNode?, DeclaredReadResult>? ReadQuery { get; init; }

    public Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>? InvokePlatformEffect { get; init; }

    public Action<JsonObject>? ObservationSink { get; init; }

    public static KernelHostBindings Empty { get; } = new();
}
