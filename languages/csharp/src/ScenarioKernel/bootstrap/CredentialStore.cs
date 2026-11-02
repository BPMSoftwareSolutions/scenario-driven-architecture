using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The declared credential vault's native C# realization. The vault file
/// format is <c>sda-secret-vault.v1</c>; entries are AES-256-GCM ciphertexts
/// under a per-vault master key wrapped by the host's OS keystore realization
/// (Windows DPAPI CurrentUser). The vault port applies or stores one credential
/// and returns declared evidence; it never reveals key material or plaintext
/// outside the effect context. A sealed or absent realization fails closed with
/// VAULT_SEALED / CREDENTIAL_NOT_AVAILABLE.
/// </summary>
public static class CredentialStore
{
    public const string VaultFormatVersion = "sda-secret-vault.v1";
    public const string VaultKeyRecordFormatVersion = "sda-credential-vault-key.v1";
    public const int MasterKeyBytes = 32;
    public const int NonceBytes = 12;
    public const int MasterKeyVersion = 1;
    public const int DefaultCredentialLifetimeMilliseconds = 120_000;

    private static readonly System.Text.RegularExpressions.Regex EnvironmentReference =
        new("%([A-Za-z_][A-Za-z0-9_]*)%", System.Text.RegularExpressions.RegexOptions.Compiled);

    private static readonly System.Text.RegularExpressions.Regex UnresolvedReference =
        new(@"(?:%[A-Za-z_][A-Za-z0-9_]*%|\$\{[^}]+\})",
            System.Text.RegularExpressions.RegexOptions.Compiled);

