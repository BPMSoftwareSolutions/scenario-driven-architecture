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
    /// The capabilities already being invoked through the declared
    /// request-named seam in this invocation's ancestry. A target that names a
    /// capability already on the chain is a composition cycle and is refused,
    /// exactly as the composed-scenario ancestry refuses one.
    /// </summary>
    public IReadOnlyList<string> InvocationChain { get; init; } = [];
    /// <summary>
    /// The invocation's pinned read session, its evidence counters and the
    /// boot's declared credential-store realization. A request-named nested
    /// invocation reuses these seams so it resolves and executes its target
    /// through the same entry path a direct invocation uses: one pinned read
    /// session, one governed effect context, one realized credential store. A
    /// carrier that declares none (a reader or a fixture carrier) keeps the
    /// declared-operations route.
    /// </summary>
    public IReadSession? ReadQuery { get; set; }
    public ReadSessionEvidence? SessionEvidence { get; set; }
    public string? CredentialStoreRealizationId { get; set; }
    public IReadOnlyDictionary<string, string>? VaultLocatorBindings { get; set; }
    /// <summary>The host/estate-owned provider authority merged into the resolver.</summary>
    public string? ProviderAuthorityPath { get; set; }
    /// <summary>
    /// The parent invocation's raw observation callback. A request-named
    /// nested invocation publishes its admitted child identity through it and
    /// forwards it into the child boot, so the child's graph, testimony and
    /// provider shapes ride the same run. A carrier that declares none (a
    /// reader or a fixture carrier) publishes nothing.
    /// </summary>
    public Action<JsonObject>? OnObservation { get; init; }
    /// <summary>
    /// The parent invocation's admitted testimony sink. A nested invocation
    /// forwards it so the child's cell and edge testimony are filtered and
    /// emitted exactly as the parent's are.
    /// </summary>
    public Action<JsonObject>? OnTestimony { get; init; }
    /// <summary>
    /// The invocation identity this carrier's graph execution uses instead of
    /// the scheduler's <c>execution:&lt;graphId&gt;</c> default. A nested
    /// admission mints it as <c>nested:&lt;invokingCellExecutionId&gt;</c>; a
    /// direct invocation leaves it unset.
    /// </summary>
    public string? RootExecutionId { get; init; }
    /// <summary>
    /// A stopping point: after a declared operation whose resulting state satisfies it, the
    /// carrier returns that state and runs no later operation. The stop is declared by the
    /// operation row (`stopWhen.stateMember`, sda-kernel-command-operations.v1); the compile-only
    /// verb stops at the compiled plan this way.
    /// </summary>
    public Func<JsonNode?, bool>? StopWhen { get; set; }
    /// <summary>
    /// The verified trusted invocation context this invocation ran under, when
    /// its request carried one. A request-named nested invocation narrows it
    /// into the child's inherited context reference; a carrier that verified
    /// nothing (a reader or fixture carrier) carries none.
    /// </summary>
    public JsonObject? TrustedContext { get; set; }
    /// <summary>
    /// The bounded allow decision the trusted context produced, bound to the
    /// framing the invocation boot resolved. The nested invocation narrows only
    /// from an allow decision; a carrier that carries no context carries none.
    /// </summary>
    public JsonObject? TrustedDecision { get; set; }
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

    /// <summary>
    /// The capability that compiles and runs a delivered capability's graph
    /// source: every delivery runs through it, and so does a capability bound
    /// at the declared-read port (D13).
    /// </summary>
    public const string DeclaredGraphRunner = "run-declared-graph";

    /// <summary>
    /// The execution configuration a capability's declared operations carry: the
    /// configuration of the first port binding that declares overlayBindings,
    /// read from its declarations and never invoked. It is the configuration a
    /// delivery realizes its plan with (provider requirements Q1).
    /// </summary>
    public static async Task<JsonObject?> ReadExecutionConfigurationAsync(
        string capabilityId, CarrierContext context, CancellationToken cancellationToken = default)
    {
        var selection = new JsonObject { ["capabilityId"] = capabilityId };
        if (context.DeliveryTarget is not null) selection["target"] = context.DeliveryTarget;
        var key = selection.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = false });
        if (!context.Declarations.TryGetValue(key, out var bundle))
        {
            bundle = await AuthorityRead.ReadAuthorityAsync(
                context.DataAccess, selection, retainObjects: false, documents: false,
                mechanics: context.Mechanics, cancellationToken: cancellationToken);
            context.Declarations[key] = bundle;
        }
        var selected = (bundle.Authority["recordsets"] as JsonArray)?[0]?[0]?["scenario_id"]?.GetValue<string>();
        var authority = ReadRootAuthority(bundle, selected ?? string.Empty)
            ?? throw new InvalidOperationException("ESTATE_AUTHORITY_NOT_RESOLVED:" + capabilityId);
        foreach (var operation in (authority["operations"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            if (operation["kind"]?.GetValue<string>() != "invoke-port") continue;
            if (ReadEstatePortBinding(bundle, operation["portId"]?.GetValue<string>() ?? string.Empty)?["configuration"]
                    is JsonObject configuration && configuration["overlayBindings"] is JsonArray)
                return (JsonObject)configuration.DeepClone();
        }
        return null;
    }

    /// <summary>
    /// A capability whose authority the caller carries as data (declared-read
    /// port rule D13: a configured capability's runner): assembled from its
    /// graph source under the selection a read of it would use, and never read.
    /// Its root is the source's rootScenarioId; it carries no closure, so it
    /// composes no other scenario.
    /// </summary>
    public static void CarryAuthority(CarrierContext context, string capabilityId, JsonObject graphSource)
    {
        var selection = new JsonObject { ["capabilityId"] = capabilityId };
        if (context.DeliveryTarget is not null) selection["target"] = context.DeliveryTarget;
        var key = selection.ToJsonString(new System.Text.Json.JsonSerializerOptions { WriteIndented = false });
        var root = new JsonObject { ["capability_id"] = capabilityId, ["scenario_id"] = graphSource["rootScenarioId"]?.DeepClone() };
        context.Declarations[key] = new AuthorityBundle(
            (JsonObject)selection.DeepClone(),
            new JsonObject { ["recordsets"] = new JsonArray(new JsonArray(root)) },
            new JsonObject { ["recordsets"] = new JsonArray(new JsonArray()) },
            null,
            new JsonObject(),
            graphSource);
    }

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
        context.Providers ??= MechanicRegistry.ResolveSchedulerProviders(
            context.SdaRoot, context.Host, context, context.ProviderAuthorityPath);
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
                // sees the configuration; mirrors the Node carrier seam. A
                // declared transformation reference resolves the same way: the
                // expression lives in the capability's own graph source, and a
                // provider that consumes expressions never reads a repository
                // path.
                var resolvedConfiguration = CredentialRealization.ResolveCredentialVaultLocators(configuration, context.VaultLocatorBindings);
                resolvedConfiguration = ResolveDeclaredTransformation(resolvedConfiguration, bundle);
                var resolvedBinding = ReferenceEquals(resolvedConfiguration, configuration)
                    ? binding
                    : (JsonObject)binding.DeepClone();
                if (!ReferenceEquals(resolvedConfiguration, configuration))
                    resolvedBinding["configuration"] = resolvedConfiguration;
                var mechanic = MechanicRegistry.ResolvePlatformMechanic(
                    resolvedBinding, context.SdaRoot, providers, context.Host, carrier: context,
                    providerAuthorityPath: context.ProviderAuthorityPath)
                    ?? throw new InvalidOperationException(
                        "PLATFORM_MECHANIC_NOT_DECLARED:" + capabilityId + ":" + operation["portId"]?.GetValue<string>());
                var portContext = new JsonObject { ["sdaRoot"] = context.SdaRoot };
                if (context.RootExecutionId is not null) portContext["rootExecutionId"] = context.RootExecutionId;
                // The registry's overlay rules and declared providers, the
                // built-in registry's and the host's provider authority's,
                // reach every port; a graph runner realizes its plan with them
                // alongside its own (declared-read port rule D15).
                var registry = MechanicRegistry.Read(context.SdaRoot, context.ProviderAuthorityPath);
                if (registry["overlayBindings"] is JsonArray registryRules) portContext["declaredOverlayBindings"] = registryRules.DeepClone();
                if (registry["declaredProviders"] is JsonArray registryProviders) portContext["declaredProviders"] = registryProviders.DeepClone();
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

    /// <summary>
    /// A declared Port configuration that names a transformation by reference
    /// carries no expression of its own; the expression is declared in the
    /// capability's graph source under the same id. The carrier resolves the
    /// reference before any provider sees the configuration, so a provider for
    /// the authority-transformation mechanic stays a generic expression
    /// evaluator and never reads a repository path.
    /// </summary>
    private static JsonObject ResolveDeclaredTransformation(JsonObject configuration, AuthorityBundle bundle)
    {
        if (configuration["expression"] is not null) return configuration;
        var transformationId = configuration["transformationId"]?.GetValue<string>();
        if (string.IsNullOrEmpty(transformationId)) return configuration;
        var transformation = (bundle.GraphSource["semanticTransformations"] as JsonArray)?
            .OfType<JsonObject>()
            .FirstOrDefault(item => item["id"]?.GetValue<string>() == transformationId);
        if (transformation?["expression"] is not JsonObject expression) return configuration;
        var resolved = (JsonObject)configuration.DeepClone();
        resolved["expression"] = expression.DeepClone();
        return resolved;
    }
}
