using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Install;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# bootstrap installer contract (resolver 0): the shared digest rules,
/// the digest-named immutable install root, fail-closed verification and the
/// estate switch. The same contract is exercised natively by the Node and
/// Python resolver homes.
/// </summary>
public sealed class KernelInstallContractTests
{
    [Fact]
    public void Stable_json_and_manifest_digest_exclude_the_audit_fields()
    {
        Assert.Equal("{\"a\":[2,{\"c\":\"x\",\"d\":null}],\"b\":1}", StableJson(new JsonObject
        {
            ["b"] = 1,
            ["a"] = new JsonArray(2, new JsonObject { ["d"] = null, ["c"] = "x" })
        }));
        var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish", "sha256:" + new string('b', 64));
        Assert.Equal(ManifestType, manifest["manifestType"]!.GetValue<string>());
        Assert.Equal(ManifestDigestOf(manifest), manifest["manifestDigest"]!.GetValue<string>());
        manifest.Remove("publishedAt");
        Assert.Equal(ManifestDigestOf(manifest), manifest["manifestDigest"]!.GetValue<string>());
    }

    [Fact]
    public void Artifact_digest_is_path_and_content_bound()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-install-test-" + Guid.NewGuid());
        try
        {
            Directory.CreateDirectory(root);
            File.WriteAllText(Path.Combine(root, "b.txt"), "second");
            File.WriteAllText(Path.Combine(root, "a.txt"), "first");
            var baseline = ArtifactDigestOf(root);
            File.WriteAllText(Path.Combine(root, "a.txt"), "changed");
            Assert.NotEqual(baseline, ArtifactDigestOf(root));
            File.WriteAllText(Path.Combine(root, "a.txt"), "first");
            Assert.Equal(baseline, ArtifactDigestOf(root));
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Verify_fails_closed_on_digest_mismatch_and_switch_points_the_estate()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-install-test-" + Guid.NewGuid());
        try
        {
            var staging = Path.Combine(root, "staging");
            Directory.CreateDirectory(Path.Combine(staging, "languages"));
            File.WriteAllText(Path.Combine(staging, "KernelEntry.exe"), "binary");
            var artifactDigest = ArtifactDigestOf(staging);
            var installDir = Path.Combine(root, artifactDigest["sha256:".Length..]);
            Directory.Move(staging, installDir);
            var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish", artifactDigest);
            WriteJson(Path.Combine(installDir, "kernel-install-manifest.json"), manifest);

            var verified = KernelInstaller.Verify(installDir);
            Assert.Equal("VERIFIED", verified.Status);
            Assert.Equal(artifactDigest, verified.ArtifactDigest);

            var estate = Path.Combine(root, "estate");
            Directory.CreateDirectory(estate);
            var config = new JsonObject
            {
                ["configurationType"] = "sfx-project.v1",
                ["deliveries"] = new JsonObject
                {
                    ["database-memory"] = new JsonObject { ["type"] = "process", ["command"] = "old", ["cwd"] = ".", ["args"] = new JsonArray() }
                }
            };
            WriteJson(Path.Combine(estate, "sfx.config.json"), config);
            var switched = EstateSwitch.Switch(new JsonObject { ["estate"] = estate, ["installRoot"] = root });
            Assert.Equal("csharp", switched["kernelLanguage"]!.GetValue<string>());
            var written = ReadJson(Path.Combine(estate, "sfx.config.json"));
            var delivery = written["deliveries"]!["database-memory"]!.AsObject();
            Assert.Equal(Path.Combine(installDir, "KernelEntry.exe"), delivery["command"]!.GetValue<string>());
            Assert.Equal(installDir, delivery["cwd"]!.GetValue<string>());

            File.WriteAllText(Path.Combine(installDir, "tampered.txt"), "tampered");
            var refusal = Assert.Throws<KernelInstallException>(() => KernelInstaller.Verify(installDir));
            Assert.Equal("KERNEL_INSTALL_DIGEST_MISMATCH", refusal.Code);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Rid_and_install_root_follow_the_matrix()
    {
        Assert.Contains(KernelInstaller.HostRid(), KernelInstaller.Rids.Keys);
        var root = KernelInstaller.DefaultInstallRoot();
        Assert.EndsWith("sfx" + Path.DirectorySeparatorChar + "kernel", root);
    }
}
