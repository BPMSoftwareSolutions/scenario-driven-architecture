using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel's declared reads as one generic operation on the provider the host
/// binds to <see cref="PlatformCapabilityId"/> (ADR-0020; rules D1-D8 of
/// kernel/semantic-authority/execution/declared-read-port.semantic-authority.json).
/// The binding resolves through the generic resolver; each read is sent as
/// declared-read-request.v1 and its declared-read-result.v1 is mapped back. The
/// kernel chooses no source: which source answers a read is the provider's.
/// </summary>
public static class DeclaredReadPort
{
    /// <summary>The kernel's boot contract identity for its declared reads.</summary>
    public const string PlatformCapabilityId = "sda-kernel-declared-read-port.v1";

    /// <summary>The provider the host's provider authority binds to the port, or null when nothing binds it (D1).</summary>
    public static PortMechanic? Resolve(KernelBootConfiguration configuration) =>
        MechanicRegistry.ResolvePlatformMechanic(
            new JsonObject { ["platformCapabilityId"] = PlatformCapabilityId },
            configuration.SdaRoot,
            new Dictionary<string, GraphProvider>(),
            providerAuthorityPath: configuration.ProviderAuthorityPath);

    /// <summary>One declared read through the bound provider (D2-D4).</summary>
    public static async Task<JsonObject> ReadAsync(PortMechanic provider, string readId, JsonNode? input, JsonObject? options)
    {
        var request = new JsonObject { ["readId"] = readId };
        if (input is not null) request["input"] = input.DeepClone();
        var bounds = new JsonObject();
        foreach (var member in new[] { "rowLimit", "retainObjects" })
            if (options?[member] is { } bound) bounds[member] = bound.DeepClone();
        if (bounds.Count > 0) request["options"] = bounds;
        var result = await provider(new JsonObject(), request, null);
        return result is JsonObject answered && answered["recordsets"] is JsonArray
            ? answered
            : throw new InvalidOperationException("DECLARED_READ_RESULT_INVALID:" + readId);
    }
}
