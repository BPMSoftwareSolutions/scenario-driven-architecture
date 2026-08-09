using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.Adapters.InMemory;

/// <summary>Resolves event authority exclusively from an authority-backed map.</summary>
public sealed class InMemoryExecutionAuthorityResolver : IExecutionAuthorityResolver
{
    private readonly IReadOnlyDictionary<string, ExecutionAuthority> _authorities;

    public InMemoryExecutionAuthorityResolver(IEnumerable<ExecutionAuthority> authorities)
    {
        ArgumentNullException.ThrowIfNull(authorities);
        _authorities = authorities.ToDictionary(
            authority => authority.ExecutionAuthorityId,
            StringComparer.Ordinal);
    }

    public ValueTask<ExecutionAuthority> ResolveAsync(
        ScenarioEvent scenarioEvent,
        CancellationToken cancellationToken = default)
    {
        ArgumentNullException.ThrowIfNull(scenarioEvent);
        cancellationToken.ThrowIfCancellationRequested();
        return _authorities.TryGetValue(scenarioEvent.ExecutionAuthorityId, out var authority)
            ? ValueTask.FromResult(authority)
            : ValueTask.FromException<ExecutionAuthority>(new KeyNotFoundException(
                $"Execution authority '{scenarioEvent.ExecutionAuthorityId}' is not registered."));
    }
}
