using System.Data;
using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The session's identity and result primitives live in the kernel ground with
/// the driver: model pin, normalization, and the stable/digest functions that
/// identity every read result. One invocation owns one pinned, impersonated
/// connection; it is never reused across invocations and is always closed.
/// </summary>
public static class DatabaseReadSession
{
    public const string PinModelApplock =
        "DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource='sidefx:model-write'," +
        "@LockMode='Shared',@LockOwner='Transaction',@LockTimeout=30000; " +
        "IF @r<0 THROW 51000,'Cannot pin inspection model',1;";

    public const string PinModelExclusiveApplock =
        "DECLARE @r int; EXEC @r=sys.sp_getapplock @Resource='sidefx:model-write'," +
        "@LockMode='Exclusive',@LockOwner='Transaction',@LockTimeout=30000; " +
        "IF @r<0 THROW 51000,'Cannot pin inspection model',1;";

    public const string PinModelStatement =
        "SELECT m.estate_model_pk," +
        "'sha256:'+LOWER(CONVERT(varchar(64),s.snapshot_digest,2)) snapshot_id," +
        "'sha256:'+LOWER(CONVERT(varchar(64),m.mapping_manifest_digest,2)) projection_id " +
        "FROM source.current_model cm WITH(HOLDLOCK) " +
        "JOIN source.estate_model m ON m.estate_model_pk=cm.estate_model_pk " +
        "JOIN source.estate_snapshot s ON s.estate_snapshot_pk=m.estate_snapshot_pk " +
        "WHERE cm.singleton_id=1";

    // The estate's model-definition read and reader identity are declared in the
    // session policy of the data-access authority the kernel's single fixed
    // ground read returns (DataAccessAuthority.SessionPolicy). A different
    // estate schema is a declaration, never a kernel edit.

    // The Node driver's session sets ARITHABORT ON at login; the ADO.NET driver
    // leaves it OFF. The declared authority TVF is plan-sensitive to the flag,
    // so the read session states it explicitly before the pin: same session
    // options, same plan, same read latency as the Node kernel.
    public const string SessionSetup = "SET ARITHABORT ON;";

    private static readonly JsonSerializerOptions CompactOptions = new()
    {
        WriteIndented = false,
        Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping
    };

    public static string DigestBytes(byte[] value) =>
        "sha256:" + Convert.ToHexString(SHA256.HashData(value)).ToLowerInvariant();

    /// <summary>The read result's canonical identity: sorted keys, absent members omitted.</summary>
    public static string Stable(JsonNode? value)
    {
        if (value is JsonArray array)
            return "[" + string.Join(",", array.Select(item => item is null ? "null" : Stable(item))) + "]";
        if (value is JsonObject source)
        {
            var members = source
                .Where(item => item.Value is not null)
                .OrderBy(item => item.Key, StringComparer.Ordinal)
                .Select(item => JsonSerializer.Serialize(item.Key, CompactOptions) + ":" + Stable(item.Value));
            return "{" + string.Join(",", members) + "}";
        }
        return value?.ToJsonString(CompactOptions) ?? "null";
    }

    public static string HashValue(JsonNode? value) =>
        DigestBytes(Encoding.UTF8.GetBytes(Stable(value)));

    public static JsonNode? NormalizeSql(object? value)
    {
        if (value is null or DBNull) return null;
        return value switch
        {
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
            bool flag => JsonValue.Create(flag),
            string text => JsonValue.Create(text),
            Guid guid => JsonValue.Create(guid.ToString()),
            sbyte or byte or short or ushort or int or uint or long or ulong => JsonValue.Create(Convert.ToString(value, CultureInfo.InvariantCulture)),
            float or double => JsonValue.Create(value),
            _ => JsonValue.Create(Convert.ToString(value, CultureInfo.InvariantCulture))
        };
    }

