using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// A host's own authority, pinned by digest (ADR-0020; rules H1-H10 of
/// kernel/semantic-authority/execution/host-authority-bundle.semantic-authority.json).
/// The manifest names the subjects the bundle serves and, for every declared
/// read those deliveries make, the read id, its exact input and the document
/// holding exactly what the read returns. The kernel admits the bundle once,
/// before it serves anything, and answers a served delivery's declared reads
/// from it with no estate read.
/// </summary>
public sealed class HostAuthorityBundle
{
    public const string BundleType = "host-authority-bundle.v1";
    private static readonly Regex DigestPattern = new(@"^sha256:[0-9a-f]{64}\z", RegexOptions.CultureInvariant);

    private readonly List<Answer> answers;

    public sealed record Answer(string Read, JsonNode? Input, JsonObject Result, string Digest);

    private HostAuthorityBundle(
        string bundleId, string bundleDigest, IReadOnlySet<string> serves, JsonObject dataAccessAuthority, List<Answer> answers)
    {
        BundleId = bundleId;
        BundleDigest = bundleDigest;
        Serves = serves;
        DataAccessAuthority = dataAccessAuthority;
        this.answers = answers;
    }

    public string BundleId { get; }
    public string BundleDigest { get; }
    public IReadOnlySet<string> Serves { get; }

    /// <summary>The boot's read declarations, as the bundle pinned them.</summary>
    public JsonObject DataAccessAuthority { get; }

    public static string Digest(byte[] bytes) =>
        "sha256:" + Convert.ToHexString(SHA256.HashData(bytes)).ToLowerInvariant();

    private static KernelEntry.CarrierError Refuse(string code, string message) => new(code, message, 4);

    /// <summary>
    /// Admits the manifest at <paramref name="manifestPath"/> against its pinned
    /// digest (H1): every document's digest and shape is checked, and any failure
    /// refuses with a named code before anything is served.
    /// </summary>
    public static HostAuthorityBundle Admit(string manifestPath, string pinnedDigest)
    {
        var manifestFile = Path.GetFullPath(manifestPath);
        if (!File.Exists(manifestFile))
            throw Refuse("HOST_AUTHORITY_NOT_FOUND", "The host authority manifest is missing: " + manifestFile);
        var manifestBytes = File.ReadAllBytes(manifestFile);
        if (Digest(manifestBytes) != pinnedDigest)
            throw Refuse("HOST_AUTHORITY_DIGEST_MISMATCH", "The host authority manifest does not match its pinned digest.");
        var manifest = Parse(manifestBytes) as JsonObject
            ?? throw Refuse("HOST_AUTHORITY_MALFORMED", "The host authority manifest is not an object.");
        if (manifest["bundleType"]?.GetValue<string>() != BundleType
            || manifest["bundleId"] is not JsonValue idValue || !idValue.TryGetValue<string>(out var bundleId) || bundleId.Length == 0
            || manifest["serves"] is not JsonArray servesArray || servesArray.Count == 0
            || manifest["dataAccessAuthority"] is not JsonObject authorityDocument
            || manifest["documents"] is not JsonArray documents)
            throw Refuse("HOST_AUTHORITY_MALFORMED", "The host authority manifest does not have the host-authority-bundle.v1 shape.");
        var serves = new HashSet<string>(StringComparer.Ordinal);
        foreach (var item in servesArray)
            if (item is not JsonValue subject || !subject.TryGetValue<string>(out var text) || text.Length == 0 || !serves.Add(text))
                throw Refuse("HOST_AUTHORITY_MALFORMED", "Every served subject is a distinct non-empty string.");
        var root = Path.GetDirectoryName(manifestFile)!;
        var dataAccessAuthority = Document(root, authorityDocument) as JsonObject;
        if (dataAccessAuthority?["reads"] is not JsonArray)
            throw Refuse("HOST_AUTHORITY_MALFORMED", "The pinned data-access authority declares no reads.");
        var answers = new List<Answer>();
        foreach (var node in documents)
        {
            if (node is not JsonObject declared
                || declared["read"] is not JsonValue readValue || !readValue.TryGetValue<string>(out var read) || read.Length == 0
                || !declared.ContainsKey("input"))
                throw Refuse("HOST_AUTHORITY_MALFORMED", "Every document names its read and input.");
            var result = Document(root, declared) as JsonObject
                ?? throw Refuse("HOST_AUTHORITY_MALFORMED", "A read document is not an object: " + read);
            var input = declared["input"]?.DeepClone();
            if (answers.Any(answer => answer.Read == read && JsonNode.DeepEquals(answer.Input, input)))
                throw Refuse("HOST_AUTHORITY_MALFORMED", "Two documents answer the same read and input: " + read);
            answers.Add(new Answer(read, input, result, declared["digest"]!.GetValue<string>()));
        }
        return new HostAuthorityBundle(bundleId, pinnedDigest, serves, dataAccessAuthority, answers);
    }

