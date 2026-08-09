using System.Text.Json;
using ScenarioKernel.Contracts;
using GeneratedKernel = ScenarioKernel.Generated;

namespace ScenarioKernel.ConformanceTests;

// Test doubles for the PROJECTED kernel's port set (ScenarioKernel.Generated.*),
// not the hand-written one (ScenarioKernel.Execution.*) — C# interfaces are
// nominally typed, so a class satisfying one does not automatically satisfy
// the other even though the shapes are identical. Otherwise identical to
// FixtureDrivenContractValidator/FixtureDrivenSemanticExecutor/
// PassthroughExecutionAuthorityResolver — see those files for the reasoning.

public sealed class GeneratedFixtureDrivenContractValidator : GeneratedKernel.IContractValidator
{
    private readonly Queue<AdmissionBehavior> _behaviors;

    public GeneratedFixtureDrivenContractValidator(IEnumerable<AdmissionBehavior> behaviors)
    {
        _behaviors = new Queue<AdmissionBehavior>(behaviors);
    }

    public ValueTask<object?> AdmitAsync(
        ContractReference contract,
        object? value,
        CancellationToken cancellationToken = default)
    {
        if (_behaviors.Count == 0)
        {
            throw new InvalidOperationException(
                "GeneratedFixtureDrivenContractValidator received more admission calls than the fixture prescribed.");
        }

        var behavior = _behaviors.Dequeue();
        return behavior.Outcome switch
        {
            "admit" => ValueTask.FromResult<object?>(behavior.AdmittedValue),
            "reject" => throw new GeneratedKernel.ContractAdmissionException(
                $"Fixture-prescribed rejection for contract '{contract.ContractId}'."),
            _ => throw new InvalidOperationException($"Unknown admission outcome '{behavior.Outcome}'.")
        };
    }
}

public sealed class GeneratedFixtureDrivenSemanticExecutor : GeneratedKernel.ISemanticExecutor
{
    private readonly ExecutionBehavior _behavior;

    public GeneratedFixtureDrivenSemanticExecutor(ExecutionBehavior behavior)
    {
        _behavior = behavior;
    }

    public ValueTask<object?> ExecuteAsync(
        GeneratedKernel.ExecutionAuthority authority,
        object? admittedInput,
        CancellationToken cancellationToken = default) =>
        _behavior.Outcome switch
        {
            "succeed" => ValueTask.FromResult<object?>(_behavior.CandidateOutcome),
            "throw" => throw new InvalidOperationException("Fixture-prescribed execution failure."),
            _ => throw new InvalidOperationException($"Unknown execution outcome '{_behavior.Outcome}'.")
        };
}

public sealed class GeneratedPassthroughExecutionAuthorityResolver : GeneratedKernel.IExecutionAuthorityResolver
{
    public ValueTask<GeneratedKernel.ExecutionAuthority> ResolveAsync(
        ScenarioEvent scenarioEvent,
        CancellationToken cancellationToken = default) =>
        ValueTask.FromResult(new GeneratedKernel.ExecutionAuthority(scenarioEvent.ExecutionAuthorityId, scenarioEvent));
}

public sealed class GeneratedInMemoryExecutionObserver : GeneratedKernel.IExecutionObserver
{
    public List<GeneratedKernel.ExecutionStepObservation> Observations { get; } = new();

    public void Observe(GeneratedKernel.ExecutionStepObservation observation) => Observations.Add(observation);
}

/// <summary>
/// Runs the exact same shared fixtures used to prove the hand-written kernel
/// (ExecutionVectorFixtureTests) through the PROJECTED kernel instead —
/// tools/projection/projects-csharp-execution-vector.js's output. This is
/// the behavioral half of execution-vector projection conformance: does the
/// generated orchestrator produce the canonical disposition, not just does
/// it compile. Excluded from the admission-blocking behavioral conformance
/// run via --filter (see observes-behavioral-conformance.js) — projection
/// conformance is a separate, non-gating proof plane.
/// </summary>
public sealed class GeneratedExecutionVectorFixtureTests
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

        var observer = new GeneratedInMemoryExecutionObserver();
        var kernel = new GeneratedKernel.ScenarioKernel(
            contracts: new GeneratedFixtureDrivenContractValidator(admissionBehaviors),
            authorityResolver: new GeneratedPassthroughExecutionAuthorityResolver(),
            executor: new GeneratedFixtureDrivenSemanticExecutor(fixture.ExecuteEventAuthority ?? new ExecutionBehavior("succeed")),
            dispositions: new GeneratedKernel.DispositionResolver(),
            observer: observer);

        var options = new GeneratedKernel.ExecuteOptions(
            ExecutionId: $"{fixture.FixtureId}.execution",
            RootExecutionId: $"{fixture.FixtureId}.execution",
            Input: fixture.Input);

        var result = await kernel.ExecuteAsync(fixture.Scenario, options);

        Assert.Equal(expectation.Expected.Disposition, result.Disposition);
        Assert.NotEmpty(observer.Observations);
    }
}