    public static async Task<JsonObject> PinModelAsync(SqlConnection connection, SqlTransaction transaction, CancellationToken cancellationToken, int requestTimeoutMs = RuntimeConfiguration.DefaultRequestTimeoutMs, string lockMode = "Shared")
    {
        if (lockMode is not ("Shared" or "Exclusive")) throw new InvalidOperationException("MODEL_PIN_LOCK_MODE_INVALID");
        var commandTimeoutSeconds = CommandTimeoutSeconds(requestTimeoutMs);
        await using (var applock = new SqlCommand(
            lockMode == "Exclusive" ? PinModelExclusiveApplock : PinModelApplock, connection, transaction))
        {
            applock.CommandTimeout = commandTimeoutSeconds;
            await applock.ExecuteNonQueryAsync(cancellationToken);
        }
        long estateModelPk;
        string snapshotId;
        string projectionId;
        await using (var pinnedCommand = new SqlCommand(PinModelStatement, connection, transaction))
        {
            pinnedCommand.CommandTimeout = commandTimeoutSeconds;
            await using var reader = await pinnedCommand.ExecuteReaderAsync(cancellationToken);
            if (!await reader.ReadAsync(cancellationToken)) throw new InvalidOperationException("NO_LOADED_SNAPSHOT");
            estateModelPk = reader.GetInt64(0);
            snapshotId = reader.GetString(1);
            projectionId = reader.GetString(2);
            await reader.CloseAsync();
        }
        return new JsonObject
        {
            ["estate_model_pk"] = estateModelPk,
            ["snapshot_id"] = snapshotId,
            ["projection_id"] = projectionId
        };
    }

    /// <summary>
    /// The declared model-definition read: the estate's declared statement
    /// returns the view/function definitions the session digests as the
    /// view-definition identity. The statement is data resolved from the
    /// authority, not a table in the kernel.
    /// </summary>
    public static async Task<JsonArray> ModelDefinitionsAsync(
        SqlConnection connection,
        SqlTransaction transaction,
        string statement,
        CancellationToken cancellationToken,
        int requestTimeoutMs = RuntimeConfiguration.DefaultRequestTimeoutMs)
    {
        var definitions = new JsonArray();
        await using (var definitionsCommand = new SqlCommand(statement, connection, transaction))
        {
            definitionsCommand.CommandTimeout = CommandTimeoutSeconds(requestTimeoutMs);
            await using var reader = await definitionsCommand.ExecuteReaderAsync(cancellationToken);
            while (await reader.ReadAsync(cancellationToken))
            {
                definitions.Add(new JsonObject
                {
                    ["object_name"] = reader.GetString(0),
                    ["type"] = reader.GetString(1),
                    ["definition"] = reader.IsDBNull(2) ? null : reader.GetString(2)
                });
            }
            await reader.CloseAsync();
        }
        return definitions;
    }

    // The read session's declared request bound applies per SQL command exactly
    // as the Node pool's requestTimeout does; the driver default (30 s) is only
    // the floor when the configuration declares none.
    public static int CommandTimeoutSeconds(int requestTimeoutMs) =>
        Math.Max(1, (int)Math.Ceiling(Math.Max(1, requestTimeoutMs) / 1000.0));

    /// <summary>
    /// The pinned session's raw read: the same pinned parameters the reader
    /// query carries, usable before the model-definition digest is resolved (the
    /// digest parameter is then absent). The resident session resolves its
    /// declared session-policy reads through this seam; every carrier read goes
    /// through <see cref="IReadSession.QueryAsync"/>, where the digest is
    /// pinned.
    /// </summary>
    public static async Task<JsonNode?> QueryPinnedAsync(
        SqlConnection connection,
        SqlTransaction transaction,
        JsonObject pinned,
        string statement,
        JsonNode? input,
        JsonObject? options,
        int requestTimeoutMs,
        CancellationToken cancellationToken)
    {
        var inputText = input?.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        await using var command = new SqlCommand(statement, connection, transaction)
        {
            CommandTimeout = CommandTimeoutSeconds(requestTimeoutMs)
        };
        command.Parameters.Add(new SqlParameter("@input", SqlDbType.NVarChar, -1)
        {
            Value = (object?)inputText ?? DBNull.Value
        });
        command.Parameters.Add(new SqlParameter("@estate_model_pk", SqlDbType.BigInt)
        {
            Value = pinned["estate_model_pk"]!.GetValue<long>()
        });
        command.Parameters.Add(new SqlParameter("@snapshot_id", SqlDbType.VarChar, 71)
        {
            Value = pinned["snapshot_id"]!.GetValue<string>()
        });
        command.Parameters.Add(new SqlParameter("@projection_id", SqlDbType.VarChar, 71)
        {
            Value = pinned["projection_id"]!.GetValue<string>()
        });
        command.Parameters.Add(new SqlParameter("@view_definition_digest", SqlDbType.VarChar, 71)
        {
            Value = pinned["view_definition_digest"] is JsonValue digest ? digest.GetValue<string>() : DBNull.Value
        });
        var recordsets = new List<JsonArray>();
        await using (var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken))
        {
            do
            {
                var rows = new JsonArray();
                while (await reader.ReadAsync(cancellationToken))
                {
                    var row = new JsonObject();
                    for (var index = 0; index < reader.FieldCount; index++)
                        row[reader.GetName(index)] = NormalizeSql(reader.GetValue(index));
                    rows.Add(row);
                }
                recordsets.Add(rows);
            }
            while (await reader.NextResultAsync(cancellationToken));
        }
        return new JsonObject
        {
            ["recordsets"] = new JsonArray(recordsets.Select(rows => (JsonNode?)rows).ToArray())
        };
    }
}

