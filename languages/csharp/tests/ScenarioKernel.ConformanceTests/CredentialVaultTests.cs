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
        }
        finally
        {
            if (Directory.Exists(root)) Directory.Delete(root, recursive: true);
        }
    }
}
