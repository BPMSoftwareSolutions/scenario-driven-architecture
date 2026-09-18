using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# credential vault and host realization contract: store/apply releases
/// one-use bindings, and a sealed realization or absent entry fails closed with
/// VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE.
/// </summary>
public sealed class CredentialVaultTests
{
    private static GovernedEffectContext Context(CredentialRealization.CredentialStoreRealization realization) =>
        new()
        {
            CredentialStoreRealization = new KernelCredentialStoreRealization
            {
                RealizationId = realization.RealizationId,
                ReleaseKeyHandle = realization.ReleaseKeyHandle
            }
        };

    private static JsonObject StoreConfiguration(string locator) => new()
    {
        ["operation"] = "store",
        ["storeLocator"] = locator,
        ["maximumSecretBytes"] = 4096,
        ["allowedReferenceNames"] = new JsonArray("DB_CONNECTION_STRING")
    };

    private static JsonObject ApplyConfiguration(string locator) => new()
    {
        ["operation"] = "apply",
        ["storeLocator"] = locator,
        ["maximumSecretBytes"] = 4096,
        ["allowedReferenceNames"] = new JsonArray("DB_CONNECTION_STRING"),
        ["referencePolicy"] = new JsonArray(new JsonObject
        {
            ["referenceName"] = "DB_CONNECTION_STRING",
            ["requestingCapabilityIds"] = new JsonArray("sda-kernel-boot"),
            ["endpointAuthorityDigests"] = new JsonArray("ground"),
            ["effectScopes"] = new JsonArray("kernel-boot-database-connection"),
            ["lifetimeMilliseconds"] = 60000,
            ["injectionRule"] = new JsonObject { ["id"] = "rule.v1", ["headerName"] = "Authorization" }
        })
    };

    private static JsonObject ApplyPayload() => new()
    {
        ["credentialReference"] = "DB_CONNECTION_STRING",
        ["invocationIdentity"] = "sda-kernel-boot",
        ["requestingCapabilityId"] = "sda-kernel-boot",
        ["endpointAuthorityDigest"] = "ground",
        ["effectScope"] = "kernel-boot-database-connection"
    };

    private static CredentialRealization.CredentialStoreRealization IdentityRealization(string locator, string keyRoot) =>
        CredentialRealization.CreatePlatformRealization(
            wrap: value => value,
            unwrap: value => value,
            keyRoot: keyRoot,
            platform: "conformance");

    [Fact]
    public void Store_then_apply_releases_one_use_credential()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-test-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var context = Context(IdentityRealization(locator, Path.Combine(root, "keys")));
            var stored = CredentialStore.InvokeSecretVault(
                StoreConfiguration(locator),
                new JsonObject { ["referenceName"] = "DB_CONNECTION_STRING", ["secret"] = "Server=conformance" },
                context);
            Assert.Equal("CREDENTIAL_STORED", stored["disposition"]!.GetValue<string>());
            Assert.True(stored["nonDisclosureVerified"]!.GetValue<bool>());
            Assert.DoesNotContain("Server=conformance", stored.ToJsonString());

