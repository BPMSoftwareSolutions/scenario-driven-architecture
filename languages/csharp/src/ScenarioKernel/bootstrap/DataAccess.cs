using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Declared data-access authority for the kernel boot. The kernel boot's
/// irreducible ground is one fixed statement that fetches the declared
/// data-access authority itself. Declarations are rows; if this read were
/// declared, discovering that declaration would require already being able to
/// read the database -- circular. Every other read the boot needs is declared
/// inside the authority this single statement returns; no statement text, and
/// no repository path, is kept here.
/// </summary>
public static class DataAccessAuthority
{
    public const string AuthorityId = "sda-kernel-boot-data-access.v1";

    public const string GroundRead = """
        SELECT co.byte_length,
               LOWER(CONVERT(varchar(64),co.content_digest,2)) AS content_digest,
               co.content_bytes
        FROM analysis.v_selected_semantic_definition d
        JOIN source.content_object co
          ON co.content_digest=CONVERT(binary(32),REPLACE(JSON_VALUE(d.definition_json,'$.semantics.contentDigest'),'sha256:',''),2)
        WHERE d.estate_model_pk=@estate_model_pk
          AND d.object_kind='AUTHORITY'
          AND d.declared_id=N'sda-kernel-boot-data-access.v1'
        """;

    /// <summary>
    /// The session policy the declared authority carries: the estate's model
    /// definition read and reader identity. A different estate declares its own
    /// schemas, tables and reader here; the kernel keeps only the one fixed
    /// ground read that returns this document.
    /// </summary>
    public static JsonObject SessionPolicy(JsonObject authority)
    {
        if (authority["sessionPolicy"] is not JsonObject policy)
            throw new InvalidOperationException("DATA_ACCESS_SESSION_POLICY_NOT_DECLARED");
        return policy;
    }

    public static string SessionPolicyStatement(JsonObject policy, string member)
    {
        var statement = policy[member]?["statement"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(statement))
            throw new InvalidOperationException("DATA_ACCESS_SESSION_POLICY_STATEMENT_NOT_DECLARED:" + member);
        return statement;
    }

    public static byte[] ContentBytes(JsonNode? value)
    {
        if (value is JsonValue scalar && scalar.TryGetValue<string>(out var text))
            return Convert.FromBase64String(text);
        if (value is JsonObject record && record["base64"] is JsonValue base64 && base64.TryGetValue<string>(out var encoded))
            return Convert.FromBase64String(encoded);
        throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_CONTENT_UNREADABLE");
    }
}

public delegate Task<JsonNode?> DataAccessQuery(string statement, JsonNode? input, JsonObject? options);

/// <summary>
/// One delivery's lifetime (declared-read port rule D18). A provider registers
/// a release through <see cref="Register"/>, keyed on its identity if it keeps
/// state of its own, and the kernel runs every release once when the delivery
/// ends, last first and whatever the delivery's disposition. A release that
/// fails does not change the outcome; one registered after the end runs at
/// once. The type a provider sees is <c>Action&lt;Func&lt;ValueTask&gt;&gt;</c>,
/// so a host module needs no kernel type.
/// </summary>
public sealed class DeliveryLifetime
{
    private readonly List<Func<ValueTask>> releases = [];
    private bool ended;

    public DeliveryLifetime() => Register = Accept;

    /// <summary>The registration every provider of the delivery receives: one delegate, so its identity is the delivery's.</summary>
    public Action<Func<ValueTask>> Register { get; }

    private void Accept(Func<ValueTask> release)
    {
        if (release is null) return;
        lock (releases)
        {
            if (!ended)
            {
                releases.Add(release);
                return;
            }
        }
        _ = RunAsync(release);
    }

    /// <summary>Ends the delivery: every registered release, last first. A second end does nothing.</summary>
    public async ValueTask EndAsync()
    {
        Func<ValueTask>[] pending;
        lock (releases)
        {
            if (ended) return;
            ended = true;
            pending = [.. releases];
            releases.Clear();
        }
        for (var index = pending.Length - 1; index >= 0; index--) await RunAsync(pending[index]);
    }

    private static async Task RunAsync(Func<ValueTask> release)
    {
        try { await release(); }
        catch { /* A release cannot change the delivery's disposition. */ }
    }
}

public sealed class DataAccess
{
    private readonly Dictionary<string, JsonObject> reads = new(StringComparer.Ordinal);
    private readonly DataAccessQuery query;
    private readonly DataAccessSourceRegistry sources;
    private readonly DeclaredReadProvider? declaredRead;

