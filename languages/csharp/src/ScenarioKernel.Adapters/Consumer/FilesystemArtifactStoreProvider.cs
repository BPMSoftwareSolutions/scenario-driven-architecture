using System.Security.Cryptography;
using System.Text;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// Provider boundary for sda-filesystem-artifact-store.v1. Materializes one
/// artifact with same-volume atomic replacement, rejects escapes and symbolic
/// links, and binds a content-addressed reference back into the carrier.
/// </summary>
public static class FilesystemArtifactStoreProvider
{
    public static JsonNode? StoreArtifact(
        JsonObject configuration,
        JsonNode? input,
        JsonObject? context = null,
        string? bindingUrl = null)
    {
        var rootExecutionId = context?["rootExecutionId"]?.GetValue<string>();
        var testArtifactContext = context?["testArtifactContext"] as JsonObject;
        var projectedRoot = testArtifactContext is null
            ? Path.GetDirectoryName(FilePath(bindingUrl ?? AppContext.BaseDirectory))!
            : ResolveTestArtifactRoot(testArtifactContext);
        return StoreArtifactCore(configuration, input, projectedRoot, rootExecutionId, testArtifactContext);
    }

    internal static JsonNode? StoreArtifactCore(
        JsonObject configuration,
        JsonNode? input,
        string projectedRoot,
        string? rootExecutionId,
        JsonObject? testArtifactContext = null)
    {
        var content = AtPath(input, configuration["contentPath"]?.GetValue<string>() ?? string.Empty);
        if (content is not JsonValue contentValue || !contentValue.TryGetValue<string>(out var contentText))
            throw new InvalidOperationException("ARTIFACT_CONTENT_MISSING");
        var contentEncoding = configuration["encoding"]?.GetValue<string>() ?? "utf-8";
        var encoding = Encoding.GetEncoding(contentEncoding);
        var contentBytes = encoding.GetBytes(contentText);
        var contentByteDigest = Convert.ToHexString(SHA256.HashData(contentBytes)).ToLowerInvariant();
        var dynamicDirectory = configuration["directoryPath"] is null
            ? null : AtPath(input, configuration["directoryPath"]!.GetValue<string>())?.GetValue<string>();
        var declaredDirectory = configuration["directory"]?.GetValue<string>() ?? dynamicDirectory;
        if (string.IsNullOrEmpty(declaredDirectory) || Path.IsPathRooted(declaredDirectory))
            throw new InvalidOperationException("ARTIFACT_DIRECTORY_INVALID");
        var root = Path.GetFullPath(projectedRoot);
        var directory = Path.GetFullPath(Path.Combine(root, declaredDirectory));
        var rootPrefix = root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!(directory + Path.DirectorySeparatorChar).StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException("MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");
        var segments = declaredDirectory.Split(new[] { '/', '\\' }, StringSplitOptions.RemoveEmptyEntries);
        if (segments.Any(segment => segment is "." or "..") || declaredDirectory.Split(new[] { '/', '\\' }).Any(segment => segment == string.Empty))
            throw new InvalidOperationException("ARTIFACT_DIRECTORY_INVALID");
        if (IsLink(directory)) throw new InvalidOperationException("ARTIFACT_DIRECTORY_SYMLINK_REJECTED");
        var cursor = root;
        foreach (var segment in segments)
        {
            cursor = Path.Combine(cursor, segment);
            if (IsLink(cursor)) throw new InvalidOperationException("ARTIFACT_DIRECTORY_SYMBOLIC_LINK_REJECTED");
        }
        Directory.CreateDirectory(directory);
        var dynamicName = configuration["logicalNamePath"] is null
            ? null : AtPath(input, configuration["logicalNamePath"]!.GetValue<string>())?.GetValue<string>();
        var suffix = configuration["logicalNameSuffix"]?.GetValue<string>() ?? string.Empty;
        var logicalName = configuration["logicalNameFromContentSha256"] is JsonValue fromSha && fromSha.GetValue<bool>()
            ? $"{contentByteDigest}{suffix}"
            : configuration["logicalName"]?.GetValue<string>() ?? (dynamicName is null ? null : $"{dynamicName}{suffix}");
        if (string.IsNullOrEmpty(logicalName) || logicalName != Path.GetFileName(logicalName))
            throw new InvalidOperationException("ARTIFACT_LOGICAL_NAME_INVALID");
        var destination = Path.Combine(directory, logicalName);
        if (IsLink(destination)) throw new InvalidOperationException("ARTIFACT_DESTINATION_SYMBOLIC_LINK_REJECTED");
        if (configuration["existingDestinationPolicy"]?.GetValue<string>() == "reject" && File.Exists(destination))
            throw new InvalidOperationException("ARTIFACT_DESTINATION_EXISTS");
        var temporary = $"{destination}.{Guid.NewGuid():N}.tmp";
        try
        {
            File.WriteAllBytes(temporary, contentBytes);
            File.Move(temporary, destination, true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
        var result = input?.DeepClone() ?? new JsonObject();
        var target = AtPath(result, configuration["targetPath"]?.GetValue<string>() ?? string.Empty);
        if (target is not JsonObject targetObject) throw new InvalidOperationException("ARTIFACT_REFERENCE_TARGET_MISSING");
        targetObject["path"] = destination;
        targetObject["sha256"] = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(contentText))).ToLowerInvariant();
        targetObject["byteSha256"] = $"sha256:{contentByteDigest}";
        targetObject["byteLength"] = contentBytes.Length;
        targetObject["rootExecutionId"] = rootExecutionId;
        return result;
    }

