using ScenarioKernel.Contracts;

namespace ScenarioKernel.Execution;

/// <summary>
/// Raised when a value does not satisfy a ContractReference. Translated to
/// the "rejected" disposition by the kernel — never a domain-specific
/// exception type, since the kernel has no domain to be specific about.
/// </summary>
public sealed class ContractAdmissionException : Exception
{
    public ContractAdmissionException(string message)
        : base(message) { }

    public ContractAdmissionException(string message, Exception innerException)
        : base(message, innerException) { }
}

/// <summary>
/// Embodies both admit-input and admit-outcome from the canonical execution
/// vector. Both steps are the same responsibility applied to a different
/// contract and value — validate/admit a runtime value against a declared
/// ContractReference — so one port serves both rather than two near-
/// identical interfaces.
/// </summary>
public interface IContractValidator
{
    ValueTask<object?> AdmitAsync(
        ContractReference contract,
        object? value,
        CancellationToken cancellationToken = default);
}