    private DataAccess(JsonObject authority, DataAccessQuery query, DataAccessSourceRegistry? sources = null,
        DeclaredReadProvider? declaredRead = null, DeliveryLifetime? lifetime = null)
    {
        Authority = authority;
        this.query = query;
        this.sources = sources ?? DataAccessSourceRegistry.Default(query);
        this.declaredRead = declaredRead;
        Lifetime = lifetime ?? new DeliveryLifetime();
        if (authority["reads"] is not JsonArray declared) throw new InvalidOperationException("DATA_ACCESS_READS_NOT_DECLARED");
        foreach (var node in declared)
        {
            if (node is not JsonObject entry) continue;
            var readId = entry["readId"]?.GetValue<string>()
                ?? throw new InvalidOperationException("DATA_ACCESS_READ_ID_REQUIRED");
            if (!reads.TryAdd(readId, entry))
                throw new InvalidOperationException("DATA_ACCESS_READ_ID_DUPLICATED:" + readId);
        }
    }

    public JsonObject Authority { get; }

    /// <summary>
    /// The lifetime of the delivery these reads serve (D18), begun with them;
    /// the port provider's context carries it as deliveryLifetime.
    /// </summary>
    public DeliveryLifetime Lifetime { get; }

    /// <summary>
    /// Ends the delivery these reads serve, after its last read and whatever
    /// its disposition: its lifetime's releases run (D18).
    /// </summary>
    public ValueTask EndDeliveryAsync() => Lifetime.EndAsync();

    /// <summary>
    /// The identity of every capability authority assembled through this data
    /// access, in read order (D10); a delivery reports the ones it read.
    /// </summary>
    public List<JsonObject> AssembledAuthorities { get; } = [];

    /// <summary>
    /// The envelope's view of the resolver's declaration cache, set by the
    /// source that reports the envelope's generation (the resident session).
    /// Every other data access reads every resolution, as before.
    /// </summary>
    public DeclarationEnvelope Declarations
    {
        get => declarations;
        set
        {
            declarations = value;
            if (withoutPort is not null && !ReferenceEquals(withoutPort, this)) withoutPort.Declarations = value.Scoped("built-in");
        }
    }

    private DeclarationEnvelope declarations = DeclarationEnvelope.Uncached();

