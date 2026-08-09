namespace ScenarioKernel.Execution;

/// <summary>
/// Runtime testimony for one canonical execution-vector step — see
/// kernel/schemas/scenario-execution-observation.schema.json. The kernel
/// constructs and emits these itself as it performs each step; nothing
/// upstream of IExecutionObserver.Observe ever hand-assembles one.
/// </summary>
public sealed record ExecutionStepObservation(
    string ExecutionId,
    string RootExecutionId,
    string? ParentExecutionId,
    string ScenarioId,
    string StepId,
    int Sequence,
    string Status,
    string ObservedAt,
    string ObservationType = "scenario-execution-observation.v1");

/// <summary>
/// Embodies execution testimony for every canonical execution-vector step
/// (see governance rules K011-K013). A no-op IExecutionObserver is a
/// legitimate implementation choice for a consumer that doesn't want
/// telemetry recorded anywhere — but the kernel always calls it, so the
/// choice to discard testimony is explicit at the adapter, never a gap in
/// the kernel body.
/// </summary>
public interface IExecutionObserver
{
    void Observe(ExecutionStepObservation observation);
}