    public static string ExpandEnvironmentReferences(string value)
    {
        var expanded = EnvironmentReference.Replace(value, match =>
        {
            var resolved = Environment.GetEnvironmentVariable(match.Groups[1].Value);
            return string.IsNullOrEmpty(resolved) ? match.Value : resolved;
        });
        expanded = System.Text.RegularExpressions.Regex.Replace(expanded,
            @"\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}", match =>
            Environment.GetEnvironmentVariable(match.Groups[1].Value) is { Length: > 0 } root
                ? root : match.Groups[2].Success ? match.Groups[2].Value : match.Value);
        // The vault contract's macOS locator is declared relative to the user
        // profile (`~/Library/Application Support/sfx/vault`). Home expansion is
        // host reference resolution, not an environment fallback.
        if (expanded == "~") return Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
        if (expanded.StartsWith("~/", StringComparison.Ordinal) || expanded.StartsWith("~\\", StringComparison.Ordinal))
            return Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), expanded[2..]);
        return expanded;
    }

    public static string VaultFilePath(string? locator)
    {
        if (string.IsNullOrEmpty(locator)) throw new InvalidOperationException("CREDENTIAL_VAULT_LOCATOR_REQUIRED");
        var resolved = ExpandEnvironmentReferences(locator);
        if (UnresolvedReference.IsMatch(resolved))
            throw new InvalidOperationException("CREDENTIAL_VAULT_LOCATOR_UNRESOLVED");
        return resolved.EndsWith(".json", StringComparison.OrdinalIgnoreCase)
            ? Path.GetFullPath(resolved)
            : Path.GetFullPath(Path.Combine(resolved, "vault.json"));
    }

    public static string? VaultStoreLocator(JsonObject? configuration)
    {
        var locator = configuration?["storeLocator"]?.GetValue<string>();
        return string.IsNullOrEmpty(locator) ? configuration?["vaultLocator"]?.GetValue<string>() : locator;
    }

    /// <summary>
    /// Resolve the declared vault locator through the host mapping before any
    /// key release or file access. A declared locator that still contains an
    /// unresolved environment reference is invalid; it is not a new directory.
    /// </summary>
    public static string? ResolveVaultStoreLocator(JsonObject? configuration, GovernedEffectContext? effectContext)
    {
        var declared = VaultStoreLocator(configuration);
        if (string.IsNullOrEmpty(declared)) return null;
        var bindings = effectContext?.VaultLocatorBindings;
        var mapped = bindings is not null && bindings.TryGetValue(declared, out var host) && !string.IsNullOrEmpty(host)
            ? host : declared;
        var resolved = ExpandEnvironmentReferences(mapped);
        return UnresolvedReference.IsMatch(resolved) ? null : resolved;
    }

    public static JsonObject? ReadVault(string filePath)
    {
        if (!File.Exists(filePath)) return null;
        JsonNode? parsed;
        try { parsed = JsonNode.Parse(File.ReadAllText(filePath)); }
        catch (Exception error) when (error is IOException or JsonException)
        {
            throw new InvalidOperationException("CREDENTIAL_VAULT_FILE_INVALID", error);
        }
        if (parsed is not JsonObject vault
            || vault["vaultId"]?.GetValue<string>() is not { Length: > 0 }
            || vault["entries"] is not JsonObject)
            throw new InvalidOperationException("CREDENTIAL_VAULT_FILE_INVALID");
        return vault;
    }

    public static void WriteVault(string filePath, JsonObject vault)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(filePath)!);
        var temporary = $"{filePath}.{Guid.NewGuid()}.tmp";
        File.WriteAllText(temporary, vault.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
        File.Move(temporary, filePath, overwrite: true);
    }

    public sealed record ReleasedKey(byte[] KeyBytes, string VaultId, int KeyVersion);

    public static ReleasedKey? NormalizeKeyHandle(JsonObject? handle)
    {
        if (handle is null || handle["sealed"]?.GetValue<bool>() == true) return null;
        var encoded = handle["keyBytes"]?.GetValue<string>();
        if (encoded is null) return null;
        byte[] keyBytes;
        try { keyBytes = Convert.FromBase64String(encoded); } catch (FormatException) { return null; }
        if (keyBytes.Length != MasterKeyBytes) return null;
        var vaultId = handle["vaultId"]?.GetValue<string>();
        if (string.IsNullOrEmpty(vaultId)) return null;
        var keyVersion = handle["keyVersion"]?.GetValue<int>() ?? 0;
        return new ReleasedKey(keyBytes, vaultId, keyVersion > 0 ? keyVersion : 1);
    }

    public static (ReleasedKey? Handle, string Realization) ReleaseVaultKey(GovernedEffectContext effectContext, string? storeLocator)
    {
        if (effectContext.CredentialStoreRealization is { } realization)
        {
            var realizationId = realization.RealizationId;
            try
            {
                var released = realization.ReleaseKeyHandle(storeLocator);
                if (released is null || released["sealed"]?.GetValue<bool>() == true)
                    return (null, realizationId);
                return (NormalizeKeyHandle(released), realizationId);
            }
            catch
            {
                return (null, realizationId);
            }
        }
        var injected = effectContext.SecretVaultKeyHandle;
        var injectedRealization = injected?["realization"]?.GetValue<string>();
        return (NormalizeKeyHandle(injected), string.IsNullOrEmpty(injectedRealization) ? "injected-key-handle" : injectedRealization);
    }

    private static byte[] EntryAdditionalData(string referenceName, int keyVersion, string vaultId) =>
        Encoding.UTF8.GetBytes(JsonSerializer.Serialize(new Dictionary<string, object>
        {
            ["keyVersion"] = keyVersion,
            ["referenceName"] = referenceName,
            ["vaultId"] = vaultId
        }, new JsonSerializerOptions { WriteIndented = false }));

    public static JsonObject UnwrapVaultPayload(JsonNode? input)
    {
        if (input is not JsonObject request) throw new InvalidOperationException("CREDENTIAL_VAULT_REQUEST_REQUIRED");
        if (request["contractId"] is not null && request["payload"] is JsonObject payload) return payload;
        return request;
    }

    public static string EntryIdFor(string referenceName) => "vault-entry:" + referenceName;

    public static JsonObject StoreSecret(JsonObject? configuration, JsonNode? input, GovernedEffectContext effectContext)
    {
        var payload = UnwrapVaultPayload(input);
        var referenceName = payload["referenceName"]?.GetValue<string>() ?? "unavailable";

        JsonObject Receipt(string disposition, string? entryId = null, string? storedAt = null) => new()
        {
            ["disposition"] = disposition,
            ["referenceName"] = referenceName,
            ["entryId"] = entryId ?? "none",
            ["storedAt"] = storedAt,
            ["formatVersion"] = VaultFormatVersion,
            ["nonDisclosureVerified"] = true
        };

        var storeLocator = ResolveVaultStoreLocator(configuration, effectContext);
        if (storeLocator is null) return Receipt("CREDENTIAL_STORE_REJECTED");
        var (handle, _) = ReleaseVaultKey(effectContext, storeLocator);
        if (handle is null) return Receipt("VAULT_SEALED");
        var secret = payload["secret"]?.GetValue<string>();
        var allowed = configuration?["allowedReferenceNames"] as JsonArray;
        var maximum = configuration?["maximumSecretBytes"]?.GetValue<int>() ?? 0;
        if (string.IsNullOrEmpty(referenceName) || referenceName == "unavailable" || string.IsNullOrEmpty(secret))
            return Receipt("CREDENTIAL_STORE_REJECTED");
        if (allowed is null || !allowed.Any(item => item?.GetValue<string>() == referenceName))
            return Receipt("CREDENTIAL_STORE_REJECTED");
        var secretBytes = Encoding.UTF8.GetBytes(secret);
        if (maximum < 1 || secretBytes.Length > maximum) return Receipt("CREDENTIAL_STORE_REJECTED");
        var filePath = VaultFilePath(storeLocator);
        JsonObject? vault;
        try { vault = ReadVault(filePath); }
        catch (InvalidOperationException) { return Receipt("CREDENTIAL_STORE_REJECTED"); }
        if (vault is not null && vault["vaultId"]?.GetValue<string>() != handle.VaultId) return Receipt("VAULT_SEALED");
        if (vault?["formatVersion"]?.GetValue<string>() is { } format && format != VaultFormatVersion)
            return Receipt("CREDENTIAL_STORE_REJECTED");
        var vaultId = vault?["vaultId"]?.GetValue<string>() ?? handle.VaultId;
        var nonce = RandomNumberGenerator.GetBytes(NonceBytes);
        var plaintext = secretBytes;
        var ciphertext = new byte[plaintext.Length];
        var tag = new byte[16];
        using (var aes = new AesGcm(handle.KeyBytes, 16))
            aes.Encrypt(nonce, plaintext, ciphertext, tag, EntryAdditionalData(referenceName, handle.KeyVersion, vaultId));
        var storedAt = effectContext.Now().ToUniversalTime().ToString("o");
        // A read vault's entries node is parented to the vault; a fresh clone
        // keeps the write object independent (Node/Python re-map the entries).
        var entries = vault?["entries"] is JsonObject existingEntries
            ? (JsonObject)existingEntries.DeepClone()
            : new JsonObject();
        entries[referenceName] = new JsonObject
        {
            ["name"] = referenceName,
            ["keyVersion"] = handle.KeyVersion,
            ["nonce"] = Convert.ToBase64String(nonce),
            ["ciphertext"] = Convert.ToBase64String(ciphertext),
            ["tag"] = Convert.ToBase64String(tag),
            ["createdAt"] = storedAt
        };
        try
        {
            WriteVault(filePath, new JsonObject
            {
                ["formatVersion"] = VaultFormatVersion,
                ["vaultId"] = vaultId,
                ["entries"] = entries
            });
        }
        catch (IOException) { return Receipt("CREDENTIAL_STORE_REJECTED"); }
        return Receipt("CREDENTIAL_STORED", EntryIdFor(referenceName), storedAt);
    }

    public static JsonObject ApplyCredential(JsonObject? configuration, JsonNode? input, GovernedEffectContext effectContext)
    {
        var payload = UnwrapVaultPayload(input);
        var storeLocator = ResolveVaultStoreLocator(configuration, effectContext);
        ReleasedKey? handle = null;
        var realization = "unavailable";
        if (storeLocator is not null) (handle, realization) = ReleaseVaultKey(effectContext, storeLocator);

        JsonObject Evidence(string disposition, string? opaqueBindingId = null, string? expiresAt = null) => new()
        {
            ["disposition"] = disposition,
            ["opaqueBindingId"] = opaqueBindingId ?? "none",
            ["referenceName"] = payload["credentialReference"]?.GetValue<string>() ?? "unavailable",
            ["effectScope"] = payload["effectScope"]?.GetValue<string>() ?? "unavailable",
            ["expiresAt"] = expiresAt,
            ["nonDisclosureVerified"] = true,
            ["realization"] = realization
        };

        if (storeLocator is null) return Evidence("CREDENTIAL_NOT_AVAILABLE");
        if (handle is null) return Evidence("VAULT_SEALED");
        var required = new[] { "credentialReference", "invocationIdentity", "requestingCapabilityId", "endpointAuthorityDigest", "effectScope" };
        if (required.Any(field => string.IsNullOrEmpty(payload[field]?.GetValue<string>()))) return Evidence("CREDENTIAL_NOT_AVAILABLE");
        var reference = payload["credentialReference"]!.GetValue<string>();
        var authority = (configuration?["referencePolicy"] as JsonArray)?
            .OfType<JsonObject>()
            .FirstOrDefault(entry => entry["referenceName"]?.GetValue<string>() == reference);
        var allowed = configuration?["allowedReferenceNames"] as JsonArray;
        if (authority is null || allowed is null || !allowed.Any(item => item?.GetValue<string>() == reference))
            return Evidence("UNAUTHORIZED_REFERENCE");
        var injectionRule = authority["injectionRule"] as JsonObject;
        if (injectionRule?["id"]?.GetValue<string>() is not { Length: > 0 }
            || injectionRule["headerName"]?.GetValue<string>() is not { Length: > 0 })
            return Evidence("UNAUTHORIZED_REFERENCE");
        if (!StringArray(authority["requestingCapabilityIds"]).Contains(payload["requestingCapabilityId"]!.GetValue<string>(), StringComparer.Ordinal)
            || !StringArray(authority["endpointAuthorityDigests"]).Contains(payload["endpointAuthorityDigest"]!.GetValue<string>(), StringComparer.Ordinal)
            || !StringArray(authority["effectScopes"]).Contains(payload["effectScope"]!.GetValue<string>(), StringComparer.Ordinal))
            return Evidence("IDENTITY_MISMATCH");
        JsonObject? vault;
        try { vault = ReadVault(VaultFilePath(storeLocator)); }
        catch (InvalidOperationException) { return Evidence("CREDENTIAL_NOT_AVAILABLE"); }
        if (vault is null) return Evidence("CREDENTIAL_NOT_AVAILABLE");
        if (vault["vaultId"]?.GetValue<string>() != handle.VaultId) return Evidence("VAULT_SEALED");
        var entry = vault["entries"]?[reference] as JsonObject;
        if (entry is null || entry["keyVersion"]?.GetValue<int>() != handle.KeyVersion) return Evidence("CREDENTIAL_NOT_AVAILABLE");
        string credential;
        try
        {
            var nonce = Convert.FromBase64String(entry["nonce"]!.GetValue<string>());
            if (nonce.Length != NonceBytes) return Evidence("CREDENTIAL_NOT_AVAILABLE");
            var ciphertext = Convert.FromBase64String(entry["ciphertext"]!.GetValue<string>());
            var tag = Convert.FromBase64String(entry["tag"]!.GetValue<string>());
            var plaintext = new byte[ciphertext.Length];
            using (var aes = new AesGcm(handle.KeyBytes, 16))
                aes.Decrypt(nonce, ciphertext, tag, plaintext,
                    EntryAdditionalData(reference, entry["keyVersion"]!.GetValue<int>(), vault["vaultId"]!.GetValue<string>()));
            credential = Encoding.UTF8.GetString(plaintext);
        }
        catch (Exception error) when (error is FormatException or CryptographicException or ArgumentException)
        {
            return Evidence("CREDENTIAL_NOT_AVAILABLE");
        }
        if (credential.Length == 0) return Evidence("CREDENTIAL_NOT_AVAILABLE");
        // A credential the kernel's own boundary releases is never observed (C1).
        ReleasedCredentials.Process.Register(credential);
        var opaqueBindingId = "opaque-credential-binding:" + effectContext.RandomId();
        var lifetime = authority["lifetimeMilliseconds"]?.GetValue<int>() ?? 0;
        var lifetimeMilliseconds = lifetime > 0 ? lifetime : DefaultCredentialLifetimeMilliseconds;
        var expiresAt = effectContext.Now().ToUnixTimeMilliseconds() + lifetimeMilliseconds;
        effectContext.CredentialBindings[opaqueBindingId] = new CredentialBinding(
            credential,
            payload["invocationIdentity"]!.GetValue<string>(),
            payload["requestingCapabilityId"]!.GetValue<string>(),
            payload["endpointAuthorityDigest"]!.GetValue<string>(),
            payload["effectScope"]!.GetValue<string>(),
            injectionRule["id"]!.GetValue<string>(),
            injectionRule["headerName"]!.GetValue<string>().ToLowerInvariant(),
            expiresAt);
        return Evidence("CREDENTIAL_BOUND", opaqueBindingId,
            DateTimeOffset.FromUnixTimeMilliseconds(expiresAt).UtcDateTime.ToString("o"));
    }

    public static JsonObject InvokeSecretVault(JsonObject? configuration, JsonNode? input, GovernedEffectContext effectContext)
    {
        var operation = configuration?["operation"]?.GetValue<string>();
        return operation switch
        {
            "store" => StoreSecret(configuration, input, effectContext),
            "apply" => ApplyCredential(configuration, input, effectContext),
            _ => throw new InvalidOperationException($"CREDENTIAL_VAULT_OPERATION_UNSUPPORTED: '{operation ?? "unavailable"}'")
        };
    }

    private static string[] StringArray(JsonNode? node) => node is JsonArray array
        ? array.Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToArray()
        : Array.Empty<string>();
}
