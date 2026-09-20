using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;
using ScenarioKernel.Bootstrap;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.Install;

/// <summary>
/// The ground-credential bootstrap (resolver 0). One credential reference is
/// stored directly in the declared vault through the host's credential-store
/// realization; the value is supplied on stdin, never through the process
/// environment. An existing entry is refused unless <c>--replace</c> is
/// explicit, and a host with no usable realization fails closed with
/// <c>VAULT_SEALED</c>. Downstream provider credentials still travel through the
/// declared <c>store-credential</c> capability; this path exists only because
/// the database connection string cannot be provisioned through a capability
/// that itself needs the database connection.
/// </summary>
public static class KernelProvision
{
    public const int DefaultMaximumSecretBytes = 8192;

    public static string ReadSecretFromStandardInput(TextReader stdin)
    {
        var value = stdin.ReadToEnd().TrimStart('\uFEFF');
        if (value.EndsWith("\r\n", StringComparison.Ordinal)) value = value[..^2];
        else if (value.EndsWith('\n')) value = value[..^1];
        if (value.Length == 0)
            throw new KernelInstallException("CREDENTIAL_SECRET_REQUIRED", "provision received an empty secret on stdin.", 2);
        if (value.Contains('\0'))
            throw new KernelInstallException("CREDENTIAL_SECRET_REJECTED", "The provision secret contains a NUL.", 2);
        return value;
    }

    public static JsonObject Provision(JsonObject options, string secret,
        CredentialRealization.CredentialStoreRealization? realizationOverride = null)
    {
        if (string.IsNullOrEmpty(secret))
            throw new KernelInstallException("CREDENTIAL_SECRET_REQUIRED", "provision needs a non-empty secret.", 2);
        var referenceName = OptionalText(options, "referenceName");
        if (referenceName is not null && referenceName.Length == 0)
            throw new KernelInstallException("USAGE_ERROR", "--reference-name needs a non-empty value.", 2);
        var maximumSecretBytes = options["maximumSecretBytes"]?.GetValue<int>() ?? DefaultMaximumSecretBytes;
        if (maximumSecretBytes < 1)
            throw new KernelInstallException("USAGE_ERROR", "--maximum-secret-bytes needs a positive integer.", 2);

        // Provisioning realizes the host's own keystore; a target install for
        // another OS cannot be provisioned from this host and fails closed.
        var hostOs = HostOs();
        string? manifestLocator = null;
        string? manifestBootReference = null;
        if (OptionalText(options, "installRoot") is { } installRoot)
        {
            var verified = KernelInstaller.Verify(installRoot, OptionalText(options, "manifest"));
            var targetHostOs = verified.Manifest["hostOs"]?.GetValue<string>() ?? hostOs;
            if (targetHostOs != hostOs)
                throw new KernelInstallException("VAULT_SEALED",
                    $"The install targets {targetHostOs}; this host realizes {hostOs}.", 4,
                    new JsonObject { ["targetHostOs"] = targetHostOs, ["hostOs"] = hostOs });
            manifestLocator = verified.Manifest["vaultRealization"]?["storeLocator"]?.GetValue<string>();
            manifestBootReference = verified.Manifest["vaultRealization"]?["bootCredentialReference"]?.GetValue<string>();
        }
        else if (OptionalText(options, "rid") is { } rid)
        {
            if (!KernelInstaller.Rids.TryGetValue(rid, out var target))
                throw new KernelInstallException("KERNEL_RID_UNSUPPORTED", $"Unsupported rid {rid}.", 2);
            if (target.HostOs != hostOs)
                throw new KernelInstallException("VAULT_SEALED",
                    $"The {rid} target cannot be realized on {hostOs}.", 4,
                    new JsonObject { ["targetRid"] = rid, ["hostOs"] = hostOs });
        }
        if (referenceName is null)
        {
            var declaredReference = manifestBootReference;
            if (string.IsNullOrEmpty(declaredReference) && OptionalText(options, "estate") is { } estate)
                declaredReference = KernelInstaller.ReadDeclaredVaultReferences(estate).BootCredentialReference;
            referenceName = declaredReference;
        }
        if (string.IsNullOrEmpty(referenceName))
            throw new KernelInstallException("CREDENTIAL_REFERENCE_NOT_DECLARED",
                "provision needs --reference-name, --estate, or an admitted install whose manifest declares bootCredentialReference.", 4);
        if (!KernelInstaller.VaultRealizations.TryGetValue(hostOs, out var hostRealization))
            throw new KernelInstallException("CREDENTIAL_VAULT_LOCATOR_REQUIRED", $"No declared vault realization for {hostOs}.", 4);
        var storeLocator = OptionalText(options, "storeLocator") ?? manifestLocator
            ?? hostRealization["storeLocator"]?.GetValue<string>();
        if (string.IsNullOrEmpty(storeLocator))
            throw new KernelInstallException("CREDENTIAL_VAULT_LOCATOR_REQUIRED", "No declared vault locator for this host.", 4);

        var filePath = CredentialStore.VaultFilePath(storeLocator);
        JsonObject? vault;
        try
        {
            vault = CredentialStore.ReadVault(filePath);
        }
        catch (InvalidOperationException error)
        {
            throw new KernelInstallException("CREDENTIAL_VAULT_FILE_INVALID", $"No usable {filePath}.", 4,
                new JsonObject { ["cause"] = error.Message });
        }
        if (vault?["entries"]?[referenceName] is not null && options["replace"]?.GetValue<bool>() != true)
            throw new KernelInstallException("CREDENTIAL_ALREADY_PROVISIONED",
                $"{referenceName} already exists at {filePath}; pass --replace to overwrite it.", 4);

        var realization = realizationOverride ?? CredentialRealization.CreatePlatformRealization(
            realizationId: hostRealization["providerProfileId"]?.GetValue<string>());
        var effectContext = new GovernedEffectContext
        {
            CredentialStoreRealization = new KernelCredentialStoreRealization
            {
                RealizationId = realization.RealizationId,
                ReleaseKeyHandle = realization.ReleaseKeyHandle
            }
        };
        var receipt = CredentialStore.StoreSecret(new JsonObject
        {
            ["operation"] = "store",
            ["storeLocator"] = storeLocator,
            ["allowedReferenceNames"] = new JsonArray(referenceName),
            ["maximumSecretBytes"] = maximumSecretBytes
        }, new JsonObject
        {
            ["referenceName"] = referenceName,
            ["secret"] = secret
        }, effectContext);
        var disposition = receipt["disposition"]?.GetValue<string>();
        if (disposition == "VAULT_SEALED")
            throw new KernelInstallException("VAULT_SEALED", "The host credential-store realization is unavailable.", 4,
                new JsonObject { ["realization"] = realization.RealizationId });
        if (disposition != "CREDENTIAL_STORED")
            throw new KernelInstallException("CREDENTIAL_STORE_REJECTED",
                $"The vault refused the {referenceName} store: {disposition ?? "unavailable"}.", 4,
                new JsonObject { ["disposition"] = disposition });
        return new JsonObject
        {
            ["status"] = "PROVISIONED",
            ["referenceName"] = referenceName,
            ["entryId"] = receipt["entryId"]?.DeepClone() ?? "none",
            ["storedAt"] = receipt["storedAt"]?.DeepClone(),
            ["realization"] = realization.RealizationId,
            ["vaultLocator"] = storeLocator,
            ["replacement"] = options["replace"]?.GetValue<bool>() == true
        };
    }

    private static string HostOs() => KernelInstaller.Rids[KernelInstaller.HostRid()].HostOs;
}
