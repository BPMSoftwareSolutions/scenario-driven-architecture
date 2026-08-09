using System.Security.Cryptography;
using System.Text;

namespace ScenarioKernel.Adapters.Consumer;

public sealed record ArtifactReference(string Path, string Sha256);

/// <summary>Durably materializes an artifact using same-volume atomic replacement.</summary>
public sealed class AtomicFilesystemArtifactStore
{
    public ArtifactReference Store(
        string content,
        string rootDirectory,
        string directory,
        string logicalName)
    {
        var root = Path.GetFullPath(rootDirectory);
        var targetDirectory = Path.GetFullPath(Path.Combine(root, directory));
        var rootPrefix = root.TrimEnd(Path.DirectorySeparatorChar) + Path.DirectorySeparatorChar;
        if (!targetDirectory.StartsWith(rootPrefix, StringComparison.OrdinalIgnoreCase) &&
            !string.Equals(targetDirectory, root, StringComparison.OrdinalIgnoreCase))
            throw new InvalidOperationException(
                "MISSING_SDA_PLATFORM_CAPABILITY: artifact directory escapes the projected workspace.");

        Directory.CreateDirectory(targetDirectory);
        var destination = Path.Combine(targetDirectory, logicalName);
        var temporary = Path.Combine(targetDirectory, $"{logicalName}.{Guid.NewGuid():N}.tmp");
        try
        {
            File.WriteAllText(temporary, content, new UTF8Encoding(false));
            File.Move(temporary, destination, true);
        }
        finally
        {
            if (File.Exists(temporary)) File.Delete(temporary);
        }
        var digest = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(content))).ToLowerInvariant();
        return new ArtifactReference(destination, digest);
    }
}
