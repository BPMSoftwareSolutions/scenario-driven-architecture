using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The built-in read step (D14): a scheduler provider that sends its input, a
/// declared-read-request.v1, to builtInRead. It is bound only while a graph runs
/// as the declared-read port's provider; anywhere else it refuses.
/// </summary>
public static class BuiltInReadProvider
{
    public static GraphProvider CreateBuiltInReadProvider(CarrierContext? carrier) =>
        async (input, context, cancellationToken) =>
        {
            var builtInRead = carrier?.Host.BuiltInDeclaredRead
                ?? throw new InvalidOperationException("BUILT_IN_READ_NOT_BOUND");
            if (input is not JsonObject request) throw new InvalidOperationException("DECLARED_READ_REQUEST_INVALID");
            return new GraphProviderOutcome(await builtInRead((JsonObject)request.DeepClone()));
        };
}
