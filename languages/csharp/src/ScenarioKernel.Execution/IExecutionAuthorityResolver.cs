using ScenarioKernel.Contracts;

namespace ScenarioKernel.Execution;

/// <summary>
/// The resolved target of a ScenarioEvent's executionAuthorityId. Handler is
/// intentionally untyped — the kernel does not know what shape a resolved
/// authority takes; only an adapter implementation does.
/// </summary>
public sealed record ExecutionAuthority(string ExecutionAuthorityId, object Handler);

/// <summary>
/// Embodies resolve-event-authority from the canonical execution vector.
/// </summary>
public interface IExecutionAuthorityResolver
{
    ValueTask<ExecutionAuthority> ResolveAsync(
        ScenarioEvent scenarioEvent,
        CancellationToken cancellationToken = default);
}
