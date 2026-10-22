using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// A source-kind provider for declared JSON documents. The read entry carries
/// <c>document.path</c>; the provider reads that document beneath its admitted
/// root and returns it as the single value of a one-row recordset. This is the
/// JSON-first boot shape the kernel used before the durable database turn.
/// </summary>
public sealed class JsonDataSourceProvider
{
    private readonly string root;

    public JsonDataSourceProvider(string root)
    {
        this.root = Path.GetFullPath(root);
    }

    public DataAccessSourceResolver CreateResolver() => async (entry, _, _, _) =>
    {
        var readId = entry["readId"]?.GetValue<string>() ?? "unknown";
        var document = entry["document"] as JsonObject
            ?? throw new InvalidOperationException("DATA_ACCESS_DOCUMENT_NOT_DECLARED:" + readId);
        var path = document["path"]?.GetValue<string>();
        if (string.IsNullOrWhiteSpace(path))
            throw new InvalidOperationException("DATA_ACCESS_DOCUMENT_PATH_MISSING:" + readId);
        var resolved = Path.GetFullPath(Path.Combine(root, path));
        var relative = Path.GetRelativePath(root, resolved);
        if (relative == ".." || relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
            || Path.IsPathRooted(relative))
            throw new InvalidOperationException("DATA_ACCESS_DOCUMENT_OUTSIDE_ROOT:" + readId);
        if (!File.Exists(resolved))
            throw new InvalidOperationException("DATA_ACCESS_DOCUMENT_UNAVAILABLE:" + readId);
        JsonNode? parsed;
        try
        {
            parsed = JsonNode.Parse(await File.ReadAllTextAsync(resolved));
        }
        catch (System.Text.Json.JsonException)
        {
            throw new InvalidOperationException("DATA_ACCESS_DOCUMENT_MALFORMED:" + readId);
        }
        return new JsonObject
        {
            ["recordsets"] = new JsonArray(new JsonArray(new JsonObject { ["value"] = parsed }))
        };
    };
}
