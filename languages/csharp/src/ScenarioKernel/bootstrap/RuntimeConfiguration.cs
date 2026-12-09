using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Schema;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.Bootstrap;

public sealed record CredentialVaultConfiguration(
    string StoreLocator,
    int MaximumSecretBytes,
    string RealizationId,
    IReadOnlyDictionary<string, string>? LocatorBindings = null);

/// <summary>
/// Kernel boot configuration: the kernel root, the host's provider authority (which
/// binds the declared-read port and the host-session port, ADR-0020), the request
/// bound, the credential vault locator the host realizes and the delivery and
/// observation bounds. This is resolver (0) boot config, not declared capability
/// meaning. The kernel holds no connection, credential reference, data source,
/// row limit or change mode for the estate: which source answers a read, with
/// what credential, is the host provider's own configuration. The kernel
/// resolves its own root from its build location.
/// </summary>
public sealed record KernelBootConfiguration(
    string SdaRoot,
    CredentialVaultConfiguration CredentialVault,
    int RequestTimeoutMs,
    string? ProviderAuthorityPath = null,
    ObservationBounds? Observation = null,
    ResidentBounds? Resident = null);

/// <summary>
/// The resident delivery's bounds are host data: how many tagged envelopes a
/// resident kernel serves at once (R2), how many detached deliveries it holds,
/// pending or running (R4; none unless the host declares them), and the longest
/// envelope line it reads, in UTF-8 bytes (8 MiB unless the host declares
/// another; null when the host declares none, so its own declarations bound a
/// request and the transport does not).
/// </summary>
public sealed record ResidentBounds(
    int ConcurrentEnvelopes = 1,
    int DetachedDeliveries = 0,
    long? MaximumEnvelopeLineBytes = ResidentDelivery.MaximumEnvelopeLineBytes)
{
    public static ResidentBounds Default { get; } = new();
}

public static class RuntimeConfiguration
{
    /// <summary>The Windows profile defaults; the boot selects per host through <see cref="CredentialRealization"/>.</summary>
    public const string DefaultCredentialVaultStoreLocator = "%LOCALAPPDATA%\\sfx\\vault";
    public const int DefaultCredentialVaultMaximumSecretBytes = 8192;
    public const string DefaultCredentialStoreRealizationId = "dpapi-credential-store-provider";
    public const int DefaultRequestTimeoutMs = 600000;
    public const string RuntimeConfigurationType = "sfx-database-memory-runtime.v1";

    public static readonly string SdaKernelRoot = FindRepositoryRoot(AppContext.BaseDirectory);