public sealed class ReadSessionEvidence
{
    public int Connections { get; set; }
    public int Pins { get; set; }
    public int ReaderSwitches { get; set; }
    public int Queries { get; set; }
    public double SetupMs { get; set; }
    public double TotalMs { get; set; }

    /// <summary>
    /// The resident delivery's reused-versus-reloaded indication: true when the
    /// envelope reused the cached ground authority and model-definition digest.
    /// Absent on the one-shot path, whose evidence shape is unchanged.
    /// </summary>
    public bool? Reused { get; set; }

    public JsonObject ToJson()
    {
        var record = new JsonObject
        {
            ["connections"] = Connections,
            ["pins"] = Pins,
            ["readerSwitches"] = ReaderSwitches,
            ["queries"] = Queries,
            ["setupMs"] = SetupMs,
            ["totalMs"] = TotalMs
        };
        if (Reused is not null) record["reused"] = Reused.Value;
        return record;
    }
}

public sealed class ReadQuerySession : IReadSession
{
    private readonly SqlConnection connection;
    private readonly SqlTransaction transaction;
    private readonly JsonObject pinned;
    private readonly int queryRowLimit;
    private readonly int commandTimeoutSeconds;
    private readonly SemaphoreSlim gate = new(1, 1);

    public ReadQuerySession(SqlConnection connection, SqlTransaction transaction, JsonObject pinned, int queryRowLimit, int requestTimeoutMs = RuntimeConfiguration.DefaultRequestTimeoutMs)
    {
        this.connection = connection;
        this.transaction = transaction;
        this.pinned = pinned;
        this.queryRowLimit = queryRowLimit;
        commandTimeoutSeconds = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs);
    }

    /// <summary>
    /// The data-access authority the session's ground read resolved. Every
    /// consumer on this session builds its DataAccess from this document rather
    /// than repeating the ground read.
    /// </summary>
    public JsonObject? Authority { get; set; }

    public async Task<JsonObject> QueryAsync(string statement, JsonObject? options, CancellationToken cancellationToken = default)
    {
        options ??= new JsonObject();
        var inputValue = options["input"];
        var rowLimit = options["rowLimit"]?.GetValue<int>() ?? queryRowLimit;
        var retainObjects = options["retainObjects"]?.GetValue<bool>() ?? false;
        var writeReceipt = options["writeReceipt"]?.GetValue<bool>() ?? false;
        var committed = options["committed"]?.GetValue<bool>() ?? false;
        if (retainObjects || writeReceipt) throw new InvalidOperationException("DATABASE_READ_SESSION_MEMORY_ONLY");
        if (committed) throw new InvalidOperationException("DATABASE_READ_SESSION_REQUIRES_PIN");
        if (string.IsNullOrWhiteSpace(statement)) throw new InvalidOperationException("QUERY_TEXT_REQUIRED");
        if (rowLimit < 1 || rowLimit > 100000) throw new InvalidOperationException("INVALID_QUERY_ROW_LIMIT");
        string? inputText;
        using (CommandTimeline.Begin("database-serialize-input"))
            inputText = inputValue?.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
        await gate.WaitAsync(cancellationToken);
        try
        {
            var recordsets = new List<JsonArray>();
            using (CommandTimeline.Begin("database-execute-and-read"))
            await using (var command = new SqlCommand(statement, connection, transaction))
            {
                command.CommandTimeout = commandTimeoutSeconds;
                command.Parameters.Add(new SqlParameter("@input", SqlDbType.NVarChar, -1)
                {
                    Value = (object?)inputText ?? DBNull.Value
                });
                command.Parameters.Add(new SqlParameter("@estate_model_pk", SqlDbType.BigInt)
                {
                    Value = pinned["estate_model_pk"]!.GetValue<long>()
                });
                command.Parameters.Add(new SqlParameter("@snapshot_id", SqlDbType.VarChar, 71)
                {
                    Value = pinned["snapshot_id"]!.GetValue<string>()
                });
                command.Parameters.Add(new SqlParameter("@projection_id", SqlDbType.VarChar, 71)
                {
                    Value = pinned["projection_id"]!.GetValue<string>()
                });
                command.Parameters.Add(new SqlParameter("@view_definition_digest", SqlDbType.VarChar, 71)
                {
                    Value = pinned["view_definition_digest"]!.GetValue<string>()
                });
                // Sequential access reads the declared records forward-only,
                // matching the Node driver's streaming read of the same
                // authority bytes; a buffered reader materializes the large
                // graph_source column several times slower.
                SqlDataReader reader;
                using (CommandTimeline.Begin("database-execute-reader"))
                    reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken);
                await using (reader)
                using (CommandTimeline.Begin("database-materialize-recordsets"))
                {
                    do
                    {
                        var rows = new JsonArray();
                        while (await reader.ReadAsync(cancellationToken))
                        {
                            var row = new JsonObject();
                            for (var index = 0; index < reader.FieldCount; index++)
                                row[reader.GetName(index)] = DatabaseReadSession.NormalizeSql(reader.GetValue(index));
                            rows.Add(row);
                        }
                        recordsets.Add(rows);
                    }
                    while (await reader.NextResultAsync(cancellationToken));
                }
            }
            using var evidenceTiming = CommandTimeline.Begin("database-canonicalize-evidence");
            var truncated = recordsets.Any(rows => rows.Count > rowLimit);
            var limited = recordsets.Select(rows => new JsonArray(rows.Take(rowLimit).Select(item => item?.DeepClone()).ToArray())).ToList();
            var result = new JsonObject
            {
                ["snapshotId"] = pinned["snapshot_id"]!.GetValue<string>(),
                ["projectionDigest"] = pinned["projection_id"]!.GetValue<string>(),
                ["viewDefinitionDigest"] = pinned["view_definition_digest"]!.GetValue<string>(),
                ["queryDigest"] = DatabaseReadSession.DigestBytes(Encoding.UTF8.GetBytes(statement)),
                ["resultDigest"] = DatabaseReadSession.HashValue(new JsonArray(limited
                    .Select(rows => (JsonNode?)new JsonArray(rows
                        .Select(row => (JsonNode?)JsonValue.Create(DatabaseReadSession.Stable(row))).ToArray())).ToArray())),
                ["resultObjectDigest"] = DatabaseReadSession.HashValue(new JsonArray(limited
                    .Select(rows => (JsonNode?)rows.DeepClone()).ToArray())),
                ["resultCanonicalization"] = "sorted-multiset-per-recordset.v1",
                ["objectRetention"] = "MEMORY_ONLY",
                ["rowLimit"] = rowLimit,
                ["truncated"] = truncated,
                ["rowCounts"] = new JsonArray(limited.Select(rows => (JsonNode?)JsonValue.Create(rows.Count)).ToArray()),
                ["disposition"] = truncated ? "READ_QUERY_TRUNCATED" : "READ_QUERY_COMPLETE",
                ["recordsets"] = new JsonArray(limited.Select(rows => (JsonNode?)rows).ToArray())
            };
            if (inputText is not null)
                result["inputDigest"] = DatabaseReadSession.HashValue(JsonNode.Parse(inputText));
            return result;
        }
        finally
        {
            gate.Release();
        }
    }
}