            var applied = CredentialStore.InvokeSecretVault(ApplyConfiguration(locator), ApplyPayload(), context);
            Assert.Equal("CREDENTIAL_BOUND", applied["disposition"]!.GetValue<string>());
            var binding = context.CredentialBindings[applied["opaqueBindingId"]!.GetValue<string>()];
            Assert.Equal("Server=conformance", binding.Credential);
            Assert.Equal("authorization", binding.HeaderName);
            Assert.Equal("kernel-boot-database-connection", binding.EffectScope);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Absent_entry_fails_closed_with_credential_not_available()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-test-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var context = Context(IdentityRealization(locator, Path.Combine(root, "keys")));
            var applied = CredentialStore.InvokeSecretVault(ApplyConfiguration(locator), ApplyPayload(), context);
            Assert.Equal("CREDENTIAL_NOT_AVAILABLE", applied["disposition"]!.GetValue<string>());
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Sealed_realization_fails_closed_with_vault_sealed()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-test-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var context = Context(CredentialRealization.CreatePlatformRealization(keyRoot: Path.Combine(root, "keys"), platform: "conformance"));
            var applied = CredentialStore.InvokeSecretVault(ApplyConfiguration(locator), ApplyPayload(), context);
            Assert.Equal("VAULT_SEALED", applied["disposition"]!.GetValue<string>());
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Platform_keystore_wraps_and_releases_the_master_key_handle()
    {
        if (!OperatingSystem.IsWindows()) return;
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-test-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var realization = CredentialRealization.CreatePlatformRealization(keyRoot: Path.Combine(root, "keys"), platform: "windows");
            var first = realization.ReleaseKeyHandle(locator);
            Assert.NotNull(first);
            Assert.False(first!["sealed"]?.GetValue<bool>() ?? false);
            var second = realization.ReleaseKeyHandle(locator);
            Assert.Equal(first["keyBytes"]!.GetValue<string>(), second!["keyBytes"]!.GetValue<string>());
            Assert.Equal(first["vaultId"]!.GetValue<string>(), second["vaultId"]!.GetValue<string>());

            // The vault contract's Windows profile resolves to the same DPAPI body.
            var alias = CredentialRealization.CreatePlatformRealization(
                keyRoot: Path.Combine(root, "alias-keys"), platform: "windows",
                realizationId: "windows-credential-store-provider");
            Assert.Equal("windows-credential-store-provider", alias.RealizationId);
            var aliasHandle = alias.ReleaseKeyHandle(Path.Combine(root, "alias-vault"));
            Assert.False(aliasHandle!["sealed"]?.GetValue<bool>() ?? false);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Linux_secret_service_keystore_owns_reference_addressed_key_custody()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-linux-test-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var keyRoot = Path.Combine(root, "keys");
            var items = new Dictionary<string, byte[]>(StringComparer.Ordinal);
            var realization = new CredentialRealization.CredentialStoreRealization(
                CredentialRealization.LinuxCredentialStoreRealizationId, keyRoot, null, null,
                (reference, keyBytes) =>
                {
                    items[reference] = (byte[])keyBytes.Clone();
                    return System.Text.Encoding.UTF8.GetBytes(reference);
                },
                (reference, _) => items[reference]);
            Assert.Equal("linux-secret-service-credential-store-provider", realization.RealizationId);

            // The item scope is the convention every kernel's Linux
            // realization shares.
            Assert.Equal("default", CredentialRealization.SecretServiceCollection);
            Assert.Equal("sfx-credential-vault", CredentialRealization.SecretServiceItemLabel);
            Assert.Equal("service", CredentialRealization.SecretServiceServiceAttribute);
            Assert.Equal("key", CredentialRealization.SecretServiceKeyAttribute);

            var context = Context(realization);
            var stored = CredentialStore.InvokeSecretVault(
                StoreConfiguration(locator),
                new JsonObject { ["referenceName"] = "DB_CONNECTION_STRING", ["secret"] = "Server=secret-service-conformance" },
                context);
            Assert.Equal("CREDENTIAL_STORED", stored["disposition"]!.GetValue<string>());
            Assert.DoesNotContain("Server=secret-service-conformance", stored.ToJsonString());

            var reference = CredentialRealization.KeyRecordId(locator);
            Assert.Equal(new[] { reference }, items.Keys);
            Assert.Equal(32, items[reference].Length);
            var recordText = File.ReadAllText(CredentialRealization.KeyRecordPath(locator, keyRoot));
            Assert.Contains(Convert.ToBase64String(System.Text.Encoding.UTF8.GetBytes(reference)), recordText);
            Assert.DoesNotContain(Convert.ToHexString(items[reference]).ToLowerInvariant(), recordText);

            var applied = CredentialStore.InvokeSecretVault(ApplyConfiguration(locator), ApplyPayload(), context);
            Assert.Equal("CREDENTIAL_BOUND", applied["disposition"]!.GetValue<string>());
            Assert.Equal("linux-secret-service-credential-store-provider", applied["realization"]!.GetValue<string>());
            var binding = context.CredentialBindings[applied["opaqueBindingId"]!.GetValue<string>()];
            Assert.Equal("Server=secret-service-conformance", binding.Credential);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Platform_selection_names_the_declared_realization_profile()
    {
        var hostProfile = CredentialRealization.DefaultRealizationIdForHost();
        if (OperatingSystem.IsWindows()) Assert.Equal("dpapi-credential-store-provider", hostProfile);
        if (OperatingSystem.IsMacOS()) Assert.Equal("macos-keychain-credential-store-provider", hostProfile);
        if (OperatingSystem.IsLinux()) Assert.Equal("linux-secret-service-credential-store-provider", hostProfile);

        Assert.Equal("macos-keychain-credential-store-provider",
            CredentialRealization.CreatePlatformRealization(platform: "macos").RealizationId);
        Assert.Equal("linux-secret-service-credential-store-provider",
            CredentialRealization.CreatePlatformRealization(platform: "linux").RealizationId);
        Assert.Equal("windows-credential-store-provider",
            CredentialRealization.CreatePlatformRealization(
                platform: "windows", realizationId: "windows-credential-store-provider").RealizationId);
        Assert.Equal(hostProfile, RuntimeConfiguration.ReadKernelBootConfiguration().CredentialVault.RealizationId);
    }

    [Fact]
    public void Boot_configuration_selects_the_realization_profile_as_data()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-boot-" + Guid.NewGuid());
        try
        {
            Directory.CreateDirectory(root);
            var config = Path.Combine(root, "kernel-host.json");
            File.WriteAllText(config, """
                {
                  "configurationType": "sfx-database-memory-runtime.v1",
                  "credentialStoreRealization": { "providerProfileId": "macos-keychain-credential-store-provider" }
                }
                """);
            var boot = RuntimeConfiguration.ReadRuntimeConfiguration(config);
            Assert.Equal("macos-keychain-credential-store-provider", boot.CredentialVault.RealizationId);
            Assert.Equal(CredentialRealization.DefaultVaultStoreLocator(), boot.CredentialVault.StoreLocator);
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }

    [Fact]
    public void Unavailable_realization_is_sealed_and_never_falls_back()
    {
        var root = Path.Combine(Path.GetTempPath(), "sda-vault-test-" + Guid.NewGuid());
        try
        {
            var locator = Path.Combine(root, "vault");
            var keys = Path.Combine(root, "keys");

            // A Linux realization whose Secret Service call fails stays sealed:
            // the declared profile is named, and a broken bus never falls back
            // to another body or to the process environment.
            var brokenLinux = new CredentialRealization.CredentialStoreRealization(
                CredentialRealization.LinuxCredentialStoreRealizationId, keys, null, null,
                (_, _) => throw new InvalidOperationException("SECRET_SERVICE_UNAVAILABLE"),
                (_, _) => throw new InvalidOperationException("SECRET_SERVICE_UNAVAILABLE"));
            Assert.Equal("linux-secret-service-credential-store-provider", brokenLinux.RealizationId);
            var sealedHandle = brokenLinux.ReleaseKeyHandle(locator);
            Assert.True(sealedHandle!["sealed"]!.GetValue<bool>());
            Assert.Equal("VAULT_SEALED", sealedHandle["rejectionCode"]!.GetValue<string>());

            // On a host without the Secret Service libraries the native Linux
            // dispatch is sealed at the P/Invoke boundary, never realized by
            // another body. (On Linux the live bus decides, so this host-only
            // assertion is guarded.)
            if (!OperatingSystem.IsLinux())
            {
                var linux = CredentialRealization.CreatePlatformRealization(platform: "linux", keyRoot: keys);
                Assert.Equal("linux-secret-service-credential-store-provider", linux.RealizationId);
                Assert.True(linux.ReleaseKeyHandle(locator)!["sealed"]!.GetValue<bool>());
            }

            // A declared foreign-platform profile is not realized by this host
            // and does not fall back to the host's keystore.
            var foreign = CredentialRealization.CreatePlatformRealization(
                platform: "windows", realizationId: "macos-keychain-credential-store-provider", keyRoot: keys);
            Assert.True(foreign.ReleaseKeyHandle(locator)!["sealed"]!.GetValue<bool>());

            // A macOS dispatch on a host without the Security framework is
            // sealed at the P/Invoke boundary, never realized by another body.
            if (!OperatingSystem.IsMacOS())
            {
                var mac = CredentialRealization.CreatePlatformRealization(platform: "macos", keyRoot: keys);
                Assert.Equal("macos-keychain-credential-store-provider", mac.RealizationId);
                Assert.True(mac.ReleaseKeyHandle(locator)!["sealed"]!.GetValue<bool>());
            }

            // The vault contract refuses through the host realization; a
            // process environment value under the same shape of reference is
            // never consulted.
            Environment.SetEnvironmentVariable("SDA_VAULT_SEALED_SENTINEL", "Server=environment-fallback");
            try
            {
                var payload = ApplyPayload();
                payload["credentialReference"] = "SDA_VAULT_SEALED_SENTINEL";
                var applied = CredentialStore.InvokeSecretVault(ApplyConfiguration(locator), payload, Context(brokenLinux));
                Assert.Equal("VAULT_SEALED", applied["disposition"]!.GetValue<string>());
            }
            finally
            {
                Environment.SetEnvironmentVariable("SDA_VAULT_SEALED_SENTINEL", null);
            }
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }
}
