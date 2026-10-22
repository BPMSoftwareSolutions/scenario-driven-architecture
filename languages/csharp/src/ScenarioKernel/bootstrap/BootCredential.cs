using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel boot's own credential ground. The boot's database connection
/// string resolves from the declared credential vault through the host
/// realization -- the same provider body and the same key custody the declared
/// vault Port uses. This is resolver (0) boot code: the reference name, the
/// store locator and the realization profile are non-secret boot configuration,
/// and the OS keystore releases the key into the process for the lifetime of
/// the connect boundary only. A sealed or absent entry fails closed with the
/// declared refusal (VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE); there is no
/// environment fallback.
/// </summary>
public static class BootCredential
{
    public const string CapabilityId = "sda-kernel-boot";
    public const string EndpointDigest = "sda-kernel-boot-database-ground";
    public const string EffectScope = "kernel-boot-database-connection";
    public const string InjectionRuleId = "sda-kernel-boot-credential-reference.v1";

    public static JsonObject VaultConfiguration(string referenceName, CredentialVaultConfiguration vault) => new()
    {
        ["operation"] = "apply",
        ["storeLocator"] = vault.StoreLocator,
        ["maximumSecretBytes"] = vault.MaximumSecretBytes,
        ["allowedReferenceNames"] = new JsonArray(referenceName),
        ["referencePolicy"] = new JsonArray(new JsonObject
        {
            ["referenceName"] = referenceName,
            ["requestingCapabilityIds"] = new JsonArray(CapabilityId),
            ["endpointAuthorityDigests"] = new JsonArray(EndpointDigest),
            ["effectScopes"] = new JsonArray(EffectScope),
            ["lifetimeMilliseconds"] = 600_000,
            ["injectionRule"] = new JsonObject
            {
                ["id"] = InjectionRuleId,
                ["headerName"] = "x-sda-kernel-boot-credential"
            }
        })
    };

    public static string Release(string referenceName, CredentialVaultConfiguration vault)
    {
        if (string.IsNullOrEmpty(referenceName)) throw new InvalidOperationException("BOOT_CREDENTIAL_REFERENCE_REQUIRED");
        var realization = CredentialRealization.CreatePlatformRealization(realizationId: vault.RealizationId);
        var effectContext = new GovernedEffectContext
        {
            VaultLocatorBindings = vault.LocatorBindings,
            CredentialStoreRealization = new KernelCredentialStoreRealization
            {
                RealizationId = realization.RealizationId,
                ReleaseKeyHandle = realization.ReleaseKeyHandle
            }
        };
        var evidence = CredentialStore.InvokeSecretVault(
            VaultConfiguration(referenceName, vault),
            new JsonObject
            {
                ["credentialReference"] = referenceName,
                ["invocationIdentity"] = CapabilityId,
                ["requestingCapabilityId"] = CapabilityId,
                ["endpointAuthorityDigest"] = EndpointDigest,
                ["effectScope"] = EffectScope
            },
            effectContext);
        var disposition = evidence["disposition"]?.GetValue<string>();
        if (disposition != "CREDENTIAL_BOUND")
            throw new InvalidOperationException(disposition == "VAULT_SEALED" ? "VAULT_SEALED" : "CREDENTIAL_NOT_AVAILABLE");
        var bindingId = evidence["opaqueBindingId"]?.GetValue<string>();
        if (bindingId is null || !effectContext.CredentialBindings.TryGetValue(bindingId, out var binding)
            || string.IsNullOrEmpty(binding.Credential))
            throw new InvalidOperationException("CREDENTIAL_NOT_AVAILABLE");
        return binding.Credential;
    }
}
