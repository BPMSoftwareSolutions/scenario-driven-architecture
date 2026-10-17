using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Generic declared-change mechanic: the write counterpart of the declared-read
/// factory. The change kind is declared data carried in the cell's port
/// binding; the payload is declared inline or read from the running carrier at
/// a declared path, so an upstream transformation constructs the change from
/// the target state. The executor is the host's governed declared-change runner
/// (authority-resolved kind and admission, explicit serializable transaction,
/// guard suspension with restore-required, RPC-bound parameters, declared
/// result-contract validation). It returns the mutation receipt carrying the
/// admitted before-state and the installer's post-write recordsets. No writer,
/// capability, scenario, contract or table is named here.
/// </summary>
public static class SemanticExecutionGraphDeclaredChangeProvider
{
    public static GraphProvider CreateDeclaredChangeProvider(JsonObject? host = null) =>
        CreateDeclaredChangeProvider(null, host);

    public static GraphProvider CreateDeclaredChangeProvider(DeclaredChangeExecution? execute, JsonObject? host = null) =>
        (input, context, cancellationToken) => WriteAsync(input, context, execute, cancellationToken);

    private static async ValueTask<GraphProviderOutcome> WriteAsync(
        JsonNode? input, GraphExecutionContext context, DeclaredChangeExecution? execute, CancellationToken cancellationToken)
    {
        var bindingConfiguration = context.Configuration?["binding"]?["configuration"] as JsonObject;
        var configuration = bindingConfiguration ?? context.Configuration ?? new JsonObject();
        var changeKind = configuration["changeKind"]?.GetValue<string>();
        if (string.IsNullOrEmpty(changeKind))
            changeKind = DeclaredString(input, configuration["changeKindPath"]?.GetValue<string>());
        if (string.IsNullOrEmpty(changeKind)) throw new InvalidOperationException("DECLARED_CHANGE_KIND_MISSING");
        JsonNode? payload;
        if (configuration["payload"] is not null) payload = configuration["payload"]!.DeepClone();
        else if (configuration["payloadPath"]?.GetValue<string>() is { Length: > 0 } payloadPath)
            payload = ValueAt(input, payloadPath)?.DeepClone();
        else payload = input?.DeepClone();
        if (payload is not JsonObject payloadObject) throw new InvalidOperationException("DECLARED_CHANGE_PAYLOAD_MISSING");
        var grantDeclared = configuration.ContainsKey("grantExecuteOn");
        JsonNode? grantTargets = grantDeclared ? configuration["grantExecuteOn"] : null;
        if (!grantDeclared && configuration["grantExecuteOnPath"]?.GetValue<string>() is { Length: > 0 } grantExecuteOnPath)
        {
            grantDeclared = true;
            grantTargets = ValueAt(input, grantExecuteOnPath);
        }
        if (grantDeclared && (grantTargets is not JsonArray grantArray || grantArray.Count == 0
            || grantArray.Any(target => target is not JsonValue scalar || !scalar.TryGetValue<string>(out _))))
            throw new InvalidOperationException("DECLARED_CHANGE_GRANT_TARGET_INVALID");
        if (execute is null) throw new InvalidOperationException("DECLARED_CHANGE_EXECUTOR_MISSING");
        var change = new JsonObject
        {
            ["contractId"] = "declared-change.v1",
            ["changeKind"] = changeKind,
            ["payload"] = payloadObject
        };
        if (grantDeclared) change["grantExecuteOn"] = grantTargets!.DeepClone();
        var receipt = await execute(change, cancellationToken).ConfigureAwait(false);
        if (receipt is null) throw new InvalidOperationException("DECLARED_CHANGE_RECEIPT_MISSING");
        return new GraphProviderOutcome(receipt);
    }

    private static string? DeclaredString(JsonNode? source, string? dottedPath)
    {
        if (string.IsNullOrEmpty(dottedPath)) return null;
        var value = ValueAt(source, dottedPath);
        return value is JsonValue scalar && scalar.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;
    }

    private static JsonNode? ValueAt(JsonNode? source, string dottedPath) =>
        dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries)
            .Aggregate(source, (current, segment) => current?[segment]);
}