    private static JsonNode? Document(string root, JsonObject declared)
    {
        if (declared["path"] is not JsonValue pathValue || !pathValue.TryGetValue<string>(out var path) || path.Length == 0
            || declared["digest"] is not JsonValue digestValue || !digestValue.TryGetValue<string>(out var digest)
            || !DigestPattern.IsMatch(digest))
            throw Refuse("HOST_AUTHORITY_MALFORMED", "Every document names its path and sha256 digest.");
        var resolved = Path.GetFullPath(Path.Combine(root, path));
        var relative = Path.GetRelativePath(root, resolved);
        if (Path.IsPathRooted(relative) || relative == ".." || relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal))
            throw Refuse("HOST_AUTHORITY_MALFORMED", "A document path leaves the manifest's directory: " + path);
        if (!File.Exists(resolved))
            throw Refuse("HOST_AUTHORITY_NOT_FOUND", "A host authority document is missing: " + path);
        var bytes = File.ReadAllBytes(resolved);
        if (Digest(bytes) != digest)
            throw Refuse("HOST_AUTHORITY_DOCUMENT_DIGEST_MISMATCH", "A host authority document does not match its digest: " + path);
        return Parse(bytes);
    }

    private static JsonNode? Parse(byte[] bytes)
    {
        try { return JsonNode.Parse(bytes); }
        catch (JsonException) { throw Refuse("HOST_AUTHORITY_MALFORMED", "A host authority document is not JSON."); }
    }

    /// <summary>Whether the bundle serves this delivery: its request subject is one the bundle declares (H3).</summary>
    public bool ServesEnvelope(JsonObject envelope) =>
        envelope["request"]?["subject"] is JsonValue subject && subject.TryGetValue<string>(out var text) && Serves.Contains(text);

    /// <summary>The pinned answer to one declared read, matched by read id and exact input.</summary>
    public Answer? Find(string readId, JsonNode? input) =>
        answers.FirstOrDefault(answer => answer.Read == readId && JsonNode.DeepEquals(answer.Input, input));
}

/// <summary>
/// Records a host authority bundle: while the kernel serves the declared subjects
/// from the estate, every declared read those deliveries make is kept with its
/// exact input and result. The kernel writes no file: <see cref="AttachTo"/> puts
/// the whole bundle, every file with its bytes and digest, in a recorded
/// delivery's evidence, and the host persists it. A read recorded twice with
/// different results makes the recording incoherent, and no bundle is produced.
/// </summary>
public sealed class HostAuthorityRecorder
{
    private static readonly JsonSerializerOptions Compact = new() { WriteIndented = false };
    private readonly object gate = new();
    private readonly List<(string Read, JsonNode? Input, JsonObject Result)> reads = [];
    private JsonObject? dataAccessAuthority;
    private string? conflict;

    public HostAuthorityRecorder(string bundleId, IReadOnlySet<string> serves)
    {
        BundleId = bundleId;
        Serves = serves;
    }

    public string BundleId { get; }
    public IReadOnlySet<string> Serves { get; }

    public bool RecordsEnvelope(JsonObject envelope) =>
        envelope["request"]?["subject"] is JsonValue subject && subject.TryGetValue<string>(out var text) && Serves.Contains(text);

