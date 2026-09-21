using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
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
    private static readonly string[] DeclaredCredentials =
        ["DB_CONNECTION_STRING", "RAPID_API_KEY", "LOC_OPENAI_API_KEY", "LOC_GEMINI_API_KEY", "sidefx-connection-string"];

    private static JsonArray DeclaredCredentialArray() =>
        new(DeclaredCredentials.Select(item => (JsonNode?)item).ToArray());

    private static string CreateDeclaredEstate(string root)
    {
        var estate = Path.Combine(root, "estate");
        WriteJson(Path.Combine(estate, "config", "kernel-vault-references.json"), new JsonObject
        {
            ["declarationType"] = KernelInstaller.VaultReferencesDeclarationType,
            ["bootCredentialReference"] = DeclaredCredentials[0],
            ["credentialReferences"] = DeclaredCredentialArray()
        });
        return estate;
    }

    [Fact]
    public void Stable_json_and_manifest_digest_exclude_the_audit_fields()
    {
        Assert.Equal("{\"a\":[2,{\"c\":\"x\",\"d\":null}],\"b\":1}", StableJson(new JsonObject
        {
            ["b"] = 1,
            ["a"] = new JsonArray(2, new JsonObject { ["d"] = null, ["c"] = "x" })
        }));
        var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish",
            "sha256:" + new string('b', 64), DeclaredCredentials, DeclaredCredentials[0]);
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
            var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish",
                artifactDigest, DeclaredCredentials, DeclaredCredentials[0]);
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

            // The freshly installed digest root itself is an admitted install:
            // switch admits it directly instead of searching for a child manifest.
            var switchedDirect = EstateSwitch.Switch(new JsonObject { ["estate"] = estate, ["installRoot"] = installDir });
            Assert.Equal(installDir, switchedDirect["installRoot"]!.GetValue<string>());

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

    [Fact]
    public void Staged_dependencies_are_inspected_and_recorded_in_the_manifest()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-install-deps-" + Guid.NewGuid());
        try
        {
            var staging = Path.Combine(root, "staging");
            Directory.CreateDirectory(Path.Combine(staging, "runtimes", "win-x64", "native"));
            File.WriteAllText(Path.Combine(staging, "KernelEntry.exe"), string.Empty);
            File.WriteAllText(Path.Combine(staging, "hostfxr.dll"), string.Empty);
            File.WriteAllText(Path.Combine(staging, "Microsoft.Data.SqlClient.dll"), string.Empty);
            File.WriteAllText(Path.Combine(staging, "ScenarioKernel.Adapters.dll"), string.Empty);
            File.WriteAllText(Path.Combine(staging, "runtimes", "win-x64", "native", "Microsoft.Data.SqlClient.SNI.dll"), string.Empty);

            var records = KernelInstaller.InspectStagedDependencies(staging, "win-x64", "KernelEntry.exe");
            Assert.Contains(records, item => item!["name"]!.GetValue<string>() == "Microsoft.Data.SqlClient.dll");
            Assert.Contains(records, item => item!["name"]!.GetValue<string>() == "Microsoft.Data.SqlClient.SNI.dll");
            var manifest = KernelInstaller.BuildManifest("win-x64", new string('a', 40), "clean", "publish",
                "sha256:" + new string('b', 64), DeclaredCredentials, DeclaredCredentials[0], records);
            Assert.Equal(records.Count, manifest["stagedDependencies"]!.AsArray().Count);

            File.Delete(Path.Combine(staging, "Microsoft.Data.SqlClient.dll"));
            var refusal = Assert.Throws<KernelInstallException>(() =>
                KernelInstaller.InspectStagedDependencies(staging, "win-x64", "KernelEntry.exe"));
            Assert.Equal("KERNEL_RUNTIME_DEPENDENCY_MISSING", refusal.Code);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Provision_stores_through_the_realization_refuses_overwrite_and_seals()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-install-provision-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var keyRoot = Path.Combine(root, "keys");
            static byte[] Transform(byte[] value) => value.Select(item => (byte)(item ^ 0x5a)).ToArray();
            var realization = CredentialRealization.CreatePlatformRealization(
                Transform, Transform, keyRoot, platform: "windows", realizationId: "windows-credential-store-provider");
            var options = new JsonObject { ["storeLocator"] = locator, ["estate"] = CreateDeclaredEstate(root) };
            var first = KernelProvision.Provision(options, "provision-sentinel", realization);
            Assert.Equal("PROVISIONED", first["status"]!.GetValue<string>());
            Assert.Equal("DB_CONNECTION_STRING", first["referenceName"]!.GetValue<string>());
            var vaultText = File.ReadAllText(Path.Combine(locator, "vault.json"));
            Assert.DoesNotContain("provision-sentinel", vaultText);
            Assert.Equal(1, Directory.GetFiles(keyRoot).Length);

            var effectContext = new GovernedEffectContext
            {
                CredentialStoreRealization = new KernelCredentialStoreRealization
                {
                    RealizationId = realization.RealizationId,
                    ReleaseKeyHandle = realization.ReleaseKeyHandle
                }
            };
            var applied = CredentialStore.ApplyCredential(new JsonObject
            {
                ["operation"] = "apply",
                ["storeLocator"] = locator,
                ["allowedReferenceNames"] = new JsonArray("DB_CONNECTION_STRING"),
                ["maximumSecretBytes"] = 8192,
                ["referencePolicy"] = new JsonArray(new JsonObject
                {
                    ["referenceName"] = "DB_CONNECTION_STRING",
                    ["requestingCapabilityIds"] = new JsonArray("provision-conformance"),
                    ["endpointAuthorityDigests"] = new JsonArray("provision-conformance"),
                    ["effectScopes"] = new JsonArray("provision-conformance"),
                    ["lifetimeMilliseconds"] = 60000,
                    ["injectionRule"] = new JsonObject { ["id"] = "provision-conformance.v1", ["headerName"] = "x-provision" }
                })
            }, new JsonObject
            {
                ["credentialReference"] = "DB_CONNECTION_STRING",
                ["invocationIdentity"] = "provision-conformance",
                ["requestingCapabilityId"] = "provision-conformance",
                ["endpointAuthorityDigest"] = "provision-conformance",
                ["effectScope"] = "provision-conformance"
            }, effectContext);
            Assert.Equal("CREDENTIAL_BOUND", applied["disposition"]!.GetValue<string>());
            Assert.Equal("provision-sentinel",
                effectContext.CredentialBindings[applied["opaqueBindingId"]!.GetValue<string>()].Credential);

            var refusal = Assert.Throws<KernelInstallException>(() =>
                KernelProvision.Provision(options, "provision-sentinel", realization));
            Assert.Equal("CREDENTIAL_ALREADY_PROVISIONED", refusal.Code);
            var replaced = KernelProvision.Provision(
                new JsonObject { ["storeLocator"] = locator, ["replace"] = true, ["estate"] = CreateDeclaredEstate(root) },
                "provision-sentinel-two", realization);
            Assert.True(replaced["replacement"]!.GetValue<bool>());

            var sealedRealization = CredentialRealization.CreatePlatformRealization(platform: "linux", keyRoot: keyRoot);
            var sealedRefusal = Assert.Throws<KernelInstallException>(() => KernelProvision.Provision(
                new JsonObject { ["storeLocator"] = Path.Combine(root, "sealed-vault"), ["estate"] = CreateDeclaredEstate(root) },
                "provision-sentinel", sealedRealization));
            Assert.Equal("VAULT_SEALED", sealedRefusal.Code);

            var undeclared = Assert.Throws<KernelInstallException>(() => KernelProvision.Provision(
                new JsonObject { ["storeLocator"] = Path.Combine(root, "undeclared-vault") }, "provision-sentinel", realization));
            Assert.Equal("CREDENTIAL_REFERENCE_NOT_DECLARED", undeclared.Code);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Install_and_provision_fail_closed_without_a_declared_vault_roster()
    {
        var root = Path.Combine(Path.GetTempPath(), "sfx-install-references-" + Guid.NewGuid());
        try
        {
            Directory.CreateDirectory(root);
            var missing = Assert.Throws<KernelInstallException>(() => KernelInstaller.Install(new JsonObject
            {
                ["rid"] = KernelInstaller.HostRid(),
                ["outputDir"] = root,
                ["sourceRoot"] = RepositoryPaths.RepositoryRoot,
                ["estate"] = Path.Combine(root, "no-estate")
            }));
            Assert.Equal("KERNEL_VAULT_REFERENCES_NOT_DECLARED", missing.Code);

            var absent = Assert.Throws<KernelInstallException>(() => KernelInstaller.Install(new JsonObject
            {
                ["rid"] = KernelInstaller.HostRid(),
                ["outputDir"] = root,
                ["sourceRoot"] = RepositoryPaths.RepositoryRoot
            }));
            Assert.Equal("KERNEL_VAULT_REFERENCES_NOT_DECLARED", absent.Code);

            var empty = Path.Combine(root, "empty-estate");
            WriteJson(Path.Combine(empty, "config", "kernel-vault-references.json"), new JsonObject
            {
                ["declarationType"] = KernelInstaller.VaultReferencesDeclarationType,
                ["credentialReferences"] = new JsonArray()
            });
            var unusable = Assert.Throws<KernelInstallException>(() => KernelInstaller.Install(new JsonObject
            {
                ["rid"] = KernelInstaller.HostRid(),
                ["outputDir"] = root,
                ["sourceRoot"] = RepositoryPaths.RepositoryRoot,
                ["estate"] = empty
            }));
            Assert.Equal("KERNEL_VAULT_REFERENCES_NOT_DECLARED", unusable.Code);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Trait("Cost", "High")]
    [Fact]
    public void Install_publishes_the_self_contained_set_and_records_its_dependencies()
    {
        var rid = KernelInstaller.HostRid();
        var output = Path.Combine(Path.GetTempPath(), "sfx-kernel-install-" + Guid.NewGuid());
        try
        {
            var result = KernelInstaller.Install(new JsonObject
            {
                ["rid"] = rid,
                ["outputDir"] = output,
                ["sourceRoot"] = RepositoryPaths.RepositoryRoot,
                ["estate"] = CreateDeclaredEstate(output),
                ["allowDirty"] = true
            });
            Assert.Equal("INSTALLED", result.Status);
            Assert.Equal(DeclaredCredentials, result.Manifest["vaultRealization"]!["credentialReferences"]!
                .AsArray().Select(node => node!.GetValue<string>()));
            Assert.Equal(DeclaredCredentials[0],
                result.Manifest["vaultRealization"]!["bootCredentialReference"]!.GetValue<string>());
            var records = result.Manifest["stagedDependencies"]!.AsArray();
            Assert.Contains(records, item => item!["name"]!.GetValue<string>() == "Microsoft.Data.SqlClient.dll");
            Assert.True(File.Exists(Path.Combine(result.InstallDir, "Microsoft.Data.SqlClient.dll")),
                "the staged install carries the database driver");
            Assert.Equal("VERIFIED", KernelInstaller.Verify(result.InstallDir).Status);
        }
        finally
        {
            if (Directory.Exists(output)) Directory.Delete(output, recursive: true);
        }
    }
}
