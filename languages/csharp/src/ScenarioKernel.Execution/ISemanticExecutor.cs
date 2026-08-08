namespace ScenarioKernel.Execution;

/// <summary>
/// Embodies execute-event-authority from the canonical execution vector.
/// Consumes the resolved authority and the admitted input, produces a
/// candidate outcome that has not yet been admitted against the scenario's
/// outcome contract.
/// </summary>
public interface ISemanticExecutor
{
    ValueTask<object?> ExecuteAsync(
        ExecutionAuthority authority,
        object? admittedInput,
        CancellationToken cancellationToken = default);
}
