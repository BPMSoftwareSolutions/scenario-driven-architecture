using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel;

/// <summary>
/// The canonical disposition resolution: purely mechanical, driven by
/// Scenario.Outcome.Terminal. Unlike IContractValidator, IExecutionAuthorityResolver,
/// or ISemanticExecutor — where the mechanism legitimately varies by adapter
/// (JSON Schema vs. something else, DI lookup vs. a registry, in-process vs.
/// remote dispatch) — there is exactly one correct answer here with no
/// infrastructure dependency, so it lives in the kernel itself rather than
/// being left for an adapter to supply.
/// </summary>
public sealed class DispositionResolver : IDispositionResolver
{
    public string Resolve(Scenario scenario, object? admittedOutcome) =>
        scenario.Outcome.Terminal ? "terminated" : "completed";
}
