using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// resolve-event-authority is exercised for real in every fixture — none of
/// the five vectors prescribes a resolution failure (see
/// conformance/corpus/execution/README.md, RESOLUTION_FAILURE_DISPOSITION_UNSPECIFIED),
/// so this test double always succeeds, wrapping the declared
/// executionAuthorityId as the resolved handle.
/// </summary>
public sealed class PassthroughExecutionAuthorityResolver : IExecutionAuthorityResolver
{
    public ValueTask<ExecutionAuthority> ResolveAsync(
        ScenarioEvent scenarioEvent,
        CancellationToken cancellationToken = default) =>
        ValueTask.FromResult(new ExecutionAuthority(scenarioEvent.ExecutionAuthorityId, scenarioEvent));
}
