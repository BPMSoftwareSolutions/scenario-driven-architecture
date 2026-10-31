using System.Diagnostics;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The resident session's per-envelope database ground (resolver 0): one
/// private boot connection, one transaction per envelope, the shared applock
/// and coherence pin, the declared session-policy reads and the revertible
/// impersonation. Production wires this to <see cref="SqlResidentSessionGround"/>;
/// tests wire a fake. The identity and reuse policy stay declared data; this
/// seam only realizes them natively.
/// </summary>
public interface IResidentSessionGround : IAsyncDisposable
{
    /// <summary>Opens the one private boot connection; called once.</summary>
    Task ConnectAsync(CancellationToken cancellationToken);

    /// <summary>Begins the envelope transaction and acquires the shared applock and coherence pin.</summary>
    Task<ResidentPinnedEnvelope> BeginEnvelopeAsync(CancellationToken cancellationToken);

    /// <summary>Runs the boot's fixed ground read and admits the declared data-access authority.</summary>
    Task<JsonObject> ReadGroundAuthorityAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken);

    /// <summary>Reads one declared statement with the pinned parameters (digest optional).</summary>
    Task<JsonNode?> QueryAsync(ResidentPinnedEnvelope envelope, string statement, JsonNode? input, JsonObject? options, CancellationToken cancellationToken);

    /// <summary>Runs the declared model-definition read and returns its definitions.</summary>
    Task<JsonArray> ReadModelDefinitionsAsync(ResidentPinnedEnvelope envelope, string statement, CancellationToken cancellationToken);

    /// <summary>
    /// Executes the declared impersonation statement as-is and returns the
    /// cookie when the batch returns a <c>cookie</c> column; null otherwise.
    /// </summary>
    Task<byte[]?> ImpersonateAsync(ResidentPinnedEnvelope envelope, string statement, CancellationToken cancellationToken);

    /// <summary>Issues REVERT WITH COOKIE for the captured cookie.</summary>
    Task RevertAsync(ResidentPinnedEnvelope envelope, byte[] cookie, CancellationToken cancellationToken);

    /// <summary>Rolls the envelope transaction back; the connection returns to the boot login.</summary>
    Task EndEnvelopeAsync(ResidentPinnedEnvelope envelope, CancellationToken cancellationToken);
}

/// <summary>The pinned identities and query surface of one resident envelope.</summary>
public sealed class ResidentPinnedEnvelope
{
    public required JsonObject Pinned { get; init; }
    public required IReadSession QuerySession { get; init; }
}

/// <summary>
/// One long-lived resident session: connects once and leases one pinned,
/// impersonated transaction per envelope.
/// </summary>
public interface IResidentSession : IAsyncDisposable
{
    Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken);
}

/// <summary>The per-envelope surface the command carrier runs against.</summary>
public sealed class ResidentEnvelopeLease
{
    public required IReadSession Query { get; init; }
    public required ReadSessionEvidence Evidence { get; init; }
    public required DataAccess DataAccess { get; init; }
    public required double SetupMs { get; init; }

    /// <summary>Reverts the captured cookie (when any) and rolls the envelope back.</summary>
    public required Func<CancellationToken, Task> CompleteAsync { get; init; }
}

public sealed class DatabaseResidentSession : IResidentSession
{
    /// <summary>
    /// The reuse row's declared declaration generation: a value the estate
    /// declares to change on every committed write that can change a
    /// declaration read's result. A row without it reports no generation, so
    /// the resolver's declaration cache stays off.
    /// </summary>
    public const string DeclarationGenerationColumn = "declaration_generation";

    private readonly IResidentSessionGround ground;
    private readonly int queryRowLimit;
    private readonly int requestTimeoutMs;
    private readonly DeclarationCache declarations;
    private GroundCache? cache;
    private bool connected;

    private sealed record GroundCache(JsonNode? ReuseKey, JsonObject Authority, string ViewDefinitionDigest);

    public DatabaseResidentSession(
        IResidentSessionGround ground, int queryRowLimit, int requestTimeoutMs, DeclarationCache? declarations = null)
    {
        this.ground = ground;
        this.queryRowLimit = queryRowLimit;
        this.requestTimeoutMs = requestTimeoutMs;
        this.declarations = declarations ?? DeclarationCache.Process;
    }

    public static DatabaseResidentSession Create(KernelBootConfiguration bootConfiguration) =>
        new(SqlResidentSessionGround.Create(bootConfiguration),
            bootConfiguration.QueryRowLimit, bootConfiguration.RequestTimeoutMs);

