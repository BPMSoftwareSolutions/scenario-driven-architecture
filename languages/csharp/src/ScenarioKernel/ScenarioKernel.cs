using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel;

/// <summary>
/// The canonical execution vector, mechanically:
/// admit-input -> resolve-event-authority -> execute-event-authority ->
/// admit-outcome -> resolve-disposition.
/// See kernel/contracts/execution/scenario-kernel-execution-vector.json.
///
/// No domain routing, no provider logic, no child-scenario hardcoding —
/// every decision that isn't purely structural is delegated to one of the
/// four ports. The four disposition literals below ("completed",
/// "terminated", "rejected", "failed") are canonical kernel vocabulary from
/// scenario-execution.schema.json's own closed enum, not invented domain
/// authority — the same category as "narrowing"/"termination" on
/// ScenarioTransition.SemanticProgress.
///
/// Each step, on completing or on the failure that ends the run early,
/// emits exactly one scenario-execution-observation.v1 via the injected
/// IExecutionObserver — see kernel/schemas/scenario-execution-observation.schema.json
/// and governance rules K011-K013. This is execution testimony, not
/// application logging: the kernel emits it unconditionally, so no
/// consumer can produce a conforming execution without also producing its
/// telemetry.
/// </summary>
public sealed class ScenarioKernel
{
    private readonly IContractValidator _contracts;
    private readonly IExecutionAuthorityResolver _authorityResolver;
    private readonly ISemanticExecutor _executor;
    private readonly IDispositionResolver _dispositions;
    private readonly IExecutionObserver _observer;
    private readonly Func<DateTimeOffset>? _wallClock;

    public ScenarioKernel(
        IContractValidator contracts,
        IExecutionAuthorityResolver authorityResolver,
        ISemanticExecutor executor,
        IDispositionResolver dispositions,
        IExecutionObserver observer,
        Func<DateTimeOffset>? wallClock = null)
    {
        _contracts = contracts;
        _authorityResolver = authorityResolver;
        _executor = executor;
        _dispositions = dispositions;
        _observer = observer;
        _wallClock = wallClock;
    }

    public async ValueTask<ScenarioExecution> ExecuteAsync(
        Scenario scenario,
        string executionId,
        string rootExecutionId,
        object? input,
        string? parentExecutionId = null,
        CancellationToken cancellationToken = default)
    {
        void Observe(string stepId, int sequence, string status) =>
            _observer.Observe(new ExecutionStepObservation(
                ExecutionId: executionId,
                RootExecutionId: rootExecutionId,
                ParentExecutionId: parentExecutionId,
                ScenarioId: scenario.ScenarioId,
                StepId: stepId,
                Sequence: sequence,
                Status: status,
                ObservedAt: _wallClock is null
                    ? DateTime.UtcNow.ToString("o")
                    : _wallClock().UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", System.Globalization.CultureInfo.InvariantCulture)));

        object? admittedInput;
        try
        {
            // admit-input
            admittedInput = await _contracts.AdmitAsync(scenario.Input.Contract, input, cancellationToken);
            Observe("admit-input", 0, "observed");
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (ContractAdmissionException)
        {
            Observe("admit-input", 0, "admission-rejected");
            return new ScenarioExecution(
                executionId, scenario.ScenarioId, rootExecutionId, input, scenario.Event,
                parentExecutionId, Outcome: null, Disposition: "rejected");
        }

        // resolve-event-authority
        var authority = await _authorityResolver.ResolveAsync(scenario.Event, cancellationToken);
        Observe("resolve-event-authority", 1, "observed");

        object? candidateOutcome;
        try
        {
            // execute-event-authority
            candidateOutcome = await _executor.ExecuteAsync(authority, admittedInput, cancellationToken);
            Observe("execute-event-authority", 2, "observed");
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception)
        {
            Observe("execute-event-authority", 2, "execution-failed");
            return new ScenarioExecution(
                executionId, scenario.ScenarioId, rootExecutionId, admittedInput, scenario.Event,
                parentExecutionId, Outcome: null, Disposition: "failed");
        }

        object? admittedOutcome;
        try
        {
            // admit-outcome
            admittedOutcome = await _contracts.AdmitAsync(scenario.Outcome.Contract, candidateOutcome, cancellationToken);
            Observe("admit-outcome", 3, "observed");
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (ContractAdmissionException)
        {
            Observe("admit-outcome", 3, "admission-rejected");
            return new ScenarioExecution(
                executionId, scenario.ScenarioId, rootExecutionId, admittedInput, scenario.Event,
                parentExecutionId, candidateOutcome, Disposition: "rejected");
        }

        // resolve-disposition
        var disposition = _dispositions.Resolve(scenario, admittedOutcome);
        Observe("resolve-disposition", 4, "observed");

        return new ScenarioExecution(
            executionId, scenario.ScenarioId, rootExecutionId, admittedInput, scenario.Event,
            parentExecutionId, admittedOutcome, disposition);
    }
}
