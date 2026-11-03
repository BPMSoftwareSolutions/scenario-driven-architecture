using System.Diagnostics;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

public sealed record AuthorityBundle(
    JsonObject Selection,
    JsonObject Authority,
    JsonObject Closure,
    JsonObject? Resolutions,
    JsonObject Mechanics,
    JsonObject GraphSource);

/// <summary>
/// The loader's declaration read. It assembles a capability's executable
/// authority by resolving declared data-access reads -- never by carrying a
/// statement of its own. The query runner is injected by the caller that owns
/// the session; this class never resolves a database checkout.
/// </summary>
public static class AuthorityRead
{
    /// <summary>
    /// Resolves through the envelope's declaration cache: a selection already
    /// resolved under the same generation and pin is served without a read.
    /// The selection and the read options form the key, so a different
    /// selection or option is a different read. Supplied mechanics stand in for
    /// the mechanics read only when they share this capability's authority
    /// identity; a capability from another source reads its own (D10). Every
    /// assembled authority's identity is recorded on the data access.
    /// </summary>
    public static async Task<AuthorityBundle> ReadAuthorityAsync(
        DataAccess dataAccess,
        JsonObject selection,
        bool retainObjects = true,
        string resolution = "closure",
        bool documents = true,
        JsonObject? mechanics = null,
        JsonObject? timings = null,
        CancellationToken cancellationToken = default)
    {
        var entry = new JsonObject
        {
            ["read"] = "capability-authority",
            ["selection"] = selection.DeepClone(),
            ["retainObjects"] = retainObjects,
            ["resolution"] = resolution,
            ["documents"] = documents,
            ["mechanicsSupplied"] = mechanics is not null
        };
        var bundle = await dataAccess.Declarations.ResolveAsync(
            entry,
            () => ReadDeclaredAuthorityAsync(dataAccess, selection, retainObjects, resolution, documents, mechanics, timings),
            Copy);
        if (mechanics is not null && SameSource(mechanics, bundle.Authority)) bundle = bundle with { Mechanics = mechanics };
        dataAccess.AssembledAuthorities.Add(new JsonObject
        {
            ["capabilityId"] = bundle.Selection["capabilityId"]?.DeepClone(),
            ["scenarioId"] = bundle.Selection["scenarioId"]?.DeepClone(),
            ["snapshotId"] = bundle.Authority["snapshotId"]?.DeepClone(),
            ["projectionDigest"] = bundle.Authority["projectionDigest"]?.DeepClone(),
            ["viewDefinitionDigest"] = bundle.Authority["viewDefinitionDigest"]?.DeepClone()
        });
        return bundle;
    }

    /// <summary>
    /// The distinct capability authorities assembled through the data access
    /// from record <paramref name="from"/> on, in read order: a delivery's own
    /// and those of every capability it composed (D10).
    /// </summary>
    public static JsonArray AuthoritiesSince(DataAccess dataAccess, int from)
    {
        var seen = new HashSet<string>(StringComparer.Ordinal);
        var authorities = new JsonArray();
        foreach (var identity in dataAccess.AssembledAuthorities.Skip(from))
            if (seen.Add(identity.ToJsonString())) authorities.Add(identity.DeepClone());
        return authorities;
    }

    private static bool SameSource(JsonObject result, JsonObject authority) =>
        result["snapshotId"]?.GetValue<string>() == authority["snapshotId"]?.GetValue<string>()
        && result["projectionDigest"]?.GetValue<string>() == authority["projectionDigest"]?.GetValue<string>()
        && result["viewDefinitionDigest"]?.GetValue<string>() == authority["viewDefinitionDigest"]?.GetValue<string>();

