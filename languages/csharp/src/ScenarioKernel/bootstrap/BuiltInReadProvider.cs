using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// A host that serves the built-in read (D14). Its one member carries the
/// declared host member's name, builtInRead, as the host does in every kernel.
/// </summary>
public interface IBuiltInReadHost
{
#pragma warning disable IDE1006 // The member is the declared host member's name.
    Task<JsonObject> builtInRead(JsonObject request);
#pragma warning restore IDE1006
}

/// <summary>
/// The built-in read step (D14): a scheduler provider that sends its input, a
/// declared-read-request.v1, to builtInRead. It is bound only while a graph runs
/// as the declared-read port's provider; anywhere else it refuses.
/// </summary>
public static class BuiltInReadProvider
{
    public static GraphProvider CreateBuiltInReadProvider(CarrierContext? carrier) =>
        Step(() => carrier?.Host.BuiltInDeclaredRead);

    /// <summary>
    /// The step on a host that serves builtInRead: the JSON boundary node's and
    /// python's step takes (createBuiltInReadProvider(host)), where the carrier
    /// form needs a whole delivery's data access.
    /// </summary>
    public static GraphProvider CreateBuiltInReadProviderOnHost(IBuiltInReadHost? host) =>
        Step(() => host is null ? null : host.builtInRead);

    private static GraphProvider Step(Func<BuiltInDeclaredRead?> bound) =>
        async (input, context, cancellationToken) =>
        {
            var builtInRead = bound() ?? throw new InvalidOperationException("BUILT_IN_READ_NOT_BOUND");
            if (input is not JsonObject request) throw new InvalidOperationException("DECLARED_READ_REQUEST_INVALID");
            return new GraphProviderOutcome(await builtInRead((JsonObject)request.DeepClone()));
        };
}
