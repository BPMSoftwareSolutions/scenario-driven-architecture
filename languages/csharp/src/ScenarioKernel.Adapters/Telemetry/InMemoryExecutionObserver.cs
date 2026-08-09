using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.Telemetry;

/// <summary>Records kernel-created observations in emission order for local execution and proof.</summary>
public sealed class InMemoryExecutionObserver : IExecutionObserver
{
    private readonly object _gate = new();
    private readonly List<ExecutionStepObservation> _observations = [];

    public IReadOnlyList<ExecutionStepObservation> Observations
    {
        get
        {
            lock (_gate) return _observations.ToArray();
        }
    }

    public void Observe(ExecutionStepObservation observation)
    {
        ArgumentNullException.ThrowIfNull(observation);
        lock (_gate) _observations.Add(observation);
    }
}
