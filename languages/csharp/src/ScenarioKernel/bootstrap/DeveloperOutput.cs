namespace ScenarioKernel.Bootstrap;

/// <summary>
/// Developer-mode output binding. The declared command-output experience owns
/// what must be materialized; the developer mode contributes one host fact:
/// whether the declared scenario output document is serialized compactly or
/// indented. Evidence never travels the operator surface; only the observation
/// channel carries it.
/// </summary>
public static class DeveloperOutput
{
    public const string CompactVariable = "SFX_DEVELOPER_COMPACT";

    /// <summary>Compact serialization is the default; only 0/false turns it off.</summary>
    public static bool CompactOutput(string? binding) =>
        !(binding is not null && (binding == "0" || string.Equals(binding, "false", StringComparison.OrdinalIgnoreCase)));
}
