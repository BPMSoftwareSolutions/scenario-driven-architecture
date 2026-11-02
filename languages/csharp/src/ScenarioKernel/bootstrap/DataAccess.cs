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

public sealed class DataAccess
{
    private readonly Dictionary<string, JsonObject> reads = new(StringComparer.Ordinal);
    private readonly DataAccessQuery query;
    private readonly DataAccessSourceRegistry sources;
    private readonly HostAuthorityBundle? hostAuthority;
    private readonly HostAuthorityRecorder? recorder;
    private readonly List<JsonObject> hostResolutions = [];

    // A served delivery's view (ADR-0020): every declared read is answered by
    // the pinned host bundle, and one it does not hold is refused, never read
    // from the estate. A recording view keeps every read it serves.
    private DataAccess(DataAccess source, HostAuthorityBundle? hostAuthority, HostAuthorityRecorder? recorder)
    {
        Authority = source.Authority;
        query = source.query;
        sources = source.sources;
        reads = source.reads;
        this.hostAuthority = hostAuthority;
        this.recorder = recorder;
        Declarations = hostAuthority is null ? source.Declarations : DeclarationEnvelope.Uncached();
    }

    private DataAccess(JsonObject authority, DataAccessQuery query, DataAccessSourceRegistry? sources = null)
    {
        Authority = authority;
        this.query = query;
        this.sources = sources ?? DataAccessSourceRegistry.Default(query);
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
    /// The envelope's view of the resolver's declaration cache, set by the
    /// source that reports the envelope's generation (the resident session).
    /// Every other data access reads every resolution, as before.
    /// </summary>
    public DeclarationEnvelope Declarations { get; set; } = DeclarationEnvelope.Uncached();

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

    public static async Task<DataAccess> CreateAsync(
        DataAccessQuery query,
        JsonObject? authority = null,
        DataAccessSourceRegistry? sources = null) =>
        new(authority ?? await LoadAuthorityAsync(query), query, sources);

    /// <summary>
    /// A served delivery's data access with no estate behind it: the pinned read
    /// declarations, every read answered by the bundle (H3, H5).
    /// </summary>
    public static DataAccess ForHostAuthority(HostAuthorityBundle bundle) =>
        new DataAccess(bundle.DataAccessAuthority,
                (_, _, _) => throw new InvalidOperationException("HOST_AUTHORITY_ESTATE_READ_NOT_PERMITTED"))
            .WithHostAuthority(bundle);

    public DataAccess WithHostAuthority(HostAuthorityBundle bundle) => new(this, bundle, null);

    public DataAccess WithRecording(HostAuthorityRecorder hostRecorder)
    {
        hostRecorder.RecordAuthority(Authority);
        return new DataAccess(this, null, hostRecorder);
    }

    /// <summary>The bundle and every document a served delivery used (H8); null for any other delivery.</summary>
    public JsonObject? HostAuthorityEvidence()
    {
        if (hostAuthority is null) return null;
        lock (hostResolutions)
            return new JsonObject
            {
                ["bundleId"] = hostAuthority.BundleId,
                ["bundleDigest"] = hostAuthority.BundleDigest,
                ["resolutions"] = new JsonArray(hostResolutions.Select(item => (JsonNode?)item.DeepClone()).ToArray())
            };
    }

    public async Task<JsonObject> ReadAsync(string readId, JsonNode? input, JsonObject? options = null)
    {
        using var timing = CommandTimeline.Begin("declared-read:" + readId);
        if (hostAuthority is not null)
        {
            var answer = hostAuthority.Find(readId, input)
                ?? throw new InvalidOperationException("HOST_AUTHORITY_READ_NOT_DECLARED:" + readId);
            lock (hostResolutions)
                if (!hostResolutions.Any(item => item["digest"]?.GetValue<string>() == answer.Digest))
                    hostResolutions.Add(new JsonObject { ["read"] = readId, ["digest"] = answer.Digest });
            return (JsonObject)answer.Result.DeepClone();
        }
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
        if (entry["resultMapping"]?["recordsets"] is JsonArray declaredRecordsets && declaredRecordsets.Count > 0)
        {
            if (objectResult["recordsets"] is not JsonArray recordsets)
                throw new InvalidOperationException("DATA_ACCESS_RESULT_RECORDSETS_MISSING:" + readId);
            foreach (var recordset in declaredRecordsets)
            {
                var index = recordset?["index"]?.GetValue<int>()
                    ?? throw new InvalidOperationException("DATA_ACCESS_RESULT_MAPPING_MISMATCH:" + readId);
                if (index < 0 || index >= recordsets.Count)
                    throw new InvalidOperationException($"DATA_ACCESS_RESULT_MAPPING_MISMATCH:{readId}:{index}");
            }
        }
        recorder?.Record(readId, input, objectResult);
        return objectResult;
    }
}
