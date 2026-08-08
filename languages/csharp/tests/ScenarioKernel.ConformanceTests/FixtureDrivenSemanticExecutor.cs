using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Test double for execute-event-authority, configured per fixture. Real
/// domain execution mechanisms don't exist yet (that's
/// languages/csharp/src/ScenarioKernel.Adapters/, not built), so this is
/// driven entirely by the fixture's prescribed behavior, never invented.
/// </summary>
public sealed class FixtureDrivenSemanticExecutor : ISemanticExecutor
{
    private readonly ExecutionBehavior _behavior;

    public FixtureDrivenSemanticExecutor(ExecutionBehavior behavior)
    {
        _behavior = behavior;
    }

    public ValueTask<object?> ExecuteAsync(
        ExecutionAuthority authority,
        object? admittedInput,
        CancellationToken cancellationToken = default) =>
        _behavior.Outcome switch
        {
            "succeed" => ValueTask.FromResult<object?>(_behavior.CandidateOutcome),
            "throw" => throw new InvalidOperationException("Fixture-prescribed execution failure."),
            _ => throw new InvalidOperationException($"Unknown execution outcome '{_behavior.Outcome}'.")
        };
}
