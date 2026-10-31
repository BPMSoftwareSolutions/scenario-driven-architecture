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
    /// selection or option is a different read. Supplied mechanics are returned
    /// as supplied, exactly as an uncached read returns them.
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
        return mechanics is null ? bundle : bundle with { Mechanics = mechanics };
    }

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
        var selectedMechanics = mechanics ?? await ReadAsync("mechanic-definitions", "mechanic-definitions", effective, 100000);
        foreach (var result in new[] { authority, closure, resolutions, selectedMechanics })
        {
            if (result is null) continue;
            if (result["truncated"]?.GetValue<bool>() == true
                || result["snapshotId"]?.GetValue<string>() != authority["snapshotId"]?.GetValue<string>()
                || result["projectionDigest"]?.GetValue<string>() != authority["projectionDigest"]?.GetValue<string>()
                || result["viewDefinitionDigest"]?.GetValue<string>() != authority["viewDefinitionDigest"]?.GetValue<string>())
                throw new InvalidOperationException("DATABASE_AUTHORITY_NOT_COHERENT");
        }
        var graphSourceText = root["graph_source"]?.GetValue<string>()
            ?? throw new InvalidOperationException("DECLARED_GRAPH_SOURCE_MISSING:" + selection["capabilityId"]?.GetValue<string>());
        var graphSource = JsonNode.Parse(graphSourceText) as JsonObject
            ?? throw new InvalidOperationException("DECLARED_GRAPH_SOURCE_INVALID");
        return new AuthorityBundle(effective, authority, closure, resolutions, selectedMechanics, graphSource);
    }
}
