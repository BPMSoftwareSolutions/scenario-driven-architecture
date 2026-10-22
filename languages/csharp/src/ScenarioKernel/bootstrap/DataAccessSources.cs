using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>A source-kind realization for one declared read entry.</summary>
public delegate Task<JsonNode?> DataAccessSourceResolver(
    JsonObject entry,
    JsonNode? input,
    JsonObject options,
    JsonObject authority);

/// <summary>
/// The boot's declared source-kind registry. The kernel does not know which
/// engines exist; a host registers the provider modules it admits. The default
/// registration is the existing T-SQL query runner, preserving every current
/// call site while allowing JSON, MySQL or another source to be resolved by
/// the same declared read shape.
/// </summary>
public sealed class DataAccessSourceRegistry
{
    private readonly Dictionary<string, DataAccessSourceResolver> resolvers = new(StringComparer.Ordinal);

    public DataAccessSourceRegistry Register(string sourceKind, DataAccessSourceResolver resolver)
    {
        if (string.IsNullOrWhiteSpace(sourceKind)) throw new InvalidOperationException("DATA_ACCESS_SOURCE_KIND_REQUIRED");
        resolvers[sourceKind] = resolver ?? throw new InvalidOperationException("DATA_ACCESS_SOURCE_RESOLVER_REQUIRED");
        return this;
    }

    public DataAccessSourceResolver? Resolve(string sourceKind) =>
        resolvers.GetValueOrDefault(sourceKind);

    public static DataAccessSourceRegistry Default(DataAccessQuery query) =>
        new DataAccessSourceRegistry().Register("tsql", (entry, input, options, _) =>
        {
            var readId = entry["readId"]?.GetValue<string>() ?? "unknown";
            var statement = entry["statement"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(statement))
                throw new InvalidOperationException("DATA_ACCESS_STATEMENT_MISSING:" + readId);
            return query(statement, input, options);
        });
}
