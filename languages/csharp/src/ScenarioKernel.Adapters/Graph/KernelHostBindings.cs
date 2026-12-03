using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// A declared change as one generic provider operation: the {operation, input}
/// configuration and the {operation, input} envelope go to the host's provider and the provider's result envelope
/// comes back unchanged (host-session port S4).
/// </summary>
public delegate ValueTask<JsonObject?> DeclaredChangeExecution(JsonObject configuration, JsonObject change, CancellationToken cancellationToken);

/// <summary>
/// The declared-read port's pass-through (rule D9): the same
/// declared-read-request.v1 answered by a built-in read the host supplies. The
/// kernel serves none of its own, so the member is bound only by a host.
/// </summary>
public delegate Task<JsonObject> BuiltInDeclaredRead(JsonObject request);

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

    public DeclaredChangeExecution? ExecuteDeclaredChange { get; init; }

    public Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>? InvokePlatformEffect { get; init; }

    public Func<JsonObject, JsonNode?, string?>? ResolveProviderCredential { get; init; }

    public Action<JsonObject>? ObservationSink { get; init; }

    /// <summary>The declared-read port's pass-through for the read being served (D9).</summary>
    public BuiltInDeclaredRead? BuiltInDeclaredRead { get; init; }

    /// <summary>
    /// The delivery's lifetime (declared-read port rule D18): registers a
    /// release the kernel runs once when the delivery ends. One delegate per
    /// delivery, so a provider may key state of its own on its identity.
    /// </summary>
    public Action<Func<ValueTask>>? DeliveryLifetime { get; init; }

    /// <summary>
    /// The declared-application reference seam: resolve a projected
    /// application's `{ ref, digest }` to the declared application document
    /// through the boot's declared read. The port configuration's `ref` stays
    /// opaque to the providers; only the host knows the estate.
    /// </summary>
    public Func<string, string, CancellationToken, ValueTask<JsonObject?>>? ResolveDeclaredApplication { get; init; }

    public static KernelHostBindings Empty { get; } = new();
}
