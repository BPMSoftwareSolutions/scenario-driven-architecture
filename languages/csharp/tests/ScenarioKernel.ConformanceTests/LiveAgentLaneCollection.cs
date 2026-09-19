namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The live agent-lane invocations (the governed model exchange) are serialized:
/// the installed-kernel acceptance runs the same lane, and two concurrent model
/// exchanges push either delivery past its bound. Tests in this collection run
/// without any other collection in parallel.
/// </summary>
[CollectionDefinition("live-agent-lane", DisableParallelization = true)]
public sealed class LiveAgentLaneCollection
{
}
