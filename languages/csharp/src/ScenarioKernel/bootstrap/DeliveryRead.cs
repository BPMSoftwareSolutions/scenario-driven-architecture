using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The CLI provider declares the execution capability and its carrier mappings.
/// The authority reader declares the default target. Neither is chosen here.
/// Both recordsets come with the declared execution-delivery read.
/// </summary>
public static class DeliveryRead
{
    /// <summary>Resolves through the envelope's declaration cache, like the authority read.</summary>
    public static Task<JsonObject> ReadExecutionDeliveryAsync(
        DataAccess dataAccess,
        CancellationToken cancellationToken = default) =>
        dataAccess.Declarations.ResolveAsync<JsonObject>(
            new JsonObject { ["read"] = "execution-delivery" },
            () => ReadDeclaredDeliveryAsync(dataAccess),
            delivery => (JsonObject)delivery.DeepClone());

    private static async Task<JsonObject> ReadDeclaredDeliveryAsync(DataAccess dataAccess)
    {
        var result = await dataAccess.ReadAsync("execution-delivery", null, new JsonObject
        {
            ["retainObjects"] = false,
            ["rowLimit"] = 100
        });
        if (result["truncated"]?.GetValue<bool>() == true)
            throw new InvalidOperationException("EXECUTION_DELIVERY_NOT_RESOLVED");
        if (result["recordsets"] is not JsonArray recordsets
            || recordsets.Count < 2
            || recordsets[0] is not JsonArray providers || providers.Count != 1
            || recordsets[1] is not JsonArray targets || targets.Count != 1)
            throw new InvalidOperationException("EXECUTION_DELIVERY_NOT_RESOLVED");
        var configuration = (providers[0] as JsonObject)?["configuration"]?.GetValue<string>()
            ?? throw new InvalidOperationException("EXECUTION_DELIVERY_NOT_RESOLVED");
        var declaration = JsonNode.Parse(configuration) as JsonObject
            ?? throw new InvalidOperationException("EXECUTION_DELIVERY_NOT_RESOLVED");
        var defaultTarget = (targets[0] as JsonObject)?["default_target"]?.GetValue<string>();
        if (declaration["capabilityId"]?.GetValue<string>() is not { Length: > 0 }
            || declaration["requestExpression"] is null
            || declaration["resultExpression"] is null
            || defaultTarget is not { Length: > 0 })
            throw new InvalidOperationException("EXECUTION_DELIVERY_NOT_RESOLVED");
        declaration["defaultTarget"] = defaultTarget;
        declaration["providerId"] = (providers[0] as JsonObject)?["provider_id"]?.DeepClone();
        declaration["snapshotId"] = result["snapshotId"]?.DeepClone();
        declaration["projectionDigest"] = result["projectionDigest"]?.DeepClone();
        declaration["viewDefinitionDigest"] = result["viewDefinitionDigest"]?.DeepClone();
        return declaration;
    }
}
