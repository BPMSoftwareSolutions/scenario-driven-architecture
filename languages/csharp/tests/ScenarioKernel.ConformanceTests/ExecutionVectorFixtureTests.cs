using System.Text.Json;
using ScenarioKernel.Contracts;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Runs every canonical fixture under conformance/corpus/execution/ through
/// the real ScenarioKernel.ScenarioKernel and the real
/// ScenarioKernel.DispositionResolver — only the three adapter-variable
/// steps (admit-input, execute-event-authority, admit-outcome) are test
/// doubles, driven strictly by what each fixture prescribes. This is the
/// proof that the C# embodiment produces the canonical disposition, not an
/// assertion that it should.
/// </summary>
public sealed class ExecutionVectorFixtureTests
{
    public static IEnumerable<object[]> Fixtures() =>
        Directory.EnumerateFiles(RepositoryPaths.CorpusExecutionDirectory, "*.json")
            .OrderBy(path => path, StringComparer.Ordinal)
            .Select(path => new object[] { path });

    [Theory]
    [MemberData(nameof(Fixtures))]
    public async Task Fixture_produces_the_expected_disposition(string fixturePath)
    {
        var fixture = JsonSerializer.Deserialize<ExecutionVectorFixture>(File.ReadAllText(fixturePath), FixtureJson.Options)
            ?? throw new InvalidOperationException($"Could not deserialize fixture '{fixturePath}'.");

        var expectation = ExpectationCatalog.Resolve(fixture.ExpectationId);
        Assert.Equal(fixture.FixtureId, expectation.FixtureId);

        var admissionBehaviors = new List<AdmissionBehavior> { fixture.AdmitInput };
        if (fixture.AdmitOutcome is not null)
        {
            admissionBehaviors.Add(fixture.AdmitOutcome);
        }

        var kernel = new global::ScenarioKernel.ScenarioKernel(
            contracts: new FixtureDrivenContractValidator(admissionBehaviors),
            authorityResolver: new PassthroughExecutionAuthorityResolver(),
            executor: new FixtureDrivenSemanticExecutor(fixture.ExecuteEventAuthority ?? new ExecutionBehavior("succeed")),
            dispositions: new global::ScenarioKernel.DispositionResolver());

        var result = await kernel.ExecuteAsync(
            scenario: fixture.Scenario,
            executionId: $"{fixture.FixtureId}.execution",
            rootExecutionId: $"{fixture.FixtureId}.execution",
            input: fixture.Input);

        Assert.Equal(expectation.Expected.Disposition, result.Disposition);
    }
}