    public async Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
    {
        var started = Stopwatch.GetTimestamp();
        var evidence = new ReadSessionEvidence();
        if (!connected)
        {
            await ground.ConnectAsync(cancellationToken);
            connected = true;
            evidence.Connections = 1;
        }
        ResidentPinnedEnvelope? envelope = null;
        byte[]? cookie = null;
        try
        {
            envelope = await ground.BeginEnvelopeAsync(cancellationToken);
            evidence.Pins = 1;
            // The coherence pin is fresh per envelope; the reused digest is
            // pinned onto it before any carrier read runs.
            if (cache is not null) envelope.Pinned["view_definition_digest"] = cache.ViewDefinitionDigest;
            var reused = false;
            JsonObject authority;
            JsonObject reuseRow;
            if (cache is null)
            {
                authority = await ground.ReadGroundAuthorityAsync(envelope, cancellationToken);
                reuseRow = await ReadReuseRowAsync(envelope, authority, evidence, cancellationToken);
                cache = await RefreshAsync(envelope, authority, reuseRow["reuse_key"], evidence, cancellationToken);
            }
            else
            {
                reuseRow = await ReadReuseRowAsync(envelope, cache.Authority, evidence, cancellationToken);
                if (JsonNode.DeepEquals(reuseRow["reuse_key"], cache.ReuseKey))
                {
                    authority = cache.Authority;
                    reused = true;
                }
                else
                {
                    authority = await ground.ReadGroundAuthorityAsync(envelope, cancellationToken);
                    cache = await RefreshAsync(envelope, authority, reuseRow["reuse_key"], evidence, cancellationToken);
                }
            }
            envelope.Pinned["view_definition_digest"] = cache.ViewDefinitionDigest;
            var policy = DataAccessAuthority.SessionPolicy(authority);
            var impersonation = DataAccessAuthority.SessionPolicyStatement(policy, "impersonation");
            cookie = await ground.ImpersonateAsync(envelope, impersonation, cancellationToken);
            if (cookie is null)
                throw new KernelEntry.CarrierError("SESSION_POLICY_IMPERSONATION_NOT_REVERTIBLE",
                    "The declared session impersonation returned no cookie; the envelope cannot be reverted.", 4);
            evidence.ReaderSwitches = 1;
            evidence.Reused = reused;
            evidence.SetupMs = Elapsed(started);
            var dataAccess = await DataAccess.CreateAsync(CarrierQuery(envelope, evidence, cancellationToken), authority);
            dataAccess.Declarations = declarations.Begin(DeclarationGeneration(reuseRow, envelope.Pinned));
            var capturedEnvelope = envelope;
            var capturedCookie = cookie;
            return new ResidentEnvelopeLease
            {
                Query = capturedEnvelope.QuerySession,
                Evidence = evidence,
                DataAccess = dataAccess,
                SetupMs = evidence.SetupMs,
                CompleteAsync = async token =>
                {
                    try
                    {
                        if (capturedCookie is not null)
                            await ground.RevertAsync(capturedEnvelope, capturedCookie, token);
                    }
                    finally
                    {
                        await ground.EndEnvelopeAsync(capturedEnvelope, token);
                        evidence.TotalMs = Elapsed(started);
                    }
                }
            };
        }
        catch
        {
            if (envelope is not null)
            {
                try
                {
                    if (cookie is not null) await ground.RevertAsync(envelope, cookie, CancellationToken.None);
                }
                catch { /* the envelope's own failure is the cause */ }
                try { await ground.EndEnvelopeAsync(envelope, CancellationToken.None); }
                catch { /* the envelope's own failure is the cause */ }
            }
            throw;
        }
    }

    public ValueTask DisposeAsync() => ground.DisposeAsync();

    private async Task<JsonObject> ReadReuseRowAsync(
        ResidentPinnedEnvelope envelope,
        JsonObject authority,
        ReadSessionEvidence evidence,
        CancellationToken cancellationToken)
    {
        var dataAccess = await DataAccess.CreateAsync(PolicyQuery(envelope, evidence, cancellationToken), authority);
        var result = await dataAccess.ReadAsync("reuse-generation", null, new JsonObject
        {
            ["retainObjects"] = false,
            ["rowLimit"] = 1
        });
        var row = ((result["recordsets"] as JsonArray)?[0] as JsonArray)?[0] as JsonObject;
        if (row?["reuse_key"] is null)
            throw new InvalidOperationException("REUSE_GENERATION_ROW_NOT_DECLARED");
        return row;
    }

    /// <summary>
    /// The generation the declaration cache keys on: the estate's declared
    /// declaration generation joined with this envelope's snapshot pin, so a
    /// changed pin refreshes exactly as a changed generation does. A reuse row
    /// without the declared column reports none.
    /// </summary>
    private static JsonObject? DeclarationGeneration(JsonObject reuseRow, JsonObject pinned) =>
        reuseRow[DeclarationGenerationColumn] is JsonNode generation
            ? new JsonObject
            {
                ["declarationGeneration"] = generation.DeepClone(),
                ["snapshotId"] = pinned["snapshot_id"]?.DeepClone(),
                ["projectionDigest"] = pinned["projection_id"]?.DeepClone(),
                ["viewDefinitionDigest"] = pinned["view_definition_digest"]?.DeepClone()
            }
            : null;

    private async Task<GroundCache> RefreshAsync(
        ResidentPinnedEnvelope envelope,
        JsonObject authority,
        JsonNode? reuseKey,
        ReadSessionEvidence evidence,
        CancellationToken cancellationToken)
    {
        var policy = DataAccessAuthority.SessionPolicy(authority);
        var statement = DataAccessAuthority.SessionPolicyStatement(policy, "modelDefinitions");
        evidence.Queries++;
        var definitions = await ground.ReadModelDefinitionsAsync(envelope, statement, cancellationToken);
        var digest = DatabaseReadSession.DigestBytes(
            Encoding.UTF8.GetBytes(DatabaseReadSession.Stable(definitions)));
        return new GroundCache(reuseKey, authority, digest);
    }

    private DataAccessQuery PolicyQuery(
        ResidentPinnedEnvelope envelope,
        ReadSessionEvidence evidence,
        CancellationToken cancellationToken) =>
        async (statement, input, options) =>
        {
            evidence.Queries++;
            return await ground.QueryAsync(envelope, statement, input, options, cancellationToken);
        };

    private DataAccessQuery CarrierQuery(
        ResidentPinnedEnvelope envelope,
        ReadSessionEvidence evidence,
        CancellationToken cancellationToken) =>
        async (statement, input, options) =>
        {
            evidence.Queries++;
            var effective = options?.DeepClone() as JsonObject ?? new JsonObject();
            effective["input"] = input?.DeepClone();
            return await envelope.QuerySession.QueryAsync(statement, effective, cancellationToken);
        };

    private static double Elapsed(long started) =>
        (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
}