    public void RecordAuthority(JsonObject authority)
    {
        lock (gate) dataAccessAuthority ??= (JsonObject)authority.DeepClone();
    }

    public void Record(string readId, JsonNode? input, JsonObject result)
    {
        lock (gate)
        {
            var existing = reads.FindIndex(read => read.Read == readId && JsonNode.DeepEquals(read.Input, input));
            if (existing < 0) reads.Add((readId, input?.DeepClone(), (JsonObject)result.DeepClone()));
            else if (!JsonNode.DeepEquals(reads[existing].Result, result))
                conflict ??= readId;
        }
    }

    /// <summary>
    /// The bundle recorded so far: <c>{bundleId, manifestDigest, files: [{path, digest, base64}]}</c>,
    /// the manifest first. The manifest digest is the pin the host declares.
    /// </summary>
    public JsonObject Snapshot()
    {
        lock (gate)
        {
            if (conflict is not null)
                throw new KernelEntry.CarrierError("HOST_AUTHORITY_RECORDING_INCOHERENT",
                    "A read was recorded twice with different results: " + conflict, 4);
            if (dataAccessAuthority is null)
                throw new KernelEntry.CarrierError("HOST_AUTHORITY_RECORDING_EMPTY", "No served delivery was recorded.", 4);
            var files = new JsonArray();
            JsonObject File(string path, byte[] bytes)
            {
                var digest = HostAuthorityBundle.Digest(bytes);
                if (!files.Any(file => file!["path"]!.GetValue<string>() == path))
                    files.Add(new JsonObject { ["path"] = path, ["digest"] = digest, ["base64"] = Convert.ToBase64String(bytes) });
                return new JsonObject { ["path"] = path, ["digest"] = digest };
            }
            JsonObject Document(JsonNode document)
            {
                var bytes = Encoding.UTF8.GetBytes(document.ToJsonString(Compact));
                return File("reads/" + HostAuthorityBundle.Digest(bytes)["sha256:".Length..] + ".json", bytes);
            }
            var documents = new JsonArray();
            foreach (var (read, input, result) in reads
                         .OrderBy(item => item.Read, StringComparer.Ordinal)
                         .ThenBy(item => item.Input?.ToJsonString(Compact) ?? "null", StringComparer.Ordinal))
            {
                var entry = Document(result);
                documents.Add(new JsonObject
                {
                    ["read"] = read, ["input"] = input?.DeepClone(), ["path"] = entry["path"]!.DeepClone(),
                    ["digest"] = entry["digest"]!.DeepClone()
                });
            }
            var manifest = new JsonObject
            {
                ["bundleType"] = HostAuthorityBundle.BundleType,
                ["bundleId"] = BundleId,
                ["serves"] = new JsonArray(Serves.Order(StringComparer.Ordinal).Select(item => (JsonNode?)item).ToArray()),
                ["dataAccessAuthority"] = Document(dataAccessAuthority),
                ["documents"] = documents
            };
            var manifestBytes = Encoding.UTF8.GetBytes(manifest.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
            var manifestDigest = HostAuthorityBundle.Digest(manifestBytes);
            files.Insert(0, new JsonObject
            {
                ["path"] = "manifest.json", ["digest"] = manifestDigest, ["base64"] = Convert.ToBase64String(manifestBytes)
            });
            return new JsonObject { ["bundleId"] = BundleId, ["manifestDigest"] = manifestDigest, ["files"] = files };
        }
    }

    /// <summary>
    /// Puts the bundle recorded so far in a recorded delivery's
    /// <c>outcome.evidence.hostAuthorityRecording</c>, or the refusal that stopped it (H9).
    /// </summary>
    public void AttachTo(JsonObject result)
    {
        if (result["outcome"] is not JsonObject outcome) return;
        if (outcome["evidence"] is not JsonObject evidence) outcome["evidence"] = evidence = new JsonObject();
        try { evidence["hostAuthorityRecording"] = Snapshot(); }
        catch (KernelEntry.CarrierError refused)
        {
            evidence["hostAuthorityRecording"] = new JsonObject { ["refused"] = refused.Code, ["message"] = refused.Message };
        }
    }
}
