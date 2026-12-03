using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Generic declared-change graph mechanic (profile sda-declared-change-graph-provider.v1):
/// the cell's binding configuration and its input go to the host's change
/// provider through the generic dispatch, with the provider profile id as the
/// operation, and the provider's result envelope is the outcome, unchanged. The
/// kernel interprets no change kind, grant or receipt (KV-001; host-session port
/// S4). With no change provider bound it refuses HOST_SESSION_PORT_NOT_BOUND:change.
/// </summary>
public static class SemanticExecutionGraphDeclaredChangeProvider
{
    public static GraphProvider CreateDeclaredChangeProvider(JsonObject? host = null) =>
        CreateDeclaredChangeProvider(null, host);

    public static GraphProvider CreateDeclaredChangeProvider(DeclaredChangeExecution? execute, JsonObject? host = null) =>
        async (input, context, cancellationToken) =>
        {
            if (execute is null) throw new InvalidOperationException("HOST_SESSION_PORT_NOT_BOUND:change");
            var configuration = context.Configuration?["binding"]?["configuration"] as JsonObject
                ?? context.Configuration ?? new JsonObject();
            var envelope = new JsonObject
            {
                ["operation"] = context.ProviderProfileId,
                ["input"] = input?.DeepClone()
            };
            var result = await execute((JsonObject)configuration.DeepClone(), envelope, cancellationToken).ConfigureAwait(false)
                ?? throw new InvalidOperationException("DECLARED_CHANGE_RESULT_INVALID");
            return new GraphProviderOutcome(result);
        };
}
