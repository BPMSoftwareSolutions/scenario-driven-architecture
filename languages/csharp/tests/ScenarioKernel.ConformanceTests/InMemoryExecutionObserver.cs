using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Records every observation emitted by a ScenarioKernel run, in emission
/// order, for tests to inspect — the same shape a real telemetry sink
/// would receive, just held in memory instead of written anywhere.
/// </summary>
public sealed class InMemoryExecutionObserver : IExecutionObserver
{
    public List<ExecutionStepObservation> Observations { get; } = new();

    public void Observe(ExecutionStepObservation observation) => Observations.Add(observation);
}
