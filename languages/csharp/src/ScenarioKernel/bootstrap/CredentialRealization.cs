using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The host's credential-store realization for C#. The OS-neutral binding
/// point: the vault port reads only the realization the host selected. Windows
/// uses DPAPI CurrentUser through crypt32; a host that offers no keystore
/// yields a sealed realization and the vault refuses with VAULT_SEALED. The
/// wrapped key record lives under the OS profile location, never the process
/// environment.
/// </summary>
public static class CredentialRealization
{
    public const string CredentialStoreRealizationMechanicId = "sda-credential-store-realization.v1";
    public const string WindowsCredentialStoreRealizationId = "dpapi-credential-store-provider";

    public static string DefaultKeyRoot()
    {
        var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        return Path.Combine(localAppData, "sfx", "credential-vault-keys");
    }

    public static string KeyRecordPath(string? storeLocator, string keyRoot)
    {
        if (string.IsNullOrEmpty(storeLocator)) throw new InvalidOperationException("CREDENTIAL_VAULT_LOCATOR_REQUIRED");
        var normalized = Path.GetFullPath(CredentialStore.ExpandEnvironmentReferences(storeLocator)).ToLowerInvariant();
        var keyId = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalized))).ToLowerInvariant()[..32];
        return Path.Combine(Path.GetFullPath(keyRoot), keyId + ".json");
    }

    public sealed record WindowsKeystore(string KeystoreId)
    {
        public byte[] Wrap(byte[] keyBytes) => Dpapi.Protect(keyBytes);

        public byte[] Unwrap(byte[] wrappedBytes) => Dpapi.Unprotect(wrappedBytes);
    }

    public sealed class CredentialStoreRealization
    {
        private readonly Func<byte[], byte[]>? wrap;
        private readonly Func<byte[], byte[]>? unwrap;
        private readonly string keyRoot;

        public CredentialStoreRealization(string realizationId, string keyRoot, Func<byte[], byte[]>? wrap, Func<byte[], byte[]>? unwrap)
        {
            RealizationId = realizationId;
            this.keyRoot = keyRoot;
            this.wrap = wrap;
            this.unwrap = unwrap;
        }

        public string RealizationId { get; }

        public JsonObject? ReleaseKeyHandle(string? storeLocator)
        {
            if (wrap is null || unwrap is null) return new JsonObject { ["sealed"] = true, ["rejectionCode"] = "VAULT_SEALED" };
            try
            {
                var recordPath = KeyRecordPath(storeLocator, keyRoot);
                if (File.Exists(recordPath))
                {
                    var record = JsonNode.Parse(File.ReadAllText(recordPath)) as JsonObject;
                    if (record is null
                        || record["formatVersion"]?.GetValue<string>() != CredentialStore.VaultKeyRecordFormatVersion
                        || record["vaultId"]?.GetValue<string>() is not { Length: > 0 }
                        || record["keyVersion"]?.GetValue<int>() is not > 0
                        || record["wrappedKey"]?.GetValue<string>() is not { Length: > 0 })
                        return new JsonObject { ["sealed"] = true, ["rejectionCode"] = "VAULT_SEALED" };
                    var keyBytes = unwrap(Convert.FromBase64String(record["wrappedKey"]!.GetValue<string>()));
                    if (keyBytes.Length != CredentialStore.MasterKeyBytes)
                        return new JsonObject { ["sealed"] = true, ["rejectionCode"] = "VAULT_SEALED" };
                    return new JsonObject
                    {
                        ["vaultId"] = record["vaultId"]!.GetValue<string>(),
                        ["keyVersion"] = record["keyVersion"]!.GetValue<int>(),
                        ["keyBytes"] = Convert.ToBase64String(keyBytes)
                    };
                }
                var created = RandomNumberGenerator.GetBytes(CredentialStore.MasterKeyBytes);
                var wrapped = wrap(created);
                if (wrapped.Length == 0) return new JsonObject { ["sealed"] = true, ["rejectionCode"] = "VAULT_SEALED" };
                var vaultId = "vault-" + Guid.NewGuid();
                var createdRecord = new JsonObject
                {
                    ["formatVersion"] = CredentialStore.VaultKeyRecordFormatVersion,
                    ["vaultId"] = vaultId,
                    ["keyVersion"] = CredentialStore.MasterKeyVersion,
                    ["wrappedKey"] = Convert.ToBase64String(wrapped),
                    ["createdAt"] = DateTimeOffset.UtcNow.ToString("o")
                };
                Directory.CreateDirectory(Path.GetDirectoryName(recordPath)!);
                var temporary = $"{recordPath}.{Guid.NewGuid()}.tmp";
                File.WriteAllText(temporary, createdRecord.ToJsonString(new JsonSerializerOptions { WriteIndented = true }) + "\n");
                File.Move(temporary, recordPath, overwrite: true);
                return new JsonObject
                {
                    ["vaultId"] = vaultId,
                    ["keyVersion"] = CredentialStore.MasterKeyVersion,
                    ["keyBytes"] = Convert.ToBase64String(created)
                };
            }
            catch
            {
                // A broken keystore is sealed, never a fallback.
                return new JsonObject { ["sealed"] = true, ["rejectionCode"] = "VAULT_SEALED" };
            }
        }
    }

    public static CredentialStoreRealization CreatePlatformRealization(
        Func<byte[], byte[]>? wrap = null,
        Func<byte[], byte[]>? unwrap = null,
        string? keyRoot = null,
        string? platform = null)
    {
        var resolvedWrap = wrap;
        var resolvedUnwrap = unwrap;
        if (resolvedWrap is null && resolvedUnwrap is null
            && (platform ?? Environment.OSVersion.Platform.ToString()).Contains("Win", StringComparison.OrdinalIgnoreCase))
        {
            resolvedWrap = Dpapi.Protect;
            resolvedUnwrap = Dpapi.Unprotect;
        }
        return new CredentialStoreRealization(
            WindowsCredentialStoreRealizationId,
            keyRoot ?? DefaultKeyRoot(),
            resolvedWrap,
            resolvedUnwrap);
    }

    private static class Dpapi
    {
        [StructLayout(LayoutKind.Sequential)]
        private struct DataBlob
        {
            public int CbData;
            public IntPtr PbData;
        }

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CryptProtectData(ref DataBlob dataIn, string? description, IntPtr optionalEntropy,
            IntPtr reserved, IntPtr promptStruct, int flags, out DataBlob dataOut);

        [DllImport("crypt32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
        [return: MarshalAs(UnmanagedType.Bool)]
        private static extern bool CryptUnprotectData(ref DataBlob dataIn, IntPtr description, IntPtr optionalEntropy,
            IntPtr reserved, IntPtr promptStruct, int flags, out DataBlob dataOut);

        [DllImport("kernel32.dll")]
        private static extern IntPtr LocalFree(IntPtr memory);

        public static byte[] Protect(byte[] value) => Transform(value, protect: true);

        public static byte[] Unprotect(byte[] value) => Transform(value, protect: false);

        private static byte[] Transform(byte[] value, bool protect)
        {
            var input = new DataBlob { CbData = value.Length, PbData = Marshal.AllocHGlobal(value.Length) };
            try
            {
                Marshal.Copy(value, 0, input.PbData, value.Length);
                var success = protect
                    ? CryptProtectData(ref input, null, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 0, out var output)
                    : CryptUnprotectData(ref input, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, 0, out output);
                if (!success) throw new CryptographicException($"DPAPI_{(!protect ? "UNPROTECT" : "PROTECT")}_FAILED");
                try
                {
                    var result = new byte[output.CbData];
                    Marshal.Copy(output.PbData, result, 0, output.CbData);
                    return result;
                }
                finally { LocalFree(output.PbData); }
            }
            finally { Marshal.FreeHGlobal(input.PbData); }
        }
    }
}
