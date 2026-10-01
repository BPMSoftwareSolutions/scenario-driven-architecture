using System.Security.Cryptography;
using System.Text;
using ScenarioKernel.Install;

public sealed class KernelInstallLinkTests
{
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
            Directory.Delete(link);
            foreach (var target in new[] { "../missing", "../../", "..", "value", Path.Combine(root, "data") })
            {
                Directory.CreateSymbolicLink(link, target);
                Assert.Throws<KernelInstallException>(() => KernelInstallContract.ArtifactDigestOf(root));
                Directory.Delete(link);
            }
        }
        finally { Directory.Delete(root, true); }
    }
}
