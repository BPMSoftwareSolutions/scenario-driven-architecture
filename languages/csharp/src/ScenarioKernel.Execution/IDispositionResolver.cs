using ScenarioKernel.Contracts;

namespace ScenarioKernel.Execution;

/// <summary>
/// Embodies the happy-path half of resolve-disposition: given an admitted
/// outcome, is this execution "completed" (a transition may follow, at a
/// capability-orchestration layer this project doesn't own yet) or
/// "terminated" (scenario.Outcome.Terminal). The other two canonical
/// dispositions — "rejected" (admission failure) and "failed" (execution
/// failure) — aren't resolution decisions; they're the direct result of
/// IContractValidator/ISemanticExecutor throwing, handled in
/// ScenarioKernel itself rather than through this port.
/// </summary>
public interface IDispositionResolver
{
    string Resolve(Scenario scenario, object? admittedOutcome);
}
