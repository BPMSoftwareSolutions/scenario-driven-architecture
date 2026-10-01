using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Install;

/// <summary>
/// The kernel bootstrap installer contract, shared byte-for-byte with the Node
/// and Python resolver homes:
/// <c>languages/typescript/src/kernel/install/kernel-install.mjs</c> and
/// <c>languages/python/src/scenario_kernel/kernel/install/kernel_install.py</c>.
/// The manifest schema is <c>sfx-kernel-install-manifest.v1</c>; the artifact
/// digest names the immutable install root. Digest disagreement fails closed.
/// </summary>
public static class KernelInstallContract
{
    public const string ManifestType = "sfx-kernel-install-manifest.v1";
    public const string CarrierContract = "sfx-command-delivery.v1";
    public const string KernelSpecification = "scenario-kernel.v1";
    public const string ObservationPrefix = "SFX_OBSERVATION";
    public const string ReceiptType = "sfx-kernel-install-receipt.v1";
    public const string InstallRootToken = "{installRoot}";

    public static readonly IReadOnlySet<string> MetadataFiles = new HashSet<string>(StringComparer.Ordinal)
    {
        "kernel-install-manifest.json", "kernel-manifest.json", "kernel-install-receipt.json",
        "kernel-acceptance-receipt.json", "kernel-acceptance-suite.json"
    };

    public static string Sha256Hex(byte[] value) => Convert.ToHexString(SHA256.HashData(value)).ToLowerInvariant();

    public static string StableJson(JsonNode? value)
    {
        if (value is null) return "null";
        if (value is JsonArray array) return $"[{string.Join(",", array.Select(StableJson))}]";
        if (value is JsonObject obj)
        {
            var ordered = obj.Select(item => item.Key).OrderBy(key => key, StringComparer.Ordinal)
                .Select(key => $"\"{JsonEscape(key)}\":{StableJson(obj[key])}");
            return $"{{{string.Join(",", ordered)}}}";
        }
        if (value is JsonValue scalar)
        {
            if (scalar.TryGetValue<string>(out var text)) return $"\"{JsonEscape(text)}\"";
            if (scalar.TryGetValue<bool>(out var flag)) return flag ? "true" : "false";
            if (scalar.TryGetValue<long>(out var number)) return number.ToString(CultureInfo.InvariantCulture);
            if (scalar.TryGetValue<int>(out var integer)) return integer.ToString(CultureInfo.InvariantCulture);
            if (scalar.TryGetValue<double>(out var real)) return real.ToString("R", CultureInfo.InvariantCulture);
            if (scalar.TryGetValue<decimal>(out var exact)) return exact.ToString(CultureInfo.InvariantCulture);
        }
        return value.ToJsonString(new JsonSerializerOptions { WriteIndented = false });
    }

    private static string JsonEscape(string value)
    {
        var builder = new StringBuilder(value.Length + 2);
        foreach (var character in value)
        {
            switch (character)
            {
                case '"': builder.Append("\\\""); break;
                case '\\': builder.Append("\\\\"); break;
                case '\b': builder.Append("\\b"); break;
                case '\f': builder.Append("\\f"); break;
                case '\n': builder.Append("\\n"); break;
                case '\r': builder.Append("\\r"); break;
                case '\t': builder.Append("\\t"); break;
                default:
                    if (character < 0x20)
                        builder.Append("\\u").Append(((int)character).ToString("x4", CultureInfo.InvariantCulture));
                    else builder.Append(character);
                    break;
            }
        }
        return builder.ToString();
    }

    public static string ManifestDigestOf(JsonObject manifest)
    {
        var digestible = new JsonObject();
        foreach (var (key, value) in manifest)
        {
            if (key is "manifestDigest" or "publishedAt") continue;
            digestible[key] = value?.DeepClone();
        }
        return $"sha256:{Sha256Hex(Encoding.UTF8.GetBytes(StableJson(digestible)))}";
    }