    public static async Task<JsonObject> LoadAuthorityAsync(DataAccessQuery query)
    {
        var ground = await query(DataAccessAuthority.GroundRead, null, new JsonObject
        {
            ["retainObjects"] = false,
            ["rowLimit"] = 10
        });
        var record = (ground?["recordsets"] as JsonArray)?[0]?[0] as JsonObject
            ?? throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_NOT_DECLARED:" + DataAccessAuthority.AuthorityId);
        var bytes = DataAccessAuthority.ContentBytes(record["content_bytes"]);
        var digest = Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();
        var declaredDigest = record["content_digest"]?.GetValue<string>();
        if (!string.IsNullOrEmpty(declaredDigest) && !string.Equals(declaredDigest, digest, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_CONTENT_DIVERGED:" + DataAccessAuthority.AuthorityId);
        JsonObject authority;
        try
        {
            authority = JsonNode.Parse(Encoding.UTF8.GetString(bytes)) as JsonObject
                ?? throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_MALFORMED:" + DataAccessAuthority.AuthorityId);
        }
        catch (System.Text.Json.JsonException)
        {
            throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_MALFORMED:" + DataAccessAuthority.AuthorityId);
        }
        if (authority["reads"] is not JsonArray)
            throw new InvalidOperationException("DATA_ACCESS_AUTHORITY_MALFORMED:" + DataAccessAuthority.AuthorityId);
        return authority;
    }

    /// <param name="declaredRead">
    /// The provider the host binds to the declared-read port (<see cref="DeclaredReadPort"/>);
    /// when present it serves every read and the built-in sources serve none (D1).
    /// </param>
    /// <param name="lifetime">The delivery's lifetime when its reads began before this data access (D18); a new one otherwise.</param>
    public static async Task<DataAccess> CreateAsync(
        DataAccessQuery query,
        JsonObject? authority = null,
        DataAccessSourceRegistry? sources = null,
        DeclaredReadProvider? declaredRead = null,
        DeliveryLifetime? lifetime = null) =>
        new(authority ?? await LoadAuthorityAsync(query), query, sources, declaredRead, lifetime);

    /// <summary>
    /// This data access without the declared-read port: the built-in reads on
    /// the same session. The port's provider runs on it, so the provider's own
    /// reads never reach the port (D9, D13). Its declarations are this
    /// delivery's envelope under the built-in scope, and its lifetime is this
    /// delivery's (D18).
    /// </summary>
    public string? AuthorityRevision { get; private set; }

    public async Task<string?> ResolveRevisionAsync(string? requested)
    {
        if (AuthorityRevision != null)
        {
            if (requested != null && requested != AuthorityRevision)
                throw new InvalidOperationException("DECLARED_READ_REVISION_UNAVAILABLE");
            return AuthorityRevision;
        }
        var revision = declaredRead is null ? null : await declaredRead.ResolveRevisionAsync(requested, WithoutPort);
        if (requested is not null && requested != revision)
            throw new InvalidOperationException("DECLARED_READ_REVISION_UNAVAILABLE");
        AuthorityRevision = revision;
        WithoutPort.AuthorityRevision = revision;
        return revision;
    }

    internal DataAccess WithoutPort => withoutPort ??= declaredRead is null
        ? this
        : new DataAccess(Authority, query, sources, lifetime: Lifetime) { Declarations = Declarations.Scoped("built-in") };

    private DataAccess? withoutPort;

    public async Task<JsonObject> ReadAsync(string readId, JsonNode? input, JsonObject? options = null)
    {
        using var timing = CommandTimeline.Begin("declared-read:" + readId);
        if (declaredRead is not null)
        {
            var answered = await declaredRead.ReadAsync(readId, input, options, WithoutPort);
            if (reads.TryGetValue(readId, out var declaredEntry)) CheckResultMapping(declaredEntry, answered, readId);
            return answered;
        }
        return await ReadBuiltInAsync(readId, input, options);
    }

    /// <summary>
    /// The port's pass-through (D9): a declared-read-request.v1 answered by the
    /// built-in reads on this data access's own session.
    /// </summary>
    internal Task<JsonObject> BuiltInReadAsync(JsonObject request)
    {
        if (request["readId"] is not JsonValue readValue || !readValue.TryGetValue<string>(out var readId) || readId.Length == 0)
            throw new InvalidOperationException("DECLARED_READ_REQUEST_INVALID");
        return ReadBuiltInAsync(readId, request["input"]?.DeepClone(), request["options"]?.DeepClone() as JsonObject);
    }

    private async Task<JsonObject> ReadBuiltInAsync(string readId, JsonNode? input, JsonObject? options)
    {
        if (!reads.TryGetValue(readId, out var entry))
            throw new InvalidOperationException("DATA_ACCESS_READ_NOT_DECLARED:" + readId);
        var sourceKind = entry["sourceKind"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(sourceKind))
            throw new InvalidOperationException("DATA_ACCESS_SOURCE_KIND_REQUIRED:" + readId);
        var resolver = sources.Resolve(sourceKind)
            ?? throw new InvalidOperationException($"DATA_ACCESS_SOURCE_KIND_NOT_RESOLVED:{sourceKind}:{readId}");
        var effective = options?.DeepClone() as JsonObject ?? new JsonObject();
        effective["input"] = input?.DeepClone();
        var result = await resolver(entry, input, effective, Authority);
        if (result is not JsonObject objectResult) throw new InvalidOperationException("DATA_ACCESS_RESULT_INVALID:" + readId);
        CheckResultMapping(entry, objectResult, readId);
        return objectResult;
    }

    private static void CheckResultMapping(JsonObject entry, JsonObject result, string readId)
    {
        if (entry["resultMapping"]?["recordsets"] is not JsonArray declaredRecordsets || declaredRecordsets.Count == 0) return;
        if (result["recordsets"] is not JsonArray recordsets)
            throw new InvalidOperationException("DATA_ACCESS_RESULT_RECORDSETS_MISSING:" + readId);
        foreach (var recordset in declaredRecordsets)
        {
            var index = recordset?["index"]?.GetValue<int>()
                ?? throw new InvalidOperationException("DATA_ACCESS_RESULT_MAPPING_MISMATCH:" + readId);
            if (index < 0 || index >= recordsets.Count)
                throw new InvalidOperationException($"DATA_ACCESS_RESULT_MAPPING_MISMATCH:{readId}:{index}");
        }
    }
}
