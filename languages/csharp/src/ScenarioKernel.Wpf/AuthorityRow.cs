namespace ScenarioKernel.Wpf;

/// <summary>A projected collection row whose columns are resolved from UI authority.</summary>
public sealed class AuthorityRow
{
    public AuthorityRow(IReadOnlyDictionary<string, string> values) => Values = values;

    public IReadOnlyDictionary<string, string> Values { get; }
}
