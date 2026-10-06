using System.Data;
using System.Text.Json.Nodes;
using Microsoft.Data.SqlClient;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The resident session's native database body (resolver 0): one private
/// connection with pooling off, one transaction per envelope, the shared
/// applock and coherence pin, the declared session-policy reads and the
/// revertible impersonation. Envelopes are serialized, so one connection and
/// one open envelope transaction are the whole state.
/// </summary>
public sealed class SqlResidentSessionGround : IResidentSessionGround
{
    private readonly Func<CancellationToken, Task<SqlConnection>> connect;
    private readonly int queryRowLimit;
    private readonly int requestTimeoutMs;
    private SqlConnection? connection;
    private SqlTransaction? transaction;
    private bool disposed;

    public SqlResidentSessionGround(
        Func<CancellationToken, Task<SqlConnection>> connect,
        int queryRowLimit,
        int requestTimeoutMs)
    {
        this.connect = connect;
        this.queryRowLimit = queryRowLimit;
        this.requestTimeoutMs = requestTimeoutMs;
    }

    public static SqlResidentSessionGround Create(KernelBootConfiguration bootConfiguration) =>
        new(DatabaseConnectBoundary.Create(
                DatabaseConnectBoundary.ConnectionString(bootConfiguration),
                bootConfiguration.ConnectionCredentialReference,
                bootConfiguration.RequestTimeoutMs),
            bootConfiguration.QueryRowLimit,
            bootConfiguration.RequestTimeoutMs);

    public async Task ConnectAsync(CancellationToken cancellationToken)
    {
        if (connection is not null) return;
        connection = await connect(cancellationToken);
        // The Node driver's session sets ARITHABORT ON at login; the ADO.NET
        // driver leaves it OFF. The declared authority TVF is plan-sensitive to
        // the flag, so the resident session states it once before any pin.
        await using var sessionSetup = new SqlCommand(DatabaseReadSession.SessionSetup, connection)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        await sessionSetup.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task<ResidentPinnedEnvelope> BeginEnvelopeAsync(CancellationToken cancellationToken)
    {
        var active = connection
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_SESSION_NOT_CONNECTED");
        if (transaction is not null)
            throw new InvalidOperationException("DATABASE_RESIDENT_ENVELOPE_ALREADY_OPEN");
        transaction = (SqlTransaction)await active.BeginTransactionAsync(cancellationToken);
        var pinned = await DatabaseReadSession.PinModelAsync(active, transaction, cancellationToken, requestTimeoutMs);
        var querySession = new ReadQuerySession(active, transaction, pinned, queryRowLimit, requestTimeoutMs);
        return new ResidentPinnedEnvelope { Pinned = pinned, QuerySession = querySession };
    }

    public async Task<JsonObject> ReadGroundAuthorityAsync(
        ResidentPinnedEnvelope envelope,
        CancellationToken cancellationToken)
    {
        var authority = await DataAccess.LoadAuthorityAsync(
            (statement, input, options) => QueryAsync(envelope, statement, input, options, cancellationToken));
        DataAccessAuthoritySchema.Validate(authority);
        return authority;
    }

    public async Task<JsonNode?> QueryAsync(
        ResidentPinnedEnvelope envelope,
        string statement,
        JsonNode? input,
        JsonObject? options,
        CancellationToken cancellationToken)
    {
        var active = connection
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_SESSION_NOT_CONNECTED");
        var activeTransaction = transaction
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_ENVELOPE_NOT_OPEN");
        return await DatabaseReadSession.QueryPinnedAsync(
            active, activeTransaction, envelope.Pinned, statement, input, options,
            requestTimeoutMs, cancellationToken);
    }

    public async Task<JsonArray> ReadModelDefinitionsAsync(
        ResidentPinnedEnvelope envelope,
        string statement,
        CancellationToken cancellationToken)
    {
        var active = connection
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_SESSION_NOT_CONNECTED");
        var activeTransaction = transaction
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_ENVELOPE_NOT_OPEN");
        return await DatabaseReadSession.ModelDefinitionsAsync(
            active, activeTransaction, statement, cancellationToken, requestTimeoutMs);
    }

    public async Task<byte[]?> ImpersonateAsync(
        ResidentPinnedEnvelope envelope,
        string statement,
        CancellationToken cancellationToken)
    {
        var active = connection
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_SESSION_NOT_CONNECTED");
        var activeTransaction = transaction
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_ENVELOPE_NOT_OPEN");
        await using var command = new SqlCommand(statement, active, activeTransaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        await using var reader = await command.ExecuteReaderAsync(CommandBehavior.SequentialAccess, cancellationToken);
        if (!await reader.ReadAsync(cancellationToken)) return null;
        int index;
        try { index = reader.GetOrdinal("cookie"); }
        catch (IndexOutOfRangeException) { return null; }
        if (reader.IsDBNull(index)) return null;
        return reader.GetValue(index) as byte[];
    }

    public async Task RevertAsync(
        ResidentPinnedEnvelope envelope,
        byte[] cookie,
        CancellationToken cancellationToken)
    {
        var active = connection
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_SESSION_NOT_CONNECTED");
        var activeTransaction = transaction
            ?? throw new InvalidOperationException("DATABASE_RESIDENT_ENVELOPE_NOT_OPEN");
        await using var command = new SqlCommand("REVERT WITH COOKIE = @cookie;", active, activeTransaction)
        {
            CommandTimeout = DatabaseReadSession.CommandTimeoutSeconds(requestTimeoutMs)
        };
        command.Parameters.Add(new SqlParameter("@cookie", SqlDbType.VarBinary, -1) { Value = cookie });
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    public async Task EndEnvelopeAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken)
    {
        if (transaction is null) return;
        var active = transaction;
        transaction = null;
        try { await active.RollbackAsync(cancellationToken); }
        finally { await active.DisposeAsync(); }
    }

    public async ValueTask DisposeAsync()
    {
        if (disposed) return;
        disposed = true;
        if (transaction is not null)
        {
            try { await transaction.RollbackAsync(CancellationToken.None); } catch { /* closing */ }
            await transaction.DisposeAsync();
            transaction = null;
        }
        if (connection is not null)
        {
            await connection.DisposeAsync();
            connection = null;
        }
    }
}
