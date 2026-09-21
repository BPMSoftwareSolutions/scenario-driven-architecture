using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The pinned graph-dispatch policy host. Every dispatch decision comes from
/// the shared SEJ authority (admit-dispatch, plan-dispatch, reduce-completion,
/// admit-join); this adapter only supplies host facts (admitted execution
/// features, the declared host capacity ceilings, the graph declarations) and
/// returns the resolver's ruling. Refusals propagate as
/// <see cref="SemanticTransformationRefusalException"/> with the shared codes.
/// </summary>
public static class GraphDispatchPolicy
{
    // The C# host's single declared capacity fact. A host with different
    // physical capacity changes this constant, not the SEJ policy.
    public const int HostMaximumActiveBranches = 8;
    public const int HostMaximumInFlightEffects = 8;

    // The execution features this host admits. A declaration outside this list
    // never reaches a provider.
    public static readonly IReadOnlyList<string> AdmittedExecutionFeatures =
        ["declared-concurrent-dispatch.v1"];

    private static readonly Lazy<SemanticTransformationProgram> Program = new(() =>
    {
        byte[] Read(string name)
        {
            using var stream = typeof(GraphDispatchPolicy).Assembly.GetManifestResourceStream(name)
                ?? throw new InvalidOperationException($"GRAPH_DISPATCH_RESOURCE_MISSING: '{name}'");
            using var bytes = new MemoryStream();
            stream.CopyTo(bytes);
            return bytes.ToArray();
        }
        return SemanticTransformationProgram.Load(
            Read("Sej.GraphDispatch.Authority"),
            Read("Sej.GraphDispatch.Profile"),
            JsonNode.Parse(Read("Sej.GraphDispatch.Bundle"))!.AsObject());
    });

    public static bool AdmitsExecutionFeature(string feature) =>
        AdmittedExecutionFeatures.Contains(feature, StringComparer.Ordinal);

    public static JsonObject Admit(JsonArray dispatchAuthorities, JsonArray requiredExecutionFeatures) =>
        Program.Value.Execute("admit-dispatch", new JsonObject
        {
            ["requiredExecutionFeatures"] = requiredExecutionFeatures.DeepClone(),
            ["featureSupport"] = new JsonArray(AdmittedExecutionFeatures
                .Select(feature => (JsonNode)JsonValue.Create(feature)).ToArray()),
            ["hostCeilings"] = new JsonObject
            {
                ["maximumActiveBranches"] = HostMaximumActiveBranches,
                ["maximumInFlightEffects"] = HostMaximumInFlightEffects
            },
            ["dispatchAuthorities"] = dispatchAuthorities.DeepClone()
        })!.AsObject();

    public static JsonObject Plan(
        JsonObject dispatchAuthority,
        JsonArray ready,
        int activeCount,
        int availableBranchPermits,
        int availableEffectPermits,
        bool cancelled,
        bool deadlineExpired) =>
        Program.Value.Execute("plan-dispatch", new JsonObject
        {
            ["dispatchAuthority"] = dispatchAuthority.DeepClone(),
            ["ready"] = ready.DeepClone(),
            ["activeCount"] = activeCount,
            ["availableBranchPermits"] = availableBranchPermits,
            ["availableEffectPermits"] = availableEffectPermits,
            ["cancelled"] = cancelled,
            ["deadlineExpired"] = deadlineExpired
        })!.AsObject();

    public static JsonObject Reduce(
        JsonObject dispatchAuthority,
        JsonObject joinAuthority,
        JsonObject completion,
        JsonObject state) =>
        Program.Value.Execute("reduce-completion", new JsonObject
        {
            ["dispatchAuthority"] = dispatchAuthority.DeepClone(),
            ["joinAuthority"] = joinAuthority.DeepClone(),
            ["completion"] = completion.DeepClone(),
            ["state"] = state.DeepClone()
        })!.AsObject();

    public static JsonObject Join(JsonObject joinAuthority, JsonObject slots) =>
        Program.Value.Execute("admit-join", new JsonObject
        {
            ["joinAuthority"] = joinAuthority.DeepClone(),
            ["slots"] = slots.DeepClone()
        })!.AsObject();
}
