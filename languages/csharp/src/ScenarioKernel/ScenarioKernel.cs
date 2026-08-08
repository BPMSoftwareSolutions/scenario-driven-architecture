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
/// </summary>
public sealed class ScenarioKernel
{
    private readonly IContractValidator _contracts;
    private readonly IExecutionAuthorityResolver _authorityResolver;
    private readonly ISemanticExecutor _executor;
    private readonly IDispositionResolver _dispositions;

    public ScenarioKernel(
        IContractValidator contracts,
        IExecutionAuthorityResolver authorityResolver,
        ISemanticExecutor executor,
        IDispositionResolver dispositions)
    {
        _contracts = contracts;
        _authorityResolver = authorityResolver;
        _executor = executor;
        _dispositions = dispositions;
    }

    public async ValueTask<ScenarioExecution> ExecuteAsync(
        Scenario scenario,
        string executionId,
        string rootExecutionId,
        object? input,
        string? parentExecutionId = null,
        CancellationToken cancellationToken = default)
    {
        object? admittedInput;
        try
        {
            // admit-input
            admittedInput = await _contracts.AdmitAsync(scenario.Input.Contract, input, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (ContractAdmissionException)
        {
            return new ScenarioExecution(
                executionId, scenario.ScenarioId, rootExecutionId, input, scenario.Event,
                parentExecutionId, Outcome: null, Disposition: "rejected");
        }

        // resolve-event-authority
        var authority = await _authorityResolver.ResolveAsync(scenario.Event, cancellationToken);

        object? candidateOutcome;
        try
        {
            // execute-event-authority
            candidateOutcome = await _executor.ExecuteAsync(authority, admittedInput, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception)
        {
            return new ScenarioExecution(
                executionId, scenario.ScenarioId, rootExecutionId, admittedInput, scenario.Event,
                parentExecutionId, Outcome: null, Disposition: "failed");
        }

        object? admittedOutcome;
        try
        {
            // admit-outcome
            admittedOutcome = await _contracts.AdmitAsync(scenario.Outcome.Contract, candidateOutcome, cancellationToken);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (ContractAdmissionException)
        {
            return new ScenarioExecution(
                executionId, scenario.ScenarioId, rootExecutionId, admittedInput, scenario.Event,
                parentExecutionId, candidateOutcome, Disposition: "rejected");
        }

        // resolve-disposition
        var disposition = _dispositions.Resolve(scenario, admittedOutcome);

        return new ScenarioExecution(
            executionId, scenario.ScenarioId, rootExecutionId, admittedInput, scenario.Event,
            parentExecutionId, admittedOutcome, disposition);
    }
}
