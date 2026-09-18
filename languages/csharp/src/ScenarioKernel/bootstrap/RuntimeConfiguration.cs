using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Kernel boot configuration: the delivery's own database ground. This is
/// resolver (0) boot config, not declared capability meaning. The kernel names
/// exactly one environment-variable name for the connection string; the secret
/// itself stays in the host environment, and no database checkout is named
/// here. The kernel resolves its own root from its build location.
/// </summary>
public sealed record KernelBootConfiguration(
    string SdaRoot,
    string ConnectionEnvironmentVariable,
    int QueryRowLimit,
    int RequestTimeoutMs);

public static class RuntimeConfiguration
{
    public const string DefaultConnectionEnvironmentVariable = "sidefx-connection-string";
    public const int DefaultQueryRowLimit = 1000;
    public const int DefaultRequestTimeoutMs = 600000;
    public const string RuntimeConfigurationType = "sfx-database-memory-runtime.v1";

    public static readonly string SdaKernelRoot = FindRepositoryRoot(AppContext.BaseDirectory);

    public static KernelBootConfiguration ReadKernelBootConfiguration() => new(
        SdaKernelRoot,
        DefaultConnectionEnvironmentVariable,
        DefaultQueryRowLimit,
        DefaultRequestTimeoutMs);

    /// <summary>
    /// A lifecycle caller may still supply a boot file; only the keys above are
    /// boot config, and a relative <c>sdaRoot</c> resolves against the file.
    /// Unknown keys are not retained.
    /// </summary>
    public static KernelBootConfiguration ReadRuntimeConfiguration(string configurationFile)
    {
        var configFile = Path.GetFullPath(configurationFile);
        var declared = JsonNode.Parse(File.ReadAllText(configFile)) as JsonObject
            ?? throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        if (declared["configurationType"]?.GetValue<string>() != RuntimeConfigurationType)
            throw new InvalidOperationException("RUNTIME_CONFIGURATION_REJECTED");
        var config = ReadKernelBootConfiguration();
        var sdaRoot = declared["sdaRoot"]?.GetValue<string>();
        var root = sdaRoot is null
            ? config.SdaRoot
            : Path.GetFullPath(Path.Combine(Path.GetDirectoryName(configFile)!, sdaRoot));
        return new KernelBootConfiguration(
            root,
            declared["connectionEnvironmentVariable"]?.GetValue<string>() ?? config.ConnectionEnvironmentVariable,
            declared["queryRowLimit"]?.GetValue<int>() ?? config.QueryRowLimit,
            declared["requestTimeoutMs"]?.GetValue<int>() ?? config.RequestTimeoutMs);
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
