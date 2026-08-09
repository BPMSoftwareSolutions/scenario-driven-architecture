using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.InMemory;

/// <summary>An admitted physical execution point used by authority resolver entries.</summary>
public interface IExecutionHandler
{
    ValueTask<object?> InvokeAsync(
        object? admittedInput,
        CancellationToken cancellationToken = default);
}

/// <summary>Invokes the already-resolved platform handler without scenario routing decisions.</summary>
public sealed class InMemorySemanticExecutor : ISemanticExecutor
{
    public ValueTask<object?> ExecuteAsync(
        ExecutionAuthority authority,
        object? admittedInput,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(authority);
        cancellationToken.ThrowIfCancellationRequested();
        return authority.Handler is IExecutionHandler handler
            ? handler.InvokeAsync(admittedInput, cancellationToken)
            : ValueTask.FromException<object?>(new InvalidOperationException(
                $"Authority '{authority.ExecutionAuthorityId}' does not resolve to an admitted IExecutionHandler."));
    }
}

/// <summary>Identity execution primitive useful for local projection and conformance.</summary>
public sealed class PassthroughExecutionHandler : IExecutionHandler
{
    public ValueTask<object?> InvokeAsync(
        object? admittedInput,
        CancellationToken cancellationToken = default)
    {
        cancellationToken.ThrowIfCancellationRequested();
        return ValueTask.FromResult(admittedInput);
    }
}
