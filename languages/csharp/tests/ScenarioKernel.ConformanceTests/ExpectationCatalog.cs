using System.Text.Json;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Loads every conformance/expectations/execution/*.json once, keyed by
/// expectationId — the "then" half a fixture's expectationId resolves
/// through, kept independent of the fixture's own file.
/// </summary>
public static class ExpectationCatalog
{
    private static readonly Lazy<IReadOnlyDictionary<string, ExecutionVectorExpectation>> Catalog = new(Load);

    public static ExecutionVectorExpectation Resolve(string expectationId)
    {
        if (!Catalog.Value.TryGetValue(expectationId, out var expectation))
        {
            throw new InvalidOperationException(
                $"No expectation found for expectationId '{expectationId}' under {RepositoryPaths.ExpectationsExecutionDirectory}.");
        }

        return expectation;
    }

    private static IReadOnlyDictionary<string, ExecutionVectorExpectation> Load()
    {
        var result = new Dictionary<string, ExecutionVectorExpectation>();
        foreach (var file in Directory.EnumerateFiles(RepositoryPaths.ExpectationsExecutionDirectory, "*.json"))
        {
            var json = File.ReadAllText(file);
            var expectation = JsonSerializer.Deserialize<ExecutionVectorExpectation>(json, FixtureJson.Options)
                ?? throw new InvalidOperationException($"Could not deserialize expectation file '{file}'.");
            result[expectation.ExpectationId] = expectation;
        }

        return result;
    }
}