    private static AuthorityBundle Copy(AuthorityBundle bundle) => new(
        (JsonObject)bundle.Selection.DeepClone(),
        (JsonObject)bundle.Authority.DeepClone(),
        (JsonObject)bundle.Closure.DeepClone(),
        bundle.Resolutions?.DeepClone() as JsonObject,
        (JsonObject)bundle.Mechanics.DeepClone(),
        (JsonObject)bundle.GraphSource.DeepClone());

    private static async Task<AuthorityBundle> ReadDeclaredAuthorityAsync(
        DataAccess dataAccess,
        JsonObject selection,
        bool retainObjects,
        string resolution,
        bool documents,
        JsonObject? mechanics,
        JsonObject? timings)
    {
        async Task<JsonObject> ReadAsync(string name, string readId, JsonNode? input, int rowLimit)
        {
            var started = Stopwatch.GetTimestamp();
            try
            {
                return await dataAccess.ReadAsync(readId, input, new JsonObject
                {
                    ["rowLimit"] = rowLimit,
                    ["retainObjects"] = retainObjects
                });
            }
            finally
            {
                if (timings is not null)
                    timings[name] = (Stopwatch.GetTimestamp() - started) * 1000.0 / Stopwatch.Frequency;
            }
        }

        var includeDocuments = new JsonObject();
        foreach (var item in selection) includeDocuments[item.Key] = item.Value?.DeepClone();
        includeDocuments["includeDocuments"] = documents ? 1 : 0;
        var authority = await ReadAsync("capability-authority", "capability-authority", includeDocuments, 100000);
        var roots = authority["recordsets"] as JsonArray;
        var root = roots?.Count > 0 ? (roots[0] as JsonArray)?.Count > 0 ? (roots[0] as JsonArray)![0] as JsonObject : null : null;
        if (root is null) throw new InvalidOperationException("CAPABILITY_NOT_FOUND");
        if (selection["scenarioId"] is null
            && (authority["truncated"]?.GetValue<bool>() == true || (roots![0] as JsonArray)!.Count != 1))
            throw new InvalidOperationException("CAPABILITY_ROOT_SCENARIO_UNRESOLVED");
        var scenarioId = selection["scenarioId"]?.GetValue<string>() ?? root["scenario_id"]?.GetValue<string>();
        if (scenarioId is null) throw new InvalidOperationException("CAPABILITY_ROOT_SCENARIO_UNRESOLVED");
        var effective = selection.DeepClone() as JsonObject ?? new JsonObject();
        effective["scenarioId"] = scenarioId;
        if (root["namespace_id"] is not null) effective["namespaceId"] = root["namespace_id"]!.DeepClone();
        var closure = await ReadAsync("capability-closure", "capability-closure", effective, 100000);
        var resolutions = resolution == "requirements"
            ? await ReadAsync("scenario-resolver-map", "scenario-resolver-map", effective, 100000)
            : null;
        var selectedMechanics = mechanics is not null && SameSource(mechanics, authority)
            ? mechanics
            : await ReadAsync("mechanic-definitions", "mechanic-definitions", effective, 100000);
        // Coherence is one capability's own reads (D10): every read that
        // assembles it describes the same snapshot, projection and view
        // definitions. Another capability of the delivery may come from
        // another source.
        foreach (var result in new[] { authority, closure, resolutions, selectedMechanics })
        {
            if (result is null) continue;
            if (result["truncated"]?.GetValue<bool>() == true || !SameSource(result, authority))
                throw new InvalidOperationException("DATABASE_AUTHORITY_NOT_COHERENT");
        }
        var graphSourceText = root["graph_source"]?.GetValue<string>()
            ?? throw new InvalidOperationException("DECLARED_GRAPH_SOURCE_MISSING:" + selection["capabilityId"]?.GetValue<string>());
        var graphSource = JsonNode.Parse(graphSourceText) as JsonObject
            ?? throw new InvalidOperationException("DECLARED_GRAPH_SOURCE_INVALID");
        return new AuthorityBundle(effective, authority, closure, resolutions, selectedMechanics, graphSource);
    }
}