    public static IReadOnlyList<string> ListFiles(string root)
    {
        var found = new List<string>();
        void Visit(string directory)
        {
            foreach (var entry in Directory.EnumerateFileSystemEntries(directory)
                         .OrderBy(item => item, StringComparer.Ordinal))
            {
                if ((File.GetAttributes(entry) & FileAttributes.ReparsePoint) != 0)
                    found.Add(Path.GetRelativePath(root, entry).Replace('\\', '/'));
                else if (Directory.Exists(entry)) Visit(entry);
                else if (File.Exists(entry))
                    found.Add(Path.GetRelativePath(root, entry).Replace('\\', '/'));
            }
        }
        Visit(root);
        found.Sort(StringComparer.Ordinal);
        return found;
    }

    public static string ArtifactDigestOf(string root, IReadOnlySet<string>? excluded = null)
    {
        var excludedFiles = excluded ?? MetadataFiles;
        var lines = new List<string>();
        foreach (var relative in ListFiles(root))
        {
            if (excludedFiles.Contains(relative)) continue;
            var file = Path.Combine(root, relative);
            var bytes = (File.GetAttributes(file) & FileAttributes.ReparsePoint) != 0
                ? Encoding.UTF8.GetBytes("symlink\0" + ContainedLinkTarget(root, file))
                : File.ReadAllBytes(file);
            lines.Add($"{relative}\t{Sha256Hex(bytes)}");
        }
        return $"sha256:{Sha256Hex(Encoding.UTF8.GetBytes(string.Join("\n", lines) + "\n"))}";
    }

    private static bool Inside(string root, string target)
    {
        var relative = Path.GetRelativePath(Path.GetFullPath(root), Path.GetFullPath(target));
        return relative != "." && relative != ".." && !relative.StartsWith(".." + Path.DirectorySeparatorChar, StringComparison.Ordinal)
            && !Path.IsPathRooted(relative);
    }

    private static string ContainedLinkTarget(string root, string file)
    {
        try
        {
            FileSystemInfo info = Directory.Exists(file) ? new DirectoryInfo(file) : new FileInfo(file);
            var target = info.LinkTarget ?? throw new IOException();
            var lexical = Path.GetFullPath(Path.Combine(Path.GetDirectoryName(file)!, target));
            var resolved = info.ResolveLinkTarget(true) ?? throw new IOException();
            if (Path.IsPathRooted(target) || !Inside(root, lexical) || !resolved.Exists || !Inside(root, resolved.FullName)
                || (resolved is DirectoryInfo && (lexical == Path.GetDirectoryName(file) || Inside(lexical, Path.GetDirectoryName(file)!))))
                throw new IOException();
            return Path.GetRelativePath(Path.GetDirectoryName(file)!, lexical).Replace('\\', '/');
        }
        catch (Exception error) when (error is IOException or UnauthorizedAccessException or ArgumentException)
        {
            throw new KernelInstallException("KERNEL_INSTALL_LINK_REJECTED", $"Installed link {Path.GetRelativePath(root, file)} must resolve inside the installation without a cycle.");
        }
    }

    public static string? OptionalText(JsonObject value, string key) =>
        value[key] is JsonValue scalar && scalar.TryGetValue<string>(out var text) ? text : null;

    public static JsonObject ReadJson(string file) =>
        JsonNode.Parse(File.ReadAllText(file).TrimStart('\uFEFF')) as JsonObject
        ?? throw new KernelInstallException("KERNEL_MANIFEST_REJECTED", $"No JSON object at {file}.");

    public static void WriteJson(string file, JsonObject value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file, value.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
    }
}

public sealed class KernelInstallException : Exception
{
    public KernelInstallException(string code, string message, int exitCode = 4, JsonNode? details = null)
        : base(message)
    {
        Code = code;
        ExitCode = exitCode;
        Details = details;
    }

    public string Code { get; }
    public int ExitCode { get; }
    public JsonNode? Details { get; }
}
