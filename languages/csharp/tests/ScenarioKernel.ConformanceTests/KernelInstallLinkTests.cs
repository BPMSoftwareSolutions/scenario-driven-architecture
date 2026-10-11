using System.Security.Cryptography;
using System.Text;
using ScenarioKernel.Install;

public sealed class KernelInstallLinkTests
{
    // A dangling or self-referential directory symlink is unlinked, not
    // followed: on Unix File.Delete is unlink(2); on Windows a directory
    // symlink still needs Directory.Delete. Directory.Delete on a dangling
    // symlink throws DirectoryNotFoundException on this Linux runtime.
    private static void DeleteLink(string path)
    {
        if (OperatingSystem.IsWindows()) Directory.Delete(path);
        else File.Delete(path);
    }

    [Fact]
    public void LinksHaveSharedDigestAndUncontainedTargetsRefuse()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-links-" + Guid.NewGuid());
        Directory.CreateDirectory(Path.Combine(root, "data"));
        Directory.CreateDirectory(Path.Combine(root, "packages"));
        var link = Path.Combine(root, "packages", "value");
        static string Hash(string text) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text))).ToLowerInvariant();
        try
        {
            File.WriteAllText(Path.Combine(root, "data", "value.txt"), "value");
            Directory.CreateSymbolicLink(link, "../data");
            var expected = "sha256:" + Hash($"data/value.txt\t{Hash("value")}\npackages/value\t{Hash("symlink\0../data")}\n");
            Assert.Equal(expected, KernelInstallContract.ArtifactDigestOf(root));
            DeleteLink(link);
            foreach (var target in new[] { "../missing", "../../", "..", "value", Path.Combine(root, "data") })
            {
                Directory.CreateSymbolicLink(link, target);
                Assert.Throws<KernelInstallException>(() => KernelInstallContract.ArtifactDigestOf(root));
                DeleteLink(link);
            }
        }
        finally { Directory.Delete(root, true); }
    }
}