    public static KernelBootConfiguration ReadKernelBootConfiguration() => new(
        SdaKernelRoot,
        new CredentialVaultConfiguration(
            CredentialRealization.DefaultVaultStoreLocator(),
            DefaultCredentialVaultMaximumSecretBytes,
            CredentialRealization.DefaultRealizationIdForHost()),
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
        // The retired members (the connection environment variable, and every data
        // source, credential, row limit and change mode: ADR-0020) refuse the file.
        BootConfigurationSchema.Admit(declared);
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
            new CredentialVaultConfiguration(
                declared["credentialVaultStoreLocator"]?.GetValue<string>() ?? config.CredentialVault.StoreLocator,
                declared["credentialVaultMaximumSecretBytes"]?.GetValue<int>() ?? config.CredentialVault.MaximumSecretBytes,
                realizationId,
                declared["credentialVaultLocatorBindings"]?.Deserialize<Dictionary<string, string>>() ?? config.CredentialVault.LocatorBindings),
            DeclaredInteger(declared["requestTimeoutMs"]) ?? config.RequestTimeoutMs,
            ProviderAuthorityPath: declared["providerAuthorityPath"]?.GetValue<string>() is { } providerAuthorityPath
                ? Path.GetFullPath(Path.Combine(Path.GetDirectoryName(configFile)!, providerAuthorityPath))
                : null,
            Observation: declared.TryGetPropertyValue("observation", out var observation) ? ReadObservationBounds(observation) : null,
            Resident: declared.TryGetPropertyValue("resident", out var resident) ? ReadResidentBounds(resident) : null);
    }

    // A declared read bound is an integer, as every kernel reads it; anything
    // else refuses the file.
    private static int? DeclaredInteger(JsonNode? declared) =>
        declared is null ? null
        : declared is JsonValue value && value.TryGetValue<int>(out var number) ? number
        : throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");

    /// <summary>
    /// The resident delivery's bounds are host data (R2): an absent member keeps
    /// its default; an unknown member, or one that is not an integer within its
    /// range, rejects the configuration. The public pure entry the other
    /// kernels carry (node <c>residentBounds</c>, python <c>resident_bounds</c>,
    /// java <c>residentBounds</c>); a declared null is not an object and is refused.
    /// maximumEnvelopeLineBytes is an integer from 1, or null: the host bounds no line.
    /// </summary>
    public static ResidentBounds ReadResidentBounds(JsonNode? declared)
    {
        if (declared is not JsonObject bounds || bounds.Any(item => item.Key is not
                ("concurrentEnvelopes" or "detachedDeliveries" or "maximumEnvelopeLineBytes")))
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        var line = bounds.TryGetPropertyValue("maximumEnvelopeLineBytes", out var declaredLine) && declaredLine is null
            ? null
            : (long?)Bound(bounds, "maximumEnvelopeLineBytes", ResidentDelivery.MaximumEnvelopeLineBytes, 1, long.MaxValue);
        return new ResidentBounds(
            (int)Bound(bounds, "concurrentEnvelopes", ResidentBounds.Default.ConcurrentEnvelopes, 1, 64),
            (int)Bound(bounds, "detachedDeliveries", ResidentBounds.Default.DetachedDeliveries, 0, 256),
            line);
    }

    /// <summary>
    /// The observation channel's queue bounds are host data (rule S12): an absent
    /// member keeps its default; an unknown member, or one that is not an integer
    /// within its range, rejects the configuration. The public pure entry the
    /// other kernels carry (node <c>observationBounds</c>, python
    /// <c>observation_bounds</c>, java <c>observationBounds</c>); a declared null is not an object and is refused.
    /// </summary>
    public static ObservationBounds ReadObservationBounds(JsonNode? declared)
    {
        if (declared is not JsonObject bounds
            || bounds.Any(item => item.Key is not ("queueEvents" or "queueBytes" or "drainDeadlineMs")))
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        var defaults = ObservationBounds.Default;
        return new ObservationBounds(
            (int)Bound(bounds, "queueEvents", defaults.QueueEvents, 1, 100000),
            Bound(bounds, "queueBytes", defaults.QueueBytes, 64, 1073741824),
            (int)Bound(bounds, "drainDeadlineMs", defaults.DrainDeadlineMs, 1, 60000));
    }

    // An absent member keeps its default; a member declared null is not an integer.
    private static long Bound(JsonObject bounds, string member, long fallback, long minimum, long maximum)
    {
        if (!bounds.TryGetPropertyValue(member, out var value)) return fallback;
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

/// <summary>
/// The boot file is a declared contract (sfx-database-memory-runtime.v1), projected
/// into this home so an installed closure carries it: a member it does not declare
/// refuses the whole file, whatever its value.
/// </summary>
internal static class BootConfigurationSchema
{
    private const string SchemaFileName = "sfx-database-memory-runtime.v1.schema.json";
    private static readonly Lazy<JsonSchemaContractValidator> Admission = new(Create);

    public static void Admit(JsonNode? declared)
    {
        try
        {
            Admission.Value.AdmitAsync(new ContractReference(SchemaFileName), declared).AsTask().GetAwaiter().GetResult();
        }
        catch (Exception error) when (error is not OperationCanceledException)
        {
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED", error);
        }
    }

    private static JsonSchemaContractValidator Create()
    {
        var assembly = typeof(BootConfigurationSchema).Assembly;
        var resource = assembly.GetManifestResourceNames().Single(name => name.EndsWith(SchemaFileName, StringComparison.Ordinal));
        using var stream = assembly.GetManifestResourceStream(resource)!;
        var projected = JsonNode.Parse(JsonDocument.Parse(stream).RootElement.GetRawText())!.AsObject();
        projected.Remove("x-projected-from");
        return new JsonSchemaContractValidator(new KernelSchemaRegistry(new[]
        {
            KeyValuePair.Create(SchemaFileName, JsonDocument.Parse(projected.ToJsonString()))
        }));
    }
}
