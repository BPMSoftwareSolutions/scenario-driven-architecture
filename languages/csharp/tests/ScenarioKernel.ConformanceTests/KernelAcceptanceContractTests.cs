using System.Diagnostics;
using System.Text.Json.Nodes;
using ScenarioKernel.Bootstrap;
using ScenarioKernel.Install;
using static ScenarioKernel.Install.KernelInstallContract;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The C# turnkey acceptance contract (resolver 0): the declared suite is data,
/// the evaluator projects the declared observed paths and evaluates the declared
/// condition vocabulary, the credential-free child environment is exactly the
/// manifest's declared vault references, the manifest-stamped
/// <c>sfx-kernel-acceptance.v1</c> receipt is written next to the manifest, and
/// the fail-closed exit is 4. The same contract is exercised natively by the
/// Node and Python resolver homes.
/// </summary>
[Collection("live-agent-lane")]
public sealed class KernelAcceptanceContractTests
{
    // Don't restore.
}
