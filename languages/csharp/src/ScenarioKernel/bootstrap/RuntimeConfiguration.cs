using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

public sealed record CredentialVaultConfiguration(
    string StoreLocator,
    int MaximumSecretBytes,
    string RealizationId,
    IReadOnlyDictionary<string, string>? LocatorBindings = null);

/// <summary>
/// Kernel boot configuration: the delivery's own database ground. This is
/// resolver (0) boot config, not declared capability meaning. The kernel names
/// one vault credential reference for the connection string; the secret itself
/// resolves from the declared credential vault at boot through the host
/// realization before the connect boundary opens. There is no connection
/// environment variable and no environment fallback. The store locator and the
/// read bounds are non-secret boot configuration. The kernel resolves its own
/// root from its build location.
/// </summary>
public sealed record KernelBootConfiguration(
    string SdaRoot,
    string ConnectionCredentialReference,
    CredentialVaultConfiguration CredentialVault,
    int QueryRowLimit,
    int RequestTimeoutMs,
    string DeclaredChangeMode = "preflight",
    string? MySqlConnectionCredentialReference = null,
    string? JsonDataSourceRoot = null,
    string? DataAccessAuthorityPath = null,
    string? ProviderAuthorityPath = null,
    ObservationBounds? Observation = null,
    HostAuthorityConfiguration? HostAuthority = null);

/// <summary>
/// The runtime configuration's <c>hostAuthority</c> (ADR-0020): either a pinned
/// bundle to serve (<c>path</c>, <c>digest</c>; the path resolves against the
/// configuration file) or a bundle to record from the estate
/// (<c>record: {bundleId, serves}</c>).
/// </summary>
public sealed record HostAuthorityConfiguration(
    string? ManifestPath,
    string? ManifestDigest,
    string? BundleId,
    IReadOnlyList<string>? Serves);

public static class RuntimeConfiguration
{
    public const string DefaultConnectionCredentialReference = "DB_CONNECTION_STRING";
    /// <summary>The Windows profile defaults; the boot selects per host through <see cref="CredentialRealization"/>.</summary>
    public const string DefaultCredentialVaultStoreLocator = "%LOCALAPPDATA%\\sfx\\vault";
    public const int DefaultCredentialVaultMaximumSecretBytes = 8192;
    public const string DefaultCredentialStoreRealizationId = "dpapi-credential-store-provider";
    public const int DefaultQueryRowLimit = 1000;
    public const int DefaultRequestTimeoutMs = 600000;
    public const string RuntimeConfigurationType = "sfx-database-memory-runtime.v1";

    public static readonly string SdaKernelRoot = FindRepositoryRoot(AppContext.BaseDirectory);

    public static KernelBootConfiguration ReadKernelBootConfiguration() => new(
        SdaKernelRoot,
        DefaultConnectionCredentialReference,
        new CredentialVaultConfiguration(
            CredentialRealization.DefaultVaultStoreLocator(),
            DefaultCredentialVaultMaximumSecretBytes,
            CredentialRealization.DefaultRealizationIdForHost()),
        DefaultQueryRowLimit,
        DefaultRequestTimeoutMs);

