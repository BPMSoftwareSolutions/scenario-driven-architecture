using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

public sealed record DeclaredReadResult(bool Truncated, IReadOnlyList<IReadOnlyList<JsonObject>> Recordsets);

/// <summary>
/// Generic declared-read mechanic, symmetric to the pure factory. The statement
/// and result column are data carried in the cell's port binding; the executor
/// is a host query delegate. Domain resolvers are never imported or referenced.
/// </summary>
public static class SemanticExecutionGraphDeclaredReadProvider
{
    public static GraphProvider CreateDeclaredReadProvider(JsonObject? host = null) =>
        CreateDeclaredReadProvider(null, host);

    public static GraphProvider CreateDeclaredReadProvider(
        Func<string, JsonNode?, DeclaredReadResult>? query,
        JsonObject? host = null) =>
        (input, context, cancellationToken) => ValueTask.FromResult(Read(input, context, query));

    private static GraphProviderOutcome Read(
        JsonNode? input,
        GraphExecutionContext context,
        Func<string, JsonNode?, DeclaredReadResult>? query)
    {
        var binding = context.Configuration?["binding"] as JsonObject;
        var configuration = binding?["configuration"] as JsonObject ?? context.Configuration ?? new JsonObject();
        var statement = configuration["statement"]?.GetValue<string>();
        if (string.IsNullOrEmpty(statement)) throw new InvalidOperationException("DECLARED_READ_STATEMENT_MISSING");
        if (query is null) throw new InvalidOperationException("DECLARED_READ_EXECUTOR_MISSING");
        var result = query(statement, input);
        if (result.Truncated || result.Recordsets.Count != 1 || result.Recordsets[0].Count != 1)
            throw new InvalidOperationException("DECLARED_READ_AUTHORITY_NOT_COHERENT");
        var record = result.Recordsets[0][0];
        if (configuration["resultColumn"] is not JsonValue resultColumn) return new GraphProviderOutcome(record.DeepClone());
        var value = record[resultColumn.GetValue<string>()];
        if (value is JsonValue text && text.TryGetValue<string>(out var encoded))
            return new GraphProviderOutcome(JsonNode.Parse(encoded));
        return new GraphProviderOutcome(value?.DeepClone());
    }
}
