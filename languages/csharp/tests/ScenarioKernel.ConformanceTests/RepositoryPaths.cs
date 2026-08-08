namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Locates the shared conformance corpus/expectations by walking up from the
/// test assembly's output directory rather than a hardcoded relative depth,
/// so it's resilient to build configuration/output layout changes.
/// </summary>
public static class RepositoryPaths
{
    private static readonly Lazy<string> RepositoryRootLazy = new(FindRepositoryRoot);

    public static string RepositoryRoot => RepositoryRootLazy.Value;

    public static string CorpusExecutionDirectory =>
        Path.Combine(RepositoryRoot, "conformance", "corpus", "execution");

    public static string ExpectationsExecutionDirectory =>
        Path.Combine(RepositoryRoot, "conformance", "expectations", "execution");

    private static string FindRepositoryRoot()
    {
        var dir = new DirectoryInfo(AppContext.BaseDirectory);
        while (dir is not null)
        {
            if (Directory.Exists(Path.Combine(dir.FullName, "conformance")) &&
                Directory.Exists(Path.Combine(dir.FullName, "kernel")))
            {
                return dir.FullName;
            }
            dir = dir.Parent;
        }

        throw new InvalidOperationException(
            "Could not locate the repository root (expected sibling 'conformance' and 'kernel' " +
            $"directories) walking up from {AppContext.BaseDirectory}.");
    }
}
