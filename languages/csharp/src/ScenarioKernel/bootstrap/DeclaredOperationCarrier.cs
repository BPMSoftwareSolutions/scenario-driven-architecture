using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

public sealed class CarrierContext
{
    public required string SdaRoot { get; init; }
    public required DataAccess DataAccess { get; init; }
    public string? DeliveryTarget { get; set; }
    public Action<JsonNode?, JsonObject, JsonObject?>? OnState { get; set; }
    public KernelHostBindings Host { get; init; } = KernelHostBindings.Empty;
    public IReadOnlyDictionary<string, GraphProvider>? Providers { get; set; }
    public JsonObject? Mechanics { get; set; }
    public Dictionary<string, AuthorityBundle> Declarations { get; } = new(StringComparer.Ordinal);
    /// <summary>
    /// A stopping point: after a declared operation whose resulting state satisfies it, the
    /// carrier returns that state and runs no later operation. The stop is declared by the
    /// operation row (`stopWhen.stateMember`, sda-kernel-command-operations.v1); the compile-only
    /// verb stops at the compiled plan this way.
    /// </summary>
    public Func<JsonNode?, bool>? StopWhen { get; set; }
}

/// <summary>
/// The kernel carrier's declared-operation resolver. Execute a capability's
/// declared execution authority as a sequence of declared operations: a
/// platform mechanic transforms the running state, and a composed Scenario
/// runs its own declared operations with that state. State is threaded exactly
/// as the declared authority orders it. A Port binding that names an estate
/// provider module is refused: the estate is not a resolver (G7).
/// </summary>
public static class DeclaredOperationCarrier
{
    public static JsonObject? ReadRootAuthority(AuthorityBundle bundle, string scenarioId) =>
        (bundle.GraphSource["executionAuthorities"] as JsonArray)?
            .OfType<JsonObject>()
            .FirstOrDefault(authority => authority["owningScenarioId"]?.GetValue<string>() == scenarioId);

    public static JsonObject? ReadEstatePortBinding(AuthorityBundle bundle, string portId) =>
        (bundle.GraphSource["interfaceAuthority"]?["portBindings"] as JsonArray)?
            .OfType<JsonObject>()
            .FirstOrDefault(binding => binding["portId"]?.GetValue<string>() == portId);

    public static string? OwnerOfScenario(AuthorityBundle bundle, string scenarioId) =>
        (bundle.Closure["recordsets"] as JsonArray)?
            .OfType<JsonArray>().FirstOrDefault()?
            .OfType<JsonObject>()
            .FirstOrDefault(record => record["downstream_scenario_id"]?.GetValue<string>() == scenarioId)?
            ["owning_capability_id"]?.GetValue<string>();

    public static async Task<JsonNode?> ExecuteDeclaredCapabilityAsync(
        string capabilityId,
        JsonNode? state,
        CarrierContext context,
        string? namespaceId = null,
        string? scenarioId = null,
        IReadOnlyList<string>? ancestry = null,
        CancellationToken cancellationToken = default)
    {
        var selection = new JsonObject { ["capabilityId"] = capabilityId };
        if (context.DeliveryTarget is not null) selection["target"] = context.DeliveryTarget;
        if (namespaceId is not null) selection["namespaceId"] = namespaceId;
        if (scenarioId is not null) selection["scenarioId"] = scenarioId;
        var key = selection.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = false });
        if (!context.Declarations.TryGetValue(key, out var bundle))
        {
            bundle = await AuthorityRead.ReadAuthorityAsync(
                context.DataAccess,
                selection,
                retainObjects: false,
                documents: false,
                mechanics: context.Mechanics,
                cancellationToken: cancellationToken);
            context.Mechanics = bundle.Mechanics;
            context.Declarations[key] = bundle;
        }
        var selected = (bundle.Authority["recordsets"] as JsonArray)?[0]?[0]?["scenario_id"]?.GetValue<string>();
        var authority = ReadRootAuthority(bundle, selected ?? string.Empty)
            ?? throw new InvalidOperationException("ESTATE_AUTHORITY_NOT_RESOLVED:" + capabilityId);
        context.Providers ??= MechanicRegistry.ResolveSchedulerProviders(context.SdaRoot, context.Host);
        var providers = context.Providers;
        var current = state;
        foreach (var operation in (authority["operations"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            var kind = operation["kind"]?.GetValue<string>();
            if (kind == "invoke-port")
            {
                using var portSpan = CommandTimeline.Begin("declared-port:" + operation["portId"]?.GetValue<string>());
                var binding = ReadEstatePortBinding(bundle, operation["portId"]?.GetValue<string>() ?? string.Empty)
                    ?? throw new InvalidOperationException("ESTATE_PORT_BINDING_NOT_RESOLVED:" + operation["portId"]?.GetValue<string>());
                var configuration = binding["configuration"] as JsonObject ?? new JsonObject();
                if (configuration["estateProvider"] is JsonObject estate
                    && estate["module"]?.GetValue<string>() is not null
                    && estate["export"]?.GetValue<string>() is not null)
                    throw new InvalidOperationException(
                        "ESTATE_PROVIDER_NOT_PERMITTED:" + capabilityId + ":" + operation["portId"]?.GetValue<string>());
                // Declared vault locators resolve here, once, before any provider
                // sees the configuration; mirrors the Node carrier seam.
                var resolvedConfiguration = CredentialRealization.ResolveCredentialVaultLocators(configuration);
                var resolvedBinding = ReferenceEquals(resolvedConfiguration, configuration)
                    ? binding
                    : (JsonObject)binding.DeepClone();
                if (!ReferenceEquals(resolvedConfiguration, configuration))
                    resolvedBinding["configuration"] = resolvedConfiguration;
                var mechanic = MechanicRegistry.ResolvePlatformMechanic(resolvedBinding, context.SdaRoot, providers, context.Host)
                    ?? throw new InvalidOperationException(
                        "PLATFORM_MECHANIC_NOT_DECLARED:" + capabilityId + ":" + operation["portId"]?.GetValue<string>());
                var portContext = new JsonObject { ["sdaRoot"] = context.SdaRoot };
                current = await mechanic(resolvedConfiguration, current, portContext);
                try { context.OnState?.Invoke(current, operation, binding); } catch { /* observation is not execution authority */ }
                if (context.StopWhen?.Invoke(current) == true) return current;
            }
            else if (kind == "invoke-scenario")
            {
                var nestedId = operation["scenarioId"]?.GetValue<string>()
                    ?? throw new InvalidOperationException("ESTATE_OPERATION_NOT_SUPPORTED:invoke-scenario");
                var owner = OwnerOfScenario(bundle, nestedId)
                    ?? throw new InvalidOperationException("ESTATE_TARGET_CAPABILITY_NOT_RESOLVED:" + nestedId);
                var ancestryKey = owner + ":" + nestedId;
                var chain = ancestry ?? [];
                if (chain.Contains(ancestryKey, StringComparer.Ordinal))
                    throw new InvalidOperationException("ESTATE_COMPOSITION_CYCLE:" + ancestryKey);
                current = await ExecuteDeclaredCapabilityAsync(
                    owner, current, context, scenarioId: nestedId,
                    ancestry: [.. chain, ancestryKey], cancellationToken: cancellationToken);
            }
            else
            {
                throw new InvalidOperationException("ESTATE_OPERATION_NOT_SUPPORTED:" + kind);
            }
        }
        return current;
    }
}
