using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The host's credential-store realization for C#. The OS-neutral binding
/// point: the vault port reads only the realization the host selected. The
/// realization profile is boot configuration data, not capability meaning: the
/// profile names the keystore family and the platform dispatch inside this
/// module binds it to the host's keystore. Windows releases the vault key from
/// DPAPI CurrentUser through crypt32; macOS releases it from the Keychain
/// through the Security framework (SecItemAdd / SecItemCopyMatching /
/// SecItemUpdate / SecItemDelete, kSecClassGenericPassword, service
/// <c>sfx-credential-vault</c>); Linux releases it from the Secret Service
/// through libsecret (a default-collection item labelled
/// <see cref="SecretServiceItemLabel"/> with the shared
/// <see cref="SecretServiceServiceAttribute"/>/<see cref="SecretServiceKeyAttribute"/>
/// attribute pair). A host that offers no keystore, or a declared profile this
/// host cannot realize, yields a sealed realization and the vault refuses with
/// VAULT_SEALED. The key record lives in OS keystore custody, never the process
/// environment.
/// </summary>
public static class CredentialRealization
{
    public const string CredentialStoreRealizationMechanicId = "sda-credential-store-realization.v1";

    /// <summary>
    /// The C# kernel's Windows profile. The recorded C# evidence names this id,
    /// so it stays the host default; <see cref="WindowsVaultContractProfileId"/>
    /// is the same realization under the vault contract's id.
    /// </summary>
    public const string WindowsCredentialStoreRealizationId = "dpapi-credential-store-provider";

    /// <summary>The vault contract's declared Windows profile (DPAPI/CNG).</summary>
    public const string WindowsVaultContractProfileId = "windows-credential-store-provider";

    /// <summary>The vault contract's declared macOS profile (Keychain).</summary>
    public const string MacOsCredentialStoreRealizationId = "macos-keychain-credential-store-provider";

    /// <summary>The vault contract's declared Linux profile (Secret Service/TPM).</summary>
    public const string LinuxCredentialStoreRealizationId = "linux-secret-service-credential-store-provider";

    /// <summary>
    /// The stable Keychain service the macOS realization writes under. It is
    /// the service the per-language macOS realizations share, so one Mac vault
    /// key has one Keychain item no matter which kernel realized it.
    /// </summary>
    public const string KeychainService = "sfx-credential-vault";

    /// <summary>
    /// The stable Secret Service scope the Linux realization writes under: the
    /// default collection, one item label and the service/key attribute pair.
    /// The per-language Linux realizations share them, so one Linux vault key
    /// is one Secret Service item no matter which kernel realized it.
    /// </summary>
    public const string SecretServiceCollection = "default";

    public const string SecretServiceItemLabel = "sfx-credential-vault";
    public const string SecretServiceServiceAttribute = "service";
    public const string SecretServiceKeyAttribute = "key";

    /// <summary>The host OS as the platform vocabulary the realization profiles use.</summary>
    public static string HostPlatform() =>
        OperatingSystem.IsWindows() ? "windows"
        : OperatingSystem.IsMacOS() ? "macos"
        : OperatingSystem.IsLinux() ? "linux"
        : "unknown";

    /// <summary>
    /// The platform a realization is being created for. An explicit value wins
    /// (conformance passes one); an absent value is the host.
    /// </summary>
    public static string NormalizePlatform(string? platform)
    {
        var value = platform ?? HostPlatform();
        if (value.Contains("Win", StringComparison.OrdinalIgnoreCase)) return "windows";
        if (value.Contains("Mac", StringComparison.OrdinalIgnoreCase)
            || value.Contains("OSX", StringComparison.OrdinalIgnoreCase)
            || value.Contains("Darwin", StringComparison.OrdinalIgnoreCase)) return "macos";
        if (value.Contains("Linux", StringComparison.OrdinalIgnoreCase)
            || value.Contains("Unix", StringComparison.OrdinalIgnoreCase)) return "linux";
        return "unknown";
    }

    /// <summary>The profile the host OS selects as data; the boot reads this.</summary>
    public static string DefaultRealizationIdForHost() => DefaultRealizationIdForPlatform(HostPlatform());

    public static string DefaultRealizationIdForPlatform(string? platform) => NormalizePlatform(platform) switch
    {
        "macos" => MacOsCredentialStoreRealizationId,
        "linux" => LinuxCredentialStoreRealizationId,
        _ => WindowsCredentialStoreRealizationId
    };