    /// <summary>
    /// A lifecycle caller may still supply a boot file; only the keys above are
    /// boot config, and a relative <c>sdaRoot</c> resolves against the file. A
    /// file that still names a connection environment variable is rejected: the
    /// retired env contract is not a lookalike the boot honors. Unknown keys are
    /// not retained.
    /// </summary>
    public static KernelBootConfiguration ReadRuntimeConfiguration(string configurationFile)
    {
        var configFile = Path.GetFullPath(configurationFile);
        var declared = JsonNode.Parse(File.ReadAllText(configFile)) as JsonObject
            ?? throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        if (declared["configurationType"]?.GetValue<string>() != RuntimeConfigurationType)
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        if (declared["connectionEnvironmentVariable"] is not null)
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        var config = ReadKernelBootConfiguration();
        var sdaRoot = declared["sdaRoot"]?.GetValue<string>();
        var root = sdaRoot is null
            ? config.SdaRoot
            : Path.GetFullPath(Path.Combine(Path.GetDirectoryName(configFile)!, sdaRoot));
        // The host realization is selected as data: the declared profile (the
        // vault contract's providerProfileId) wins; absent one, the host's
        // default profile is the selection. The declared dispatch is resolved
        // inside the realization module, never here.
        var realization = declared["credentialStoreRealization"] as JsonObject;
        var realizationId = realization?["providerProfileId"] is JsonValue profile
            && profile.TryGetValue<string>(out var profileId) && profileId.Length > 0
            ? profileId
            : config.CredentialVault.RealizationId;
        return new KernelBootConfiguration(
            root,
            declared["connectionCredentialReference"]?.GetValue<string>() ?? config.ConnectionCredentialReference,
            new CredentialVaultConfiguration(
                declared["credentialVaultStoreLocator"]?.GetValue<string>() ?? config.CredentialVault.StoreLocator,
                declared["credentialVaultMaximumSecretBytes"]?.GetValue<int>() ?? config.CredentialVault.MaximumSecretBytes,
                realizationId,
                declared["credentialVaultLocatorBindings"]?.Deserialize<Dictionary<string, string>>() ?? config.CredentialVault.LocatorBindings),
            declared["queryRowLimit"]?.GetValue<int>() ?? config.QueryRowLimit,
            declared["requestTimeoutMs"]?.GetValue<int>() ?? config.RequestTimeoutMs,
            DeclaredChangeMode: declared["declaredChangeMode"]?.GetValue<string>() switch
            {
                null => config.DeclaredChangeMode,
                "preflight" => "preflight",
                "install" => "install",
                _ => throw new InvalidOperationException("DECLARED_CHANGE_RUNNER_MODE_INVALID")
            },
            MySqlConnectionCredentialReference:
                declared["mysqlConnectionCredentialReference"]?.GetValue<string>(),
            JsonDataSourceRoot: declared["jsonDataSourceRoot"]?.GetValue<string>() is { } jsonRoot
                ? Path.GetFullPath(Path.Combine(Path.GetDirectoryName(configFile)!, jsonRoot))
                : null,
            DataAccessAuthorityPath: declared["dataAccessAuthorityPath"]?.GetValue<string>() is { } authorityPath
                ? Path.GetFullPath(Path.Combine(Path.GetDirectoryName(configFile)!, authorityPath))
                : null,
            ProviderAuthorityPath: declared["providerAuthorityPath"]?.GetValue<string>() is { } providerAuthorityPath
                ? Path.GetFullPath(Path.Combine(Path.GetDirectoryName(configFile)!, providerAuthorityPath))
                : null,
            Observation: ReadObservationBounds(declared["observation"]),
            HostAuthority: ReadHostAuthority(declared["hostAuthority"], Path.GetDirectoryName(configFile)!));
    }

    /// <summary>
    /// A host authority to serve names its manifest and the manifest's pinned
    /// digest; one to record names the bundle identity and the subjects it
    /// serves. Any other shape rejects the configuration.
    /// </summary>
    private static HostAuthorityConfiguration? ReadHostAuthority(JsonNode? declared, string root)
    {
        if (declared is null) return null;
        static string? Text(JsonNode? node) => node is JsonValue value && value.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;
        if (declared is not JsonObject host) throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        if (host.ContainsKey("record"))
        {
            if (host.Count != 1 || host["record"] is not JsonObject record
                || record.Any(item => item.Key is not ("bundleId" or "serves")))
                throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
            var bundleId = Text(record["bundleId"]);
            var serves = (record["serves"] as JsonArray)?.Select(Text).ToList();
            if (bundleId is null || serves is not { Count: > 0 } || serves.Any(item => item is null))
                throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
            return new HostAuthorityConfiguration(null, null, bundleId, serves.Select(item => item!).ToList());
        }
        var path = Text(host["path"]);
        var digest = Text(host["digest"]);
        if (path is null || digest is null || host.Any(item => item.Key is not ("path" or "digest")))
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        return new HostAuthorityConfiguration(Path.GetFullPath(Path.Combine(root, path)), digest, null, null);
    }

    /// <summary>
    /// The observation channel's queue bounds are host data (rule S12): an absent
    /// member keeps its default; an unknown member, or one that is not an integer
    /// within its range, rejects the configuration.
    /// </summary>
    private static ObservationBounds? ReadObservationBounds(JsonNode? declared)
    {
        if (declared is null) return null;
        if (declared is not JsonObject bounds
            || bounds.Any(item => item.Key is not ("queueEvents" or "queueBytes" or "drainDeadlineMs")))
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        var defaults = ObservationBounds.Default;
        return new ObservationBounds(
            (int)Bound(bounds["queueEvents"], defaults.QueueEvents, 1, 100000),
            Bound(bounds["queueBytes"], defaults.QueueBytes, 64, 1073741824),
            (int)Bound(bounds["drainDeadlineMs"], defaults.DrainDeadlineMs, 1, 60000));
    }

    private static long Bound(JsonNode? value, long fallback, long minimum, long maximum)
    {
        if (value is null) return fallback;
        if (value is JsonValue number && number.GetValueKind() == JsonValueKind.Number
            && number.TryGetValue<long>(out var bound) && bound >= minimum && bound <= maximum)
            return bound;
        throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
    }

    public static string FindRepositoryRoot(string start)
    {
        var current = new DirectoryInfo(Path.GetFullPath(start));
        while (current is not null)
        {
            if (Directory.Exists(Path.Combine(current.FullName, "kernel"))
                && Directory.Exists(Path.Combine(current.FullName, "languages")))
                return current.FullName;
            current = current.Parent;
        }
        throw new InvalidOperationException("SDA_KERNEL_ROOT_NOT_FOUND");
    }
}
