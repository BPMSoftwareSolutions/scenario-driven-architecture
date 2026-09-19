using System.Text.Json;
using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;
using GeneratedKernel = ScenarioKernel.Generated;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Two live ScenarioKernel classes exist: the hand-authored runtime path
/// (ScenarioKernel.ScenarioKernel) and the generated projection
/// (ScenarioKernel.Generated.ScenarioKernel). GeneratedExecutionVectorFixtureTests
/// proves the generated class alone against the corpus; this cross-check runs
/// the exact same declared fixture, through both classes, and asserts they
/// agree on the execution result and the emitted testimony — not only on the
/// disposition. A divergence is a projection defect or a hand-authored drift.
/// </summary>
public sealed class KernelAgreementConformanceTests
{
    public static IEnumerable<object[]> Fixtures() =>
        Directory.EnumerateFiles(RepositoryPaths.CorpusExecutionDirectory, "*.json")
            .OrderBy(path => path, StringComparer.Ordinal)
            .Select(path => new object[] { path });

    private static List<AdmissionBehavior> AdmissionBehaviors(ExecutionVectorFixture fixture)
    {
        var behaviors = new List<AdmissionBehavior> { fixture.AdmitInput };
        if (fixture.AdmitOutcome is not null) behaviors.Add(fixture.AdmitOutcome);
        return behaviors;
    }

    [Theory]
    [MemberData(nameof(Fixtures))]
    public async Task HandAuthoredAndProjectedKernelsAgreeOnTheDeclaredInput(string fixturePath)
    {
        var fixture = JsonSerializer.Deserialize<ExecutionVectorFixture>(File.ReadAllText(fixturePath), FixtureJson.Options)
            ?? throw new InvalidOperationException($"Could not deserialize fixture '{fixturePath}'.");

        var executionId = $"{fixture.FixtureId}.kernel-agreement";
        var executionBehavior = fixture.ExecuteEventAuthority ?? new ExecutionBehavior("succeed");

        var handObserver = new InMemoryExecutionObserver();
        var handAuthored = new global::ScenarioKernel.ScenarioKernel(
            contracts: new FixtureDrivenContractValidator(AdmissionBehaviors(fixture)),
            authorityResolver: new PassthroughExecutionAuthorityResolver(),
            executor: new FixtureDrivenSemanticExecutor(executionBehavior),
            dispositions: new global::ScenarioKernel.DispositionResolver(),
            observer: handObserver);
        var handResult = await handAuthored.ExecuteAsync(
            scenario: fixture.Scenario,
            executionId: executionId,
            rootExecutionId: executionId,
            input: fixture.Input);

        var generatedObserver = new GeneratedInMemoryExecutionObserver();
        var projected = new GeneratedKernel.ScenarioKernel(
            contracts: new GeneratedFixtureDrivenContractValidator(AdmissionBehaviors(fixture)),
            authorityResolver: new GeneratedPassthroughExecutionAuthorityResolver(),
            executor: new GeneratedFixtureDrivenSemanticExecutor(executionBehavior),
            dispositions: new GeneratedKernel.DispositionResolver(),
            observer: generatedObserver);
        var projectedResult = await projected.ExecuteAsync(
            fixture.Scenario,
            new GeneratedKernel.ExecuteOptions(executionId, executionId, fixture.Input));

        Assert.Equal(handResult, projectedResult);
        Assert.Equal(
            handObserver.Observations.Select(Trace).ToArray(),
            generatedObserver.Observations.Select(Trace).ToArray());
    }

    private static string Trace(ExecutionStepObservation observation) => string.Join("|",
        observation.ExecutionId, observation.RootExecutionId, observation.ParentExecutionId ?? string.Empty,
        observation.ScenarioId, observation.StepId, observation.Sequence.ToString(), observation.Status,
        observation.ObservationType);

    private static string Trace(GeneratedKernel.ExecutionStepObservation observation) => string.Join("|",
        observation.ExecutionId, observation.RootExecutionId, observation.ParentExecutionId ?? string.Empty,
        observation.ScenarioId, observation.StepId, observation.Sequence.ToString(), observation.Status,
        observation.ObservationType);
}
