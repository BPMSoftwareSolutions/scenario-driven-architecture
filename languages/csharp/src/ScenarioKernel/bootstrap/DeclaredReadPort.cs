using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel's declared reads as one generic operation on the provider the host
/// binds to <see cref="PlatformCapabilityId"/> (ADR-0020; rules D1-D16 and D18 of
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
    public static DeclaredReadProvider? Resolve(KernelBootConfiguration configuration) =>
        Binding(configuration.SdaRoot, configuration.ProviderAuthorityPath, null) is null
            ? null
            : new DeclaredReadProvider(configuration.SdaRoot, configuration.ProviderAuthorityPath);

    internal static (PortMechanic Mechanic, JsonObject Entry)? Binding(
        string sdaRoot, string? providerAuthorityPath, CarrierContext? carrier) =>
        MechanicRegistry.ResolvePlatformBinding(
            new JsonObject { ["platformCapabilityId"] = PlatformCapabilityId },
            sdaRoot,
            new Dictionary<string, GraphProvider>(),
            host: carrier?.Host,
            carrier: carrier,
            providerAuthorityPath: providerAuthorityPath);
}

/// <summary>The provider bound to the declared-read port.</summary>
public sealed class DeclaredReadProvider
{
    private readonly string sdaRoot;
    private readonly string? providerAuthorityPath;
    private readonly Func<JsonObject, Task<JsonNode?>>? answer;
    private readonly Func<string, JsonNode?, Task<JsonNode?>>? supplied;
    private readonly ConditionalWeakTable<DeclaredReads, BoundPort> bound = new();

    private sealed record BoundPort(PortMechanic Mechanic, JsonObject Entry);

    internal DeclaredReadProvider(string sdaRoot, string? providerAuthorityPath)
    {
        this.sdaRoot = sdaRoot;
        this.providerAuthorityPath = providerAuthorityPath;
    }

    private DeclaredReadProvider(Func<string, JsonNode?, Task<JsonNode?>> read)
    {
        sdaRoot = string.Empty;
        supplied = read;
    }

    /// <summary>
    /// A provider the host supplies as a callable rather than binding through
    /// its provider authority, as node's and python's data access take one:
    /// it answers each read by its identity and input.
    /// </summary>
    public static DeclaredReadProvider Of(Func<string, JsonNode?, Task<JsonNode?>> read) => new(read);

    /// <summary>
    /// A provider the host hands the port directly, as node, python and java
    /// accept one: <paramref name="answer"/> answers each declared-read-request.v1
    /// with its declared-read-result.v1.
    /// </summary>
    public DeclaredReadProvider(Func<JsonObject, Task<JsonNode?>> answer)
    {
        sdaRoot = string.Empty;
        this.answer = answer;
    }

    /// <summary>
    /// One declared read through the bound provider (D2-D4). The provider
    /// receives the configuration its binding declares (D12), and its context
    /// carries the delivery's lifetime (D18). The kernel holds no session of its
    /// own for the provider to read through: which source answers is the
    /// provider's. A provider that runs a declared capability does so on a carrier
    /// whose reads refuse DECLARED_READ_PORT_NOT_BOUND:&lt;readId&gt;.
    /// </summary>
    public async Task<JsonObject> ReadAsync(string readId, JsonNode? input, JsonObject? options, DeclaredReads reads)
    {
        if (supplied is not null)
            return await supplied(readId, input?.DeepClone()) is JsonObject read && read["recordsets"] is JsonArray
                ? read
                : throw new InvalidOperationException("DECLARED_READ_RESULT_INVALID:" + readId);
        var request = new JsonObject { ["readId"] = readId };
        if (input is not null) request["input"] = input.DeepClone();
        var bounds = new JsonObject();
        foreach (var member in new[] { "rowLimit", "retainObjects" })
            if (options?[member] is { } bound) bounds[member] = bound.DeepClone();
        if (bounds.Count > 0) request["options"] = bounds;
        if (answer is not null)
        {
            return await answer(request) is JsonObject direct && direct["recordsets"] is JsonArray
                ? direct
                : throw new InvalidOperationException("DECLARED_READ_RESULT_INVALID:" + readId);
        }
        var port = this.bound.GetValue(reads, delivery =>
        {
            // A provider that runs a declared capability runs it on a carrier whose
            // reads are bound to nothing: the kernel has no source of its own for
            // the provider's reads to reach (D9, D13, D17), so one that is made
            // refuses DECLARED_READ_PORT_NOT_BOUND:<readId> and never reaches the port.
            var carrier = new CarrierContext
            {
                SdaRoot = sdaRoot,
                Reads = delivery.Unbound,
                Host = new KernelHostBindings
                {
                    Metadata = new JsonObject { ["sdaRoot"] = sdaRoot },
                    DeliveryLifetime = delivery.Lifetime.Register
                },
                ProviderAuthorityPath = providerAuthorityPath
            };
            var (mechanic, entry) = DeclaredReadPort.Binding(sdaRoot, providerAuthorityPath, carrier)
                ?? throw new InvalidOperationException("DECLARED_READ_PORT_NOT_BOUND:" + readId);
            return new BoundPort(mechanic, entry);
        });
        var configuration = port.Entry["configuration"] as JsonObject ?? new JsonObject();
        var result = await port.Mechanic((JsonObject)configuration.DeepClone(), request, null);
        return result is JsonObject answered && answered["recordsets"] is JsonArray
            ? answered
            : throw new InvalidOperationException("DECLARED_READ_RESULT_INVALID:" + readId);
    }
}

/// <summary>
/// A delivery's carrier whose every declared read is served by one declared-read
/// provider (D1): the read answers each declared-read-request.v1 with its
/// declared-read-result.v1, and no built-in source serves anything. The carrier
/// merges the host provider authority at the given path into its registry. It is
/// the same carrier in every kernel (the JSON boundary of a delivery's reads).
/// </summary>
public static class DeclaredReadCarrier
{
    public static Task<CarrierContext> CreateAsync(Func<JsonObject, JsonNode?> read, string? providerAuthorityPath, string sdaRoot)
    {
        var reads = new DeclaredReads(new DeclaredReadProvider(request => Task.FromResult(read(request))));
        return Task.FromResult(new CarrierContext { SdaRoot = sdaRoot, Reads = reads, ProviderAuthorityPath = providerAuthorityPath });
    }
}
