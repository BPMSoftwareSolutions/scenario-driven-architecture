using System.Linq;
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
    /// <summary>
    /// Mirrors kernel/contracts/execution/scenario-kernel-execution-vector.json.
    /// Kept as a local literal rather than read from disk: this class already
    /// proves kernel BEHAVIOR against that same canonical instance via the
    /// fixture corpus, so re-deriving step order here is a second,
    /// independent check that the emitted trace agrees with what the fixture
    /// corpus already proved about disposition.
    /// </summary>
    private static readonly string[] CanonicalStepOrder =
    {
        "admit-input", "resolve-event-authority", "execute-event-authority", "admit-outcome", "resolve-disposition"
    };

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

        var observer = new InMemoryExecutionObserver();
        var kernel = new global::ScenarioKernel.ScenarioKernel(
            contracts: new FixtureDrivenContractValidator(admissionBehaviors),
            authorityResolver: new PassthroughExecutionAuthorityResolver(),
            executor: new FixtureDrivenSemanticExecutor(fixture.ExecuteEventAuthority ?? new ExecutionBehavior("succeed")),
            dispositions: new global::ScenarioKernel.DispositionResolver(),
            observer: observer);

        var executionId = $"{fixture.FixtureId}.execution";
        var result = await kernel.ExecuteAsync(
            scenario: fixture.Scenario,
            executionId: executionId,
            rootExecutionId: executionId,
            input: fixture.Input);

        Assert.Equal(expectation.Expected.Disposition, result.Disposition);

        // Execution closure: the observed trace must be an exact, gap-free
        // prefix of the canonical vector, in canonical order, with every
        // observation sharing this execution's lineage. See governance
        // rules K011-K013 and
        // kernel/schemas/scenario-execution-observation.schema.json.
        var observedStepIds = observer.Observations.Select(o => o.StepId).ToList();
        var expectedStepIds = CanonicalStepOrder.Take(observedStepIds.Count).ToList();
        Assert.Equal(expectedStepIds, observedStepIds);
        Assert.NotEmpty(observedStepIds);

        for (var i = 0; i < observer.Observations.Count; i++)
        {
            var observation = observer.Observations[i];
            Assert.Equal(executionId, observation.ExecutionId);
            Assert.Equal(executionId, observation.RootExecutionId);
            Assert.Equal(fixture.Scenario.ScenarioId, observation.ScenarioId);
            Assert.Equal(i, observation.Sequence);

            var isFinalObservation = i == observer.Observations.Count - 1;
            if (isFinalObservation && observedStepIds.Count < CanonicalStepOrder.Length)
            {
                Assert.NotEqual("observed", observation.Status);
            }
            else
            {
                Assert.Equal("observed", observation.Status);
            }
        }
    }
}