public static class DatabaseReadSessionRunner
{
    public static async Task<T> WithDatabaseReadSessionAsync<T>(
        Func<CancellationToken, Task<SqlConnection>> connect,
        int queryRowLimit,
        int requestTimeoutMs,
        Func<IReadSession, ReadSessionEvidence, Task<T>> invoke,
        CancellationToken cancellationToken = default,
        Action<JsonObject>? onObservation = null)
    {
        ArgumentNullException.ThrowIfNull(connect);
        void ObservePhase(string phase, string status, double? durationMilliseconds = null)
        {
            if (onObservation is null) return;
            var record = new JsonObject
            {
                ["observationType"] = "delivery-phase",
                ["phase"] = phase,
                ["status"] = status,
                ["observedAt"] = KernelObservation.Timestamp()
            };
            if (durationMilliseconds is not null) record["durationMilliseconds"] = durationMilliseconds;
            try { onObservation(record); } catch { /* Observation is not execution authority. */ }
        }
        using var sessionTiming = CommandTimeline.Begin("database-session");
        var started = System.Diagnostics.Stopwatch.GetTimestamp();
        double Elapsed() => (System.Diagnostics.Stopwatch.GetTimestamp() - started)
            * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
        var evidence = new ReadSessionEvidence();
        SqlConnection connection;
        using (CommandTimeline.Begin("database-connect")) connection = await connect(cancellationToken);
        evidence.Connections = 1;
        SqlTransaction? transaction = null;
        try
        {
            using var setupTiming = CommandTimeline.Begin("session-setup-pin-and-reader");
            await using (var sessionSetup = new SqlCommand(DatabaseReadSession.SessionSetup, connection))
            {
                sessionSetup.CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs);
                await sessionSetup.ExecuteNonQueryAsync(cancellationToken);
            }
            transaction = (SqlTransaction)await connection.BeginTransactionAsync(cancellationToken);
            var pinned = await DatabaseReadSession.PinModelAsync(connection, transaction, cancellationToken, requestTimeoutMs);
            evidence.Pins = 1;
            // The declared session policy is resolved from the data-access
            // authority the boot's single fixed ground read returns, before the
            // reader identity is assumed: the definitions read and the reader
            // identity are both declared rows of that authority. The ground read
            // runs on the same pinned transaction and counts once, exactly as the
            // consumers' shared authority read did.
            var policyQuery = new DataAccessQuery((statement, input, options) =>
                QueryForPolicyAsync(connection, transaction, pinned, evidence, statement, input, options,
                    requestTimeoutMs, cancellationToken));
            var authority = await DataAccess.LoadAuthorityAsync(policyQuery);
            DataAccessAuthoritySchema.Validate(authority);
            var policy = DataAccessAuthority.SessionPolicy(authority);
            var definitions = await DatabaseReadSession.ModelDefinitionsAsync(
                connection, transaction, DataAccessAuthority.SessionPolicyStatement(policy, "modelDefinitions"),
                cancellationToken, requestTimeoutMs);
            pinned["view_definition_digest"] = DatabaseReadSession.DigestBytes(
                Encoding.UTF8.GetBytes(DatabaseReadSession.Stable(definitions)));
            await using (var impersonation = new SqlCommand(
                DataAccessAuthority.SessionPolicyStatement(policy, "impersonation"), connection, transaction))
            {
                impersonation.CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs);
                await impersonation.ExecuteNonQueryAsync(cancellationToken);
            }
            evidence.ReaderSwitches = 1;
            evidence.SetupMs = Elapsed();
            var session = new ReadQuerySession(connection, transaction, pinned, queryRowLimit, requestTimeoutMs)
            {
                Authority = authority
            };
            setupTiming?.Dispose();
            return await invoke(session, evidence);
        }
        finally
        {
            using var cleanupTiming = CommandTimeline.Begin("session-rollback-and-close");
            var teardownStarted = System.Diagnostics.Stopwatch.GetTimestamp();
            ObservePhase("session-teardown", "started");
            if (transaction is not null)
            {
                try { await transaction.RollbackAsync(CancellationToken.None); } catch { /* the reader is closing */ }
                await transaction.DisposeAsync();
            }
            await connection.DisposeAsync();
            evidence.TotalMs = Elapsed();
            ObservePhase("session-teardown", "completed",
                (System.Diagnostics.Stopwatch.GetTimestamp() - teardownStarted) * 1000.0 / System.Diagnostics.Stopwatch.Frequency);
        }
    }

    private static async Task<JsonNode?> QueryForPolicyAsync(
        SqlConnection connection,
        SqlTransaction transaction,
        JsonObject pinned,
        ReadSessionEvidence evidence,
        string statement,
        JsonNode? input,
        JsonObject? options,
        int requestTimeoutMs,
        CancellationToken cancellationToken)
    {
        evidence.Queries++;
        return await DatabaseReadSession.QueryPinnedAsync(
            connection, transaction, pinned, statement, input, options, requestTimeoutMs, cancellationToken);
    }
}