    public static string DefaultKeyRoot() => DefaultKeyRoot(HostPlatform());

    public static string DefaultKeyRoot(string? platform) => NormalizePlatform(platform) switch
    {
        "macos" => Path.Combine(HomeDirectory(), "Library", "Application Support", "sfx", "credential-vault-keys"),
        "linux" => Path.Combine(XdgDataHome(), "sfx", "credential-vault-keys"),
        _ => Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "sfx", "credential-vault-keys")
    };

    /// <summary>
    /// The vault contract's declared store locator per host. The locator is
    /// boot configuration, not capability meaning; the boot resolves it before
    /// a provider sees the configuration.
    /// </summary>
    public static string DefaultVaultStoreLocator() => DefaultVaultStoreLocator(HostPlatform());

    public static string DefaultVaultStoreLocator(string? platform) => NormalizePlatform(platform) switch
    {
        "macos" => Path.Combine(HomeDirectory(), "Library", "Application Support", "sfx", "vault"),
        "linux" => Path.Combine(XdgDataHome(), "sfx", "vault"),
        _ => "%LOCALAPPDATA%\\sfx\\vault"
    };

    private static string HomeDirectory() =>
        Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);

    private static string XdgDataHome()
    {
        var dataHome = Environment.GetEnvironmentVariable("XDG_DATA_HOME");
        return string.IsNullOrEmpty(dataHome)
            ? Path.Combine(HomeDirectory(), ".local", "share")
            : dataHome;
    }

    /// <summary>
    /// The declared vault configuration may reference a host path root: the
    /// store locator is declared as <c>%LOCALAPPDATA%\sfx\vault</c>. The boot
    /// resolves those references before the kernel or a provider sees the
    /// configuration, so no provider expands a path and no key material or
    /// plaintext is involved. An unknown reference is left verbatim and the
    /// provider then fails closed on the unresolvable locator.
    /// </summary>
    public static JsonObject ResolveCredentialVaultLocators(JsonObject configuration)
    {
        var resolved = configuration;
        var locator = StringMember(configuration, "storeLocator");
        if (locator is not null && locator.Contains('%'))
        {
            resolved = (JsonObject)configuration.DeepClone();
            resolved["storeLocator"] = CredentialStore.ExpandEnvironmentReferences(locator);
        }
        if (configuration["credentialAuthorities"] is JsonArray authorities)
        {
            var expanded = new JsonArray();
            var changed = false;
            foreach (var node in authorities)
            {
                var authorityLocator = node is JsonObject authority ? StringMember(authority, "storeLocator") : null;
                if (node is JsonObject authorityObject && authorityLocator is not null && authorityLocator.Contains('%'))
                {
                    var clone = (JsonObject)authorityObject.DeepClone();
                    clone["storeLocator"] = CredentialStore.ExpandEnvironmentReferences(authorityLocator);
                    expanded.Add(clone);
                    changed = true;
                }
                else expanded.Add(node?.DeepClone());
            }
            if (changed)
            {
                resolved = resolved == configuration ? (JsonObject)configuration.DeepClone() : resolved;
                resolved["credentialAuthorities"] = expanded;
            }
        }
        return resolved;
    }

    private static string? StringMember(JsonObject source, string property) =>
        source[property] is JsonValue value && value.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;

    /// <summary>
    /// The declared graph source carries its Port bindings; the boot resolves
    /// the vault locators once, before the graph is compiled and executed.
    /// </summary>
    public static JsonObject ResolveCredentialVaultLocatorsInGraphSource(JsonObject graphSource)
    {
        if (graphSource["interfaceAuthority"] is not JsonObject interfaceAuthority
            || interfaceAuthority["portBindings"] is not JsonArray bindings) return graphSource;
        var changed = false;
        var portBindings = new JsonArray();
        foreach (var node in bindings)
        {
            if (node is not JsonObject binding
                || binding["configuration"] is not JsonObject configuration) { portBindings.Add(node?.DeepClone()); continue; }
            var resolved = ResolveCredentialVaultLocators(configuration);
            if (ReferenceEquals(resolved, configuration)) portBindings.Add(binding.DeepClone());
            else
            {
                var clone = (JsonObject)binding.DeepClone();
                clone["configuration"] = resolved;
                portBindings.Add(clone);
                changed = true;
            }
        }
        if (!changed) return graphSource;
        var result = (JsonObject)graphSource.DeepClone();
        var resolvedInterface = (JsonObject)interfaceAuthority.DeepClone();
        resolvedInterface["portBindings"] = portBindings;
        result["interfaceAuthority"] = resolvedInterface;
        return result;
    }

    /// <summary>
    /// The credential store's key reference: the deterministic id that names
    /// the key record for a store locator. The macOS Keychain item account is
    /// this reference, so one credential vault has one key item and no
    /// credential reference ever reaches the keystore realization.
    /// </summary>
    public static string KeyRecordId(string? storeLocator)
    {
        if (string.IsNullOrEmpty(storeLocator)) throw new InvalidOperationException("CREDENTIAL_VAULT_LOCATOR_REQUIRED");
        var normalized = Path.GetFullPath(CredentialStore.ExpandEnvironmentReferences(storeLocator)).ToLowerInvariant();
        return Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(normalized))).ToLowerInvariant()[..32];
    }

    public static string KeyRecordPath(string? storeLocator, string keyRoot) =>
        Path.Combine(Path.GetFullPath(keyRoot), KeyRecordId(storeLocator) + ".json");

    public sealed record WindowsKeystore(string KeystoreId)
    {
        public byte[] Wrap(byte[] keyBytes) => Dpapi.Protect(keyBytes);

        public byte[] Unwrap(byte[] wrappedBytes) => Dpapi.Unprotect(wrappedBytes);
    }

    public sealed class CredentialStoreRealization
    {
        private readonly Func<byte[], byte[]>? wrap;
        private readonly Func<byte[], byte[]>? unwrap;
        private readonly Func<string, byte[], byte[]>? wrapFor;
        private readonly Func<string, byte[], byte[]>? unwrapFor;
        private readonly string keyRoot;

        public CredentialStoreRealization(string realizationId, string keyRoot, Func<byte[], byte[]>? wrap, Func<byte[], byte[]>? unwrap)
            : this(realizationId, keyRoot, wrap, unwrap, null, null) { }

        public CredentialStoreRealization(string realizationId, string keyRoot, Func<byte[], byte[]>? wrap, Func<byte[], byte[]>? unwrap,
            Func<string, byte[], byte[]>? wrapFor, Func<string, byte[], byte[]>? unwrapFor)
        {
            RealizationId = realizationId;
            this.keyRoot = keyRoot;
            this.wrap = wrap;
            this.unwrap = unwrap;
            this.wrapFor = wrapFor;
            this.unwrapFor = unwrapFor;
        }

        public string RealizationId { get; }

        public JsonObject? ReleaseKeyHandle(string? storeLocator)
        {
            if ((wrap is null && wrapFor is null) || (unwrap is null && unwrapFor is null)) return Sealed();
            try
            {
                // The key reference names both the key record and the Keychain
                // item account; on macOS the record carries the item reference
                // and the Keychain holds the key material.
                var reference = KeyRecordId(storeLocator);
                var recordPath = KeyRecordPath(storeLocator, keyRoot);
                if (File.Exists(recordPath))
                {
                    var record = JsonNode.Parse(File.ReadAllText(recordPath)) as JsonObject;
                    if (record is null
                        || record["formatVersion"]?.GetValue<string>() != CredentialStore.VaultKeyRecordFormatVersion
                        || record["vaultId"]?.GetValue<string>() is not { Length: > 0 }
                        || record["keyVersion"]?.GetValue<int>() is not > 0
                        || record["wrappedKey"]?.GetValue<string>() is not { Length: > 0 })
                        return Sealed();
                    var wrappedValue = Convert.FromBase64String(record["wrappedKey"]!.GetValue<string>());
                    var keyBytes = unwrapFor is not null ? unwrapFor(reference, wrappedValue) : unwrap!(wrappedValue);
                    if (keyBytes.Length != CredentialStore.MasterKeyBytes)
                        return Sealed();
                    return new JsonObject
                    {
                        ["vaultId"] = record["vaultId"]!.GetValue<string>(),
                        ["keyVersion"] = record["keyVersion"]!.GetValue<int>(),
                        ["keyBytes"] = Convert.ToBase64String(keyBytes)
                    };
                }
                var created = RandomNumberGenerator.GetBytes(CredentialStore.MasterKeyBytes);
                var wrapped = wrapFor is not null ? wrapFor(reference, created) : wrap!(created);
                if (wrapped.Length == 0) return Sealed();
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
                return Sealed();
            }
        }

        private static JsonObject Sealed() => new() { ["sealed"] = true, ["rejectionCode"] = "VAULT_SEALED" };
    }

    /// <summary>
    /// The host realization selected as data: the declared profile (boot
    /// configuration) and the platform dispatch inside this module decide the
    /// keystore body. A profile this host cannot realize stays sealed; there is
    /// no fallback to another keystore and no environment fallback.
    /// </summary>
    public static CredentialStoreRealization CreatePlatformRealization(
        Func<byte[], byte[]>? wrap = null,
        Func<byte[], byte[]>? unwrap = null,
        string? keyRoot = null,
        string? platform = null,
        string? realizationId = null)
    {
        var host = NormalizePlatform(platform);
        var profile = string.IsNullOrEmpty(realizationId) ? DefaultRealizationIdForPlatform(host) : realizationId;
        var root = keyRoot ?? DefaultKeyRoot(host);
        if (wrap is not null || unwrap is not null)
            return new CredentialStoreRealization(profile, root, wrap, unwrap);
        if (host == "windows" && IsWindowsProfile(profile))
            return new CredentialStoreRealization(profile, root, Dpapi.Protect, Dpapi.Unprotect);
        if (host == "macos" && profile == MacOsCredentialStoreRealizationId)
            return new CredentialStoreRealization(profile, root, null, null,
                MacOsKeystore.Wrap, MacOsKeystore.Unwrap);
        if (host == "linux" && profile == LinuxCredentialStoreRealizationId)
            return new CredentialStoreRealization(profile, root, null, null,
                LinuxSecretServiceKeystore.Wrap, LinuxSecretServiceKeystore.Unwrap);
        return new CredentialStoreRealization(profile, root, null, null);
    }

    private static bool IsWindowsProfile(string profile) =>
        profile is WindowsCredentialStoreRealizationId or WindowsVaultContractProfileId;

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

    /// <summary>
    /// The macOS key custody body: one generic-password Keychain item per vault
    /// key reference (service <see cref="KeychainService"/>, account = the key
    /// record reference). The item owns the key material; the key record file
    /// carries only the reference as its wrapped handle, so the two halves sit
    /// under different roofs. A missing item fails the release and the vault
    /// refuses with VAULT_SEALED; a write updates a duplicate item.
    /// </summary>
    private static class MacOsKeystore
    {
        public static byte[] Wrap(string reference, byte[] keyBytes)
        {
            MacOsKeychain.Write(KeychainService, reference, Encoding.ASCII.GetBytes(Convert.ToBase64String(keyBytes)));
            return Encoding.UTF8.GetBytes(reference);
        }

        public static byte[] Unwrap(string reference, byte[] wrappedBytes)
        {
            var stored = MacOsKeychain.Read(KeychainService, reference)
                ?? throw new InvalidOperationException("KEYCHAIN_ITEM_NOT_FOUND");
            return Convert.FromBase64String(Encoding.ASCII.GetString(stored));
        }
    }

    /// <summary>
    /// The Security.framework Keychain surface: generic-password items only.
    /// CoreFoundation dictionaries retain their keys and values (the kCFType
    /// callbacks), so every created key and value is released exactly once for
    /// its local reference and once by the dictionary that retained it.
    /// </summary>
    private static class MacOsKeychain
    {
        private const string SecurityFramework = "/System/Library/Frameworks/Security.framework/Security";
        private const string CoreFoundationFramework = "/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation";
        private const uint Utf8StringEncoding = 0x08000100;
        private const int StatusSuccess = 0;
        private const int StatusItemNotFound = -25300;
        private const int StatusDuplicateItem = -25299;

        private static readonly object LibraryGate = new();
        private static readonly Dictionary<string, IntPtr> Constants = new(StringComparer.Ordinal);
        private static IntPtr securityLibrary;
        private static IntPtr coreFoundationLibrary;

        [DllImport(CoreFoundationFramework, CharSet = CharSet.Ansi)]
        private static extern IntPtr CFStringCreateWithCString(IntPtr allocator, string value, uint encoding);

        [DllImport(CoreFoundationFramework)]
        private static extern IntPtr CFDataCreate(IntPtr allocator, byte[] bytes, nint length);

        [DllImport(CoreFoundationFramework)]
        private static extern nint CFDataGetLength(IntPtr data);

        [DllImport(CoreFoundationFramework)]
        private static extern IntPtr CFDataGetBytePtr(IntPtr data);

        [DllImport(CoreFoundationFramework)]
        private static extern IntPtr CFDictionaryCreate(IntPtr allocator, IntPtr[] keys, IntPtr[] values, nint count,
            IntPtr keyCallbacks, IntPtr valueCallbacks);

        [DllImport(CoreFoundationFramework)]
        private static extern void CFRelease(IntPtr value);

        [DllImport(SecurityFramework)]
        private static extern int SecItemAdd(IntPtr attributes, IntPtr result);

        [DllImport(SecurityFramework)]
        private static extern int SecItemCopyMatching(IntPtr query, out IntPtr result);

        [DllImport(SecurityFramework)]
        private static extern int SecItemUpdate(IntPtr query, IntPtr attributes);

        [DllImport(SecurityFramework)]
        private static extern int SecItemDelete(IntPtr query);

        public static byte[]? Read(string service, string account)
        {
            var serviceReference = CreateString(service);
            var accountReference = CreateString(account);
            var query = Dictionary(
                (SecurityConstant("kSecClass"), SecurityConstant("kSecClassGenericPassword")),
                (SecurityConstant("kSecAttrService"), serviceReference),
                (SecurityConstant("kSecAttrAccount"), accountReference),
                (SecurityConstant("kSecReturnData"), CoreFoundationConstant("kCFBooleanTrue")),
                (SecurityConstant("kSecMatchLimit"), SecurityConstant("kSecMatchLimitOne")));
            try
            {
                var status = SecItemCopyMatching(query, out var result);
                if (status == StatusItemNotFound) return null;
                if (status != StatusSuccess || result == IntPtr.Zero)
                    throw new InvalidOperationException("KEYCHAIN_READ_FAILED:" + status);
                try
                {
                    var length = checked((int)CFDataGetLength(result));
                    var bytes = new byte[length];
                    if (length > 0) Marshal.Copy(CFDataGetBytePtr(result), bytes, 0, length);
                    return bytes;
                }
                finally { CFRelease(result); }
            }
            finally
            {
                Release(query);
                Release(accountReference, serviceReference);
            }
        }

        public static void Write(string service, string account, byte[] value)
        {
            var serviceReference = CreateString(service);
            var accountReference = CreateString(account);
            var valueReference = CFDataCreate(IntPtr.Zero, value, value.Length);
            var attributes = Dictionary(
                (SecurityConstant("kSecClass"), SecurityConstant("kSecClassGenericPassword")),
                (SecurityConstant("kSecAttrService"), serviceReference),
                (SecurityConstant("kSecAttrAccount"), accountReference),
                (SecurityConstant("kSecValueData"), valueReference),
                (SecurityConstant("kSecAttrAccessible"), SecurityConstant("kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly")));
            try
            {
                var status = SecItemAdd(attributes, IntPtr.Zero);
                if (status == StatusDuplicateItem) status = Update(serviceReference, accountReference, valueReference);
                if (status != StatusSuccess) throw new InvalidOperationException("KEYCHAIN_WRITE_FAILED:" + status);
            }
            finally
            {
                Release(attributes);
                Release(valueReference, accountReference, serviceReference);
            }
        }

        public static bool Delete(string service, string account)
        {
            var serviceReference = CreateString(service);
            var accountReference = CreateString(account);
            var query = Dictionary(
                (SecurityConstant("kSecClass"), SecurityConstant("kSecClassGenericPassword")),
                (SecurityConstant("kSecAttrService"), serviceReference),
                (SecurityConstant("kSecAttrAccount"), accountReference));
            try
            {
                var status = SecItemDelete(query);
                if (status == StatusSuccess) return true;
                if (status == StatusItemNotFound) return false;
                throw new InvalidOperationException("KEYCHAIN_DELETE_FAILED:" + status);
            }
            finally
            {
                Release(query);
                Release(accountReference, serviceReference);
            }
        }

        private static int Update(IntPtr serviceReference, IntPtr accountReference, IntPtr valueReference)
        {
            var query = Dictionary(
                (SecurityConstant("kSecClass"), SecurityConstant("kSecClassGenericPassword")),
                (SecurityConstant("kSecAttrService"), serviceReference),
                (SecurityConstant("kSecAttrAccount"), accountReference));
            var attributes = Dictionary((SecurityConstant("kSecValueData"), valueReference));
            try { return SecItemUpdate(query, attributes); }
            finally
            {
                Release(attributes);
                Release(query);
            }
        }

        private static IntPtr CreateString(string value) =>
            CFStringCreateWithCString(IntPtr.Zero, value, Utf8StringEncoding);

        private static IntPtr Dictionary(params (IntPtr Key, IntPtr Value)[] entries)
        {
            var keys = entries.Select(entry => entry.Key).ToArray();
            var values = entries.Select(entry => entry.Value).ToArray();
            return CFDictionaryCreate(IntPtr.Zero, keys, values, entries.Length,
                CoreFoundationSymbol("kCFTypeDictionaryKeyCallBacks"),
                CoreFoundationSymbol("kCFTypeDictionaryValueCallBacks"));
        }

        private static void Release(params IntPtr[] references)
        {
            foreach (var reference in references)
                if (reference != IntPtr.Zero) CFRelease(reference);
        }

        private static IntPtr SecurityConstant(string name)
        {
            lock (LibraryGate)
            {
                if (Constants.TryGetValue(name, out var value)) return value;
                if (securityLibrary == IntPtr.Zero) securityLibrary = NativeLibrary.Load(SecurityFramework);
                value = Marshal.ReadIntPtr(NativeLibrary.GetExport(securityLibrary, name));
                Constants[name] = value;
                return value;
            }
        }

        private static IntPtr CoreFoundationConstant(string name)
        {
            lock (LibraryGate)
            {
                if (Constants.TryGetValue(name, out var value)) return value;
                value = Marshal.ReadIntPtr(CoreFoundationSymbol(name));
                Constants[name] = value;
                return value;
            }
        }

        private static IntPtr CoreFoundationSymbol(string name)
        {
            lock (LibraryGate)
            {
                var key = "&" + name;
                if (Constants.TryGetValue(key, out var address)) return address;
                if (coreFoundationLibrary == IntPtr.Zero) coreFoundationLibrary = NativeLibrary.Load(CoreFoundationFramework);
                address = NativeLibrary.GetExport(coreFoundationLibrary, name);
                Constants[key] = address;
                return address;
            }
        }
    }

    /// <summary>
    /// The Linux secret custody body: one default-collection Secret Service
    /// item per vault key reference (label <see cref="SecretServiceItemLabel"/>,
    /// attributes <see cref="SecretServiceServiceAttribute"/> =
    /// <see cref="SecretServiceItemLabel"/> and
    /// <see cref="SecretServiceKeyAttribute"/> = the key-record reference). The
    /// item owns the key material; the key record carries only the reference as
    /// its wrapped handle, so the two halves sit under different roofs. A
    /// missing or locked service fails the release and the vault refuses with
    /// VAULT_SEALED.
    /// </summary>
    private static class LinuxSecretServiceKeystore
    {
        public static byte[] Wrap(string reference, byte[] keyBytes)
        {
            LinuxSecretService.Store(reference, keyBytes);
            return Encoding.UTF8.GetBytes(reference);
        }

        public static byte[] Unwrap(string reference, byte[] wrappedBytes)
        {
            var stored = LinuxSecretService.Lookup(reference)
                ?? throw new InvalidOperationException("SECRET_SERVICE_ITEM_NOT_FOUND");
            return Convert.FromBase64String(stored);
        }
    }

    /// <summary>
    /// The libsecret surface: the password store functions with a NULL schema,
    /// so the item carries exactly the shared service/key attributes and no
    /// <c>xdg:schema</c> marker -- the same item the libsecret CLI and the
    /// other kernels resolve. Every native call is behind the platform
    /// dispatch: a host without the libraries fails the P/Invoke and the
    /// realization seals, never falling back.
    /// </summary>
    private static class LinuxSecretService
    {
        private const string GlibLibrary = "libglib-2.0.so.0";
        private const string SecretLibrary = "libsecret-1.so.0";

        [DllImport(GlibLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern IntPtr g_hash_table_new_full(IntPtr hash, IntPtr equal, IntPtr keyDestroy, IntPtr valueDestroy);

        [DllImport(GlibLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern void g_hash_table_insert(IntPtr table, IntPtr key, IntPtr value);

        [DllImport(GlibLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern void g_hash_table_destroy(IntPtr table);

        [DllImport(GlibLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern IntPtr g_strdup([MarshalAs(UnmanagedType.LPUTF8Str)] string value);

        [DllImport(GlibLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern void g_free(IntPtr memory);

        [DllImport(GlibLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern void g_error_free(IntPtr error);

        [DllImport(SecretLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern int secret_password_storev_sync(IntPtr schema, IntPtr attributes, string? collection,
            string label, string password, IntPtr cancellable, out IntPtr error);

        [DllImport(SecretLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern IntPtr secret_password_lookupv_sync(IntPtr schema, IntPtr attributes,
            IntPtr cancellable, out IntPtr error);

        [DllImport(SecretLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern int secret_password_clearv_sync(IntPtr schema, IntPtr attributes,
            IntPtr cancellable, out IntPtr error);

        [DllImport(SecretLibrary, CallingConvention = CallingConvention.Cdecl)]
        private static extern void secret_password_free(IntPtr password);

        public static void Store(string reference, byte[] keyBytes)
        {
            WithAttributes(reference, table =>
            {
                var succeeded = secret_password_storev_sync(IntPtr.Zero, table, SecretServiceCollection,
                    SecretServiceItemLabel, Convert.ToBase64String(keyBytes), IntPtr.Zero, out var error);
                if (succeeded == 0) throw Failure("SECRET_SERVICE_STORE_FAILED", error);
            });
        }

        public static string? Lookup(string reference)
        {
            string? stored = null;
            WithAttributes(reference, table =>
            {
                var handle = secret_password_lookupv_sync(IntPtr.Zero, table, IntPtr.Zero, out var error);
                if (handle == IntPtr.Zero)
                {
                    if (error != IntPtr.Zero) throw Failure("SECRET_SERVICE_LOOKUP_FAILED", error);
                    return;
                }
                try { stored = Marshal.PtrToStringUTF8(handle); }
                finally { secret_password_free(handle); }
            });
            return stored;
        }

        public static void Delete(string reference)
        {
            WithAttributes(reference, table =>
            {
                var removed = secret_password_clearv_sync(IntPtr.Zero, table, IntPtr.Zero, out var error);
                if (removed == 0 && error != IntPtr.Zero) throw Failure("SECRET_SERVICE_DELETE_FAILED", error);
            });
        }

        private static void WithAttributes(string reference, Action<IntPtr> body)
        {
            // A NULL hash/equal pair selects GLib's direct pointer hashing; the
            // duplicated strings are freed here because the table does not own
            // them (no destroy callbacks).
            var table = g_hash_table_new_full(IntPtr.Zero, IntPtr.Zero, IntPtr.Zero, IntPtr.Zero);
            var duplicated = new List<IntPtr>();
            try
            {
                foreach (var (name, value) in new[]
                {
                    (SecretServiceServiceAttribute, SecretServiceItemLabel),
                    (SecretServiceKeyAttribute, reference)
                })
                {
                    var key = g_strdup(name);
                    var item = g_strdup(value);
                    if (key == IntPtr.Zero || item == IntPtr.Zero)
                    {
                        if (key != IntPtr.Zero) g_free(key);
                        if (item != IntPtr.Zero) g_free(item);
                        throw new InvalidOperationException("SECRET_SERVICE_ATTRIBUTE_DUPLICATION_FAILED");
                    }
                    duplicated.Add(key);
                    duplicated.Add(item);
                    g_hash_table_insert(table, key, item);
                }
                body(table);
            }
            finally
            {
                g_hash_table_destroy(table);
                foreach (var pointer in duplicated) g_free(pointer);
            }
        }

        private static InvalidOperationException Failure(string prefix, IntPtr error)
        {
            var detail = "unknown";
            if (error != IntPtr.Zero)
            {
                // GError { GQuark domain; gint code; gchar *message; }
                var message = Marshal.ReadIntPtr(error, 8);
                if (message != IntPtr.Zero) detail = Marshal.PtrToStringUTF8(message) ?? detail;
                g_error_free(error);
            }
            return new InvalidOperationException($"{prefix}:{detail}");
        }
    }
}
