using ScenarioKernel.Contracts;
using ScenarioKernel.Execution;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// Test double for the one adapter-variable step the vector calls twice
/// (admit-input, then admit-outcome). Configured with the fixture's
/// prescribed behaviors in call order and dequeues one per call — never
/// invents behavior independently of the fixture, since a real
/// IContractValidator implementation (JSON Schema or otherwise) doesn't
/// exist yet.
/// </summary>
public sealed class FixtureDrivenContractValidator : IContractValidator
{
    private readonly Queue<AdmissionBehavior> _behaviors;

    public FixtureDrivenContractValidator(IEnumerable<AdmissionBehavior> behaviors)
    {
        _behaviors = new Queue<AdmissionBehavior>(behaviors);
    }

    public ValueTask<object?> AdmitAsync(
        ContractReference contract,
        object? value,
        CancellationToken cancellationToken = default)
    {
        if (_behaviors.Count == 0)
        {
            throw new InvalidOperationException(
                "FixtureDrivenContractValidator received more admission calls than the fixture prescribed.");
        }

        var behavior = _behaviors.Dequeue();
        return behavior.Outcome switch
        {
            "admit" => ValueTask.FromResult<object?>(behavior.AdmittedValue),
            "reject" => throw new ContractAdmissionException(
                $"Fixture-prescribed rejection for contract '{contract.ContractId}'."),
            _ => throw new InvalidOperationException($"Unknown admission outcome '{behavior.Outcome}'.")
        };
    }
}
