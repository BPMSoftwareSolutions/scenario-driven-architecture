using System.Globalization;
using System.Text.Json;
using System.Text.Json.Nodes;
using MySqlConnector;

namespace ScenarioKernel.Bootstrap;

/// <summary>The native statement boundary a MySQL provider module supplies.</summary>
public interface IMySqlQueryExecutor
{
    Task<JsonNode?> QueryAsync(
        string statement,
        IReadOnlyDictionary<string, object?> parameters,
        IReadOnlyList<string> setupStatements,
        CancellationToken cancellationToken = default);
}

/// <summary>
/// A source-kind provider for MySQL. It binds the read entry's declared
/// parameters and delegates connection ownership to the supplied executor, so
/// the kernel and the boot registry never name MySQL or a driver.
/// </summary>
public sealed class MySqlDataSourceProvider
{
    private readonly IMySqlQueryExecutor executor;
    private readonly IReadOnlyList<string> setupStatements;

    public MySqlDataSourceProvider(IMySqlQueryExecutor executor, IEnumerable<string>? setupStatements = null)
    {
        this.executor = executor ?? throw new InvalidOperationException("MYSQL_QUERY_EXECUTOR_REQUIRED");
        this.setupStatements = setupStatements?.ToArray() ?? [];
    }

    public DataAccessSourceResolver CreateResolver() => async (statementEntry, input, options, _) =>
    {
        var readId = statementEntry["readId"]?.GetValue<string>() ?? "unknown";
        var statement = statementEntry["statement"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(statement))
            throw new InvalidOperationException("DATA_ACCESS_STATEMENT_MISSING:" + readId);
        var parameters = BindParameters(statementEntry, input, options);
        return await executor.QueryAsync(statement, parameters, setupStatements).ConfigureAwait(false);
    };

    internal static IReadOnlyDictionary<string, object?> BindParameters(
        JsonObject entry, JsonNode? input, JsonObject options)
    {
        var parameters = new Dictionary<string, object?>(StringComparer.Ordinal);
        if (entry["parameters"] is not JsonArray declared) return parameters;
        var pinned = options["pinnedSession"] as JsonObject;
        foreach (var node in declared.OfType<JsonObject>())
        {
            var name = node["parameter"]?.GetValue<string>();
            if (string.IsNullOrWhiteSpace(name))
                throw new InvalidOperationException("DATA_ACCESS_PARAMETER_NAME_REQUIRED:" + entry["readId"]);
            var kind = node["kind"]?.GetValue<string>();
            switch (kind)
            {
                case "invocation-input-json":
                    parameters[name] = input?.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
                    break;
                case "pinned-session":
                    if (pinned is null || !pinned.TryGetPropertyValue(name, out var value))
                        throw new InvalidOperationException("DATABASE_PINNED_SESSION_REQUIRED:" + name);
                    parameters[name] = Scalar(value);
                    break;
                default:
                    throw new InvalidOperationException("DATA_ACCESS_PARAMETER_KIND_UNSUPPORTED:" + kind);
            }
        }
        return parameters;
    }

    private static object? Scalar(JsonNode? value) => value switch
    {
        null => null,
        JsonValue scalar when scalar.TryGetValue<object?>(out var primitives) => primitives,
        _ => value.ToJsonString(new JsonSerializerOptions { WriteIndented = false })
    };
}

/// <summary>
/// The MySqlConnector realization of the provider's native boundary. It owns a
/// connection per query, applies the provider's declared setup statements, binds
/// named parameters and normalizes result sets to the kernel's JSON value model.
/// </summary>
public sealed class MySqlConnectorQueryExecutor : IMySqlQueryExecutor
{
    private readonly string connectionString;
    private readonly int commandTimeoutSeconds;

    public MySqlConnectorQueryExecutor(string connectionString, int commandTimeoutSeconds = 30)
    {
        this.connectionString = connectionString ?? throw new InvalidOperationException("MYSQL_CONNECTION_STRING_REQUIRED");
        this.commandTimeoutSeconds = Math.Max(1, commandTimeoutSeconds);
    }

    public async Task<JsonNode?> QueryAsync(
        string statement,
        IReadOnlyDictionary<string, object?> parameters,
        IReadOnlyList<string> setupStatements,
        CancellationToken cancellationToken = default)
    {
        await using var connection = new MySqlConnection(connectionString);
        await connection.OpenAsync(cancellationToken).ConfigureAwait(false);
        foreach (var setup in setupStatements)
        {
            await using var setupCommand = new MySqlCommand(setup, connection) { CommandTimeout = commandTimeoutSeconds };
            await setupCommand.ExecuteNonQueryAsync(cancellationToken).ConfigureAwait(false);
        }
        await using var command = new MySqlCommand(statement, connection) { CommandTimeout = commandTimeoutSeconds };
        foreach (var (name, value) in parameters)
            command.Parameters.AddWithValue("@" + name, value ?? DBNull.Value);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken).ConfigureAwait(false);
        var recordsets = new JsonArray();
        do
        {
            var rows = new JsonArray();
            while (await reader.ReadAsync(cancellationToken).ConfigureAwait(false))
            {
                var row = new JsonObject();
                for (var index = 0; index < reader.FieldCount; index++)
                    row[reader.GetName(index)] = Normalize(reader.GetValue(index));
                rows.Add(row);
            }
            recordsets.Add(rows);
        }
        while (await reader.NextResultAsync(cancellationToken).ConfigureAwait(false));
        return new JsonObject { ["recordsets"] = recordsets };
    }

    private static JsonNode? Normalize(object? value) => value switch
    {
        null or DBNull => null,
        DateTime date => JsonValue.Create(DateTime.SpecifyKind(date, DateTimeKind.Utc)
            .ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture)),
        DateTimeOffset offset => JsonValue.Create(offset.UtcDateTime
            .ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture)),
        byte[] bytes => new JsonObject
        {
            ["sqlType"] = "varbinary",
            ["base64"] = Convert.ToBase64String(bytes)
        },
        decimal number => JsonValue.Create((double)number),
        Guid guid => JsonValue.Create(guid.ToString()),
        bool flag => JsonValue.Create(flag),
        string text => JsonValue.Create(text),
        sbyte or byte or short or ushort or int or uint or long or ulong =>
            JsonValue.Create(Convert.ToString(value, CultureInfo.InvariantCulture)),
        float or double => JsonValue.Create(value),
        _ => JsonValue.Create(Convert.ToString(value, CultureInfo.InvariantCulture))
    };
}
