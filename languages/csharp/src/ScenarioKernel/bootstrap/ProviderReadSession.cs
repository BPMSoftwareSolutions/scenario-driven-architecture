using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// A provider-neutral read session over a declared data-access authority. The
/// raw statement is a lookup key into the authority's reads; execution goes
/// through the registered source-kind provider (JSON, MySQL, or another). The
/// SQL Server session remains one implementation of <see cref="IReadSession"/>.
/// </summary>
public sealed class ProviderReadSession : IReadSession
{
    private readonly DataAccess dataAccess;
    private readonly ReadSessionEvidence evidence;
    private readonly Dictionary<string, string> readIdsByStatement = new(StringComparer.Ordinal);
    private readonly string snapshotId;
    private readonly string projectionId;
    private readonly int defaultRowLimit;

    public ProviderReadSession(
        JsonObject authority,
        DataAccess dataAccess,
        ReadSessionEvidence evidence,
        int queryRowLimit)
    {
        this.dataAccess = dataAccess;
        this.evidence = evidence;
        defaultRowLimit = queryRowLimit;
        Authority = authority;
        foreach (var entry in (authority["reads"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            var readId = entry["readId"]?.GetValue<string>();
            var statement = entry["statement"]?.GetValue<string>();
            if (readId is null || statement is null) continue;
            if (!readIdsByStatement.TryAdd(statement, readId))
                throw new InvalidOperationException("DATA_ACCESS_STATEMENT_AMBIGUOUS:" + readId);
        }
        snapshotId = DatabaseReadSession.DigestBytes(
            Encoding.UTF8.GetBytes(DatabaseReadSession.Stable(authority)));
        projectionId = DatabaseReadSession.DigestBytes(
            Encoding.UTF8.GetBytes(authority["authorityId"]?.GetValue<string>() ?? "persistence-provider"));
    }

    public JsonObject? Authority { get; }

    public async Task<JsonObject> QueryAsync(
        string statement,
        JsonObject? options,
        CancellationToken cancellationToken = default)
    {
        if (!readIdsByStatement.TryGetValue(statement, out var readId))
            throw new InvalidOperationException("DATA_ACCESS_STATEMENT_NOT_DECLARED:" + statement);
        var rowLimit = options?["rowLimit"]?.GetValue<int>() ?? defaultRowLimit;
        evidence.Queries++;
        var result = await dataAccess.ReadAsync(readId, options?["input"], options).ConfigureAwait(false);
        var recordsets = result["recordsets"] as JsonArray ?? new JsonArray();
        var truncated = recordsets.Any(rows => rows is JsonArray array && array.Count > rowLimit);
        var limited = new JsonArray(recordsets.Select(rows =>
        {
            var array = rows as JsonArray ?? new JsonArray();
            return (JsonNode?)new JsonArray(array.Take(rowLimit).Select(row => row?.DeepClone()).ToArray());
        }).ToArray());
        return new JsonObject
        {
            ["snapshotId"] = snapshotId,
            ["projectionDigest"] = projectionId,
            ["viewDefinitionDigest"] = null,
            ["queryDigest"] = DatabaseReadSession.DigestBytes(Encoding.UTF8.GetBytes(statement)),
            ["resultDigest"] = DatabaseReadSession.HashValue(limited),
            ["resultObjectDigest"] = DatabaseReadSession.HashValue(limited),
            ["resultCanonicalization"] = "sorted-multiset-per-recordset.v1",
            ["objectRetention"] = "MEMORY_ONLY",
            ["rowLimit"] = rowLimit,
            ["truncated"] = truncated,
            ["rowCounts"] = new JsonArray(limited.Select(rows => (JsonNode?)((JsonArray)rows!).Count).ToArray()),
            ["disposition"] = truncated ? "READ_QUERY_TRUNCATED" : "READ_QUERY_COMPLETE",
            ["recordsets"] = limited
        };
    }
}

public static class ProviderReadSessionRunner
{
    public static async Task<T> WithProviderReadSessionAsync<T>(
        KernelBootConfiguration configuration,
        string authorityPath,
        Func<IReadSession, ReadSessionEvidence, Task<T>> invoke,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(invoke);
        var authority = JsonNode.Parse(await File.ReadAllTextAsync(authorityPath, cancellationToken).ConfigureAwait(false))
            as JsonObject ?? throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_MALFORMED");
        if (authority["reads"] is not JsonArray) throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_MALFORMED");
        var registry = PersistenceProviderBindings.Create(
            configuration,
            (_, _, _) => throw new InvalidOperationException("DATA_ACCESS_SQL_PROVIDER_NOT_CONFIGURED"));
        var dataAccess = await DataAccess.CreateAsync(
            (_, _, _) => throw new InvalidOperationException("DATA_ACCESS_SQL_PROVIDER_NOT_CONFIGURED"),
            authority,
            registry).ConfigureAwait(false);
        var evidence = new ReadSessionEvidence { Connections = 0 };
        var session = new ProviderReadSession(authority, dataAccess, evidence, configuration.QueryRowLimit);
        return await invoke(session, evidence).ConfigureAwait(false);
    }
}
