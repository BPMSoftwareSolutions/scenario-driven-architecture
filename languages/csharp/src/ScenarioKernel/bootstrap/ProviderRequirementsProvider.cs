using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// The kernel's built-in provider-requirements port,
/// <c>sda-kernel-provider-requirements.v1</c> (provider requirements Q1): what a
/// capability's plan binds, answered before anything executes it. The named
/// capability compiles through the declared graph runner on the carrier's own
/// session, generation and pin, and stops at the compiled plan as the
/// compile-only verb does, so no cell runs and no effect happens. Its overlay is
/// realized with the rules a delivery realizes it with: the runner's execution
/// configuration, read and not invoked, and the registry's rules (D15). Each
/// bound profile's languages are the ones its declared entries name, the
/// execution configuration's and the registry's alike.
/// </summary>
public static class ProviderRequirementsProvider
{
    private const string CompiledPlanMember = "canonicalGraph";

    public static GraphProvider CreateProviderRequirementsProvider(CarrierContext? carrier) =>
        async (input, context, cancellationToken) =>
        {
            if (carrier is null) throw new InvalidOperationException("PROVIDER_REQUIREMENTS_NOT_BOUND");
            DeliveryContracts.AdmitProviderRequirementsRequest(carrier.SdaRoot, input);
            return new GraphProviderOutcome(await RequirementsAsync(carrier, input!.AsObject(), cancellationToken));
        };

    public static async Task<JsonObject> RequirementsAsync(
        CarrierContext carrier, JsonObject request, CancellationToken cancellationToken)
    {
        var capabilityId = request["capabilityId"]!.GetValue<string>();
        var namespaceId = request["namespaceId"]?.GetValue<string>();
        var delivery = await DeliveryRead.ReadExecutionDeliveryAsync(carrier.DataAccess, cancellationToken);
        var target = carrier.DeliveryTarget ?? delivery["defaultTarget"]?.GetValue<string>();
        var selection = new JsonObject { ["capabilityId"] = capabilityId };
        if (target is not null) selection["target"] = target;
        if (namespaceId is not null) selection["namespaceId"] = namespaceId;
        var bundle = await AuthorityRead.ReadAuthorityAsync(
            carrier.DataAccess, selection, retainObjects: false, documents: false,
            mechanics: carrier.Mechanics, cancellationToken: cancellationToken);
        if ((bundle.Authority["recordsets"] as JsonArray)?[0] is not JsonArray { Count: > 0 })
            throw new InvalidOperationException("CAPABILITY_NOT_FOUND");
        var graphSource = (JsonObject)bundle.GraphSource.DeepClone();
        graphSource["input"] = null;
        // The compile-only stop: the carrier returns the state once it holds the
        // compiled plan, so no later operation runs.
        var compiling = new CarrierContext
        {
            SdaRoot = carrier.SdaRoot,
            DataAccess = carrier.DataAccess,
            DeliveryTarget = target,
            Host = carrier.Host,
            Mechanics = bundle.Mechanics,
            ReadQuery = carrier.ReadQuery,
            SessionEvidence = carrier.SessionEvidence,
            CredentialStoreRealizationId = carrier.CredentialStoreRealizationId,
            VaultLocatorBindings = carrier.VaultLocatorBindings,
            ProviderAuthorityPath = carrier.ProviderAuthorityPath,
            InvocationChain = carrier.InvocationChain,
            StopWhen = state => state is JsonObject compiledState && compiledState[CompiledPlanMember] is JsonObject
        };
        var compiled = await DeclaredOperationCarrier.ExecuteDeclaredCapabilityAsync(
            DeclaredOperationCarrier.DeclaredGraphRunner, graphSource, compiling, cancellationToken: cancellationToken) as JsonObject;
        if (compiled?[CompiledPlanMember] is not JsonObject graph
            || compiled["canonicalGraphDigest"]?.GetValue<string>() is not { Length: > 0 } digest)
            throw new InvalidOperationException("CAPABILITY_PLAN_NOT_COMPILED");
        var configuration = await DeclaredOperationCarrier.ReadExecutionConfigurationAsync(
            DeclaredOperationCarrier.DeclaredGraphRunner, compiling, cancellationToken) ?? new JsonObject();
        var registry = MechanicRegistry.Read(carrier.SdaRoot, carrier.ProviderAuthorityPath);
        var realization = new JsonObject();
        if (registry["overlayBindings"] is JsonArray registryRules) realization["declaredOverlayBindings"] = registryRules.DeepClone();
        var overlay = SemanticExecutionGraphExecutionProvider.RealizeOverlay(graph, digest, configuration, realization)
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");

        var bindings = new JsonArray();
        var profiles = new SortedSet<string>(StringComparer.Ordinal);
        foreach (var binding in (overlay["providerBindings"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            var profileId = binding["providerProfileId"]!.GetValue<string>();
            profiles.Add(profileId);
            bindings.Add(new JsonObject
            {
                ["slotId"] = binding["slotId"]?.DeepClone(),
                ["cellId"] = binding["cellId"]?.DeepClone(),
                ["mechanicId"] = binding["mechanicId"]?.DeepClone(),
                ["providerProfileId"] = profileId
            });
        }
        var declared = new List<JsonObject>();
        if (configuration["providers"] is JsonArray configured) declared.AddRange(configured.OfType<JsonObject>());
        if (registry["declaredProviders"] is JsonArray registryDeclared) declared.AddRange(registryDeclared.OfType<JsonObject>());
        var kernelProvided = new HashSet<string>(
            (registry["schedulerProviders"] as JsonArray)?.OfType<JsonObject>()
                .Select(entry => entry["providerProfileId"]?.GetValue<string>() ?? string.Empty) ?? [],
            StringComparer.Ordinal);
        var providers = new JsonArray();
        foreach (var profileId in profiles)
        {
            var languages = new SortedSet<string>(StringComparer.Ordinal);
            foreach (var entry in declared)
                if (entry["providerProfileId"]?.GetValue<string>() == profileId
                    && entry["language"] is JsonValue language && language.TryGetValue<string>(out var name) && name.Length > 0)
                    languages.Add(name);
            providers.Add(new JsonObject
            {
                ["providerProfileId"] = profileId,
                ["languages"] = new JsonArray(languages.Select(name => (JsonNode?)JsonValue.Create(name)).ToArray()),
                ["kernelProvided"] = kernelProvided.Contains(profileId)
            });
        }
        return new JsonObject
        {
            ["capabilityId"] = capabilityId,
            ["canonicalGraphDigest"] = digest,
            ["bindings"] = bindings,
            ["providers"] = providers
        };
    }
}