    private static string ResolveTestArtifactRoot(JsonObject testArtifactContext)
    {
        if (testArtifactContext["testExecution"] is not JsonValue marker || !marker.GetValue<bool>())
            throw new InvalidOperationException("TEST_ARTIFACT_ROOT_CONTEXT_INVALID");
        var root = testArtifactContext["testArtifactRoot"]?.GetValue<string>();
        var rootMarker = testArtifactContext["testArtifactRootMarker"]?.GetValue<string>();
        if (string.IsNullOrEmpty(root) || string.IsNullOrEmpty(rootMarker) || !Path.IsPathRooted(root)
            || !Directory.Exists(root) || IsLink(root))
            throw new InvalidOperationException("TEST_ARTIFACT_ROOT_INVALID");
        var markerPath = Path.Combine(root, ".sda-test-artifact-root.json");
        if (!File.Exists(markerPath) || IsLink(markerPath)) throw new InvalidOperationException("TEST_ARTIFACT_ROOT_NOT_OWNED");
        JsonObject? document;
        try { document = JsonNode.Parse(File.ReadAllText(markerPath)) as JsonObject; }
        catch (Exception) { throw new InvalidOperationException("TEST_ARTIFACT_ROOT_NOT_OWNED"); }
        if (document?["marker"]?.GetValue<string>() != rootMarker || document?["root"]?.GetValue<string>() != root)
            throw new InvalidOperationException("TEST_ARTIFACT_ROOT_NOT_OWNED");
        return Path.GetFullPath(root);
    }

    private static bool IsLink(string path) =>
        (File.Exists(path) || Directory.Exists(path))
        && (File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0;

    private static string FilePath(string reference)
    {
        if (Uri.TryCreate(reference, UriKind.Absolute, out var uri) && uri.IsFile) return uri.LocalPath;
        return reference;
    }

    private static JsonNode? AtPath(JsonNode? value, string declaredPath)
    {
        if (string.IsNullOrEmpty(declaredPath)) return null;
        var segments = declaredPath.StartsWith('/')
            ? declaredPath[1..].Split('/', StringSplitOptions.RemoveEmptyEntries)
            : declaredPath.Split('.', StringSplitOptions.RemoveEmptyEntries);
        JsonNode? current = value;
        foreach (var raw in segments)
        {
            var segment = raw.Replace("~1", "/", StringComparison.Ordinal).Replace("~0", "~", StringComparison.Ordinal);
            current = current is JsonArray array && int.TryParse(segment, out var index)
                ? index >= 0 && index < array.Count ? array[index] : null
                : current?[segment];
        }
        return current;
    }
}
