using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Carrier-callable entry for sda-semantic-execution-graph-execution-port.v1.
/// The scheduler is a class bound to a loaded plan; this adapts the declared
/// graph plus the declared or carrier-resolved providers into that class, so
/// the estate carrier can invoke a capability's graph by function rather than
/// by materialized plan file. The carrier passes <c>configuration</c> through
/// untouched; provider types declared in <c>configuration.providers</c> are
/// resolved by reflection under <c>context.sdaRoot</c>.
/// </summary>
public static class SemanticExecutionGraphExecutionProvider
{
    public static ValueTask<JsonObject> ExecuteSemanticExecutionGraph(
        JsonObject configuration,
        JsonNode? input,
        JsonObject? context = null,
        CancellationToken cancellationToken = default,
        Action<JsonObject>? observationSink = null) =>
        ExecuteSemanticExecutionGraph(
            configuration,
            input,
            ResolveDeclaredProviders(configuration, context),
            projectBinding: null,
            // The run identity may be declared by the database Port configuration,
            // since the estate carrier supplies only `configuration`.
            rootExecutionId: context?["rootExecutionId"]?.GetValue<string>() ?? configuration["rootExecutionId"]?.GetValue<string>(),
            rootInput: context?["rootInput"],
            cancellationToken: cancellationToken,
            observationSink: observationSink);

    public static async ValueTask<JsonObject> ExecuteSemanticExecutionGraph(
        JsonObject configuration,
        JsonNode? input,
        IReadOnlyDictionary<string, GraphProvider> providers,
        GraphBindingProjector? projectBinding = null,
        string? rootExecutionId = null,
        JsonNode? rootInput = null,
        CancellationToken cancellationToken = default,
        Action<JsonObject>? observationSink = null,
        Func<DateTimeOffset>? wallClock = null,
        Func<long>? monotonicClock = null)
    {
        var plan = ResolvePlan(input, configuration);
        var caseInput = input is JsonObject carrier && carrier.ContainsKey("input") ? carrier["input"]
            : rootInput ?? input;
        var scheduler = new SemanticExecutionGraphScheduler(
            plan,
            providers,
            projectBinding,
            observationSink: observationSink,
            wallClock: wallClock,
            monotonicClock: monotonicClock);
        return await scheduler.ExecuteAsync(caseInput, rootExecutionId, cancellationToken);
    }

    private static IReadOnlyDictionary<string, GraphProvider> ResolveDeclaredProviders(JsonObject configuration, JsonObject? context)
    {
        var dictionary = new Dictionary<string, GraphProvider>(StringComparer.Ordinal);
        if (configuration["providers"] is not JsonArray declared) return dictionary;
        var sdaRoot = context?["sdaRoot"]?.GetValue<string>();
        foreach (var node in declared)
        {
            var entry = node!.AsObject();
            var profileId = entry["providerProfileId"]?.GetValue<string>()
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            dictionary[profileId] = ResolveProvider(entry, sdaRoot, context);
        }
        return dictionary;
    }

    private static GraphProvider ResolveProvider(JsonObject entry, string? sdaRoot, JsonObject? context)
    {
        var typeName = entry["type"]?.GetValue<string>()
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        var methodName = entry["method"]?.GetValue<string>()
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        var assemblyRef = entry["assembly"]?.GetValue<string>();
        var assembly = assemblyRef is null
            ? AppDomain.CurrentDomain.GetAssemblies().FirstOrDefault(loaded => loaded.GetType(typeName) is not null)
            : LoadAssembly(assemblyRef, sdaRoot);
        var type = assembly?.GetType(typeName)
            ?? throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_TYPE_MISSING: '{typeName}'");
        var isFactory = entry["factory"] is JsonValue factoryFlag && factoryFlag.GetValue<bool>();
        var methods = type.GetMethods(BindingFlags.Public | BindingFlags.Static).Where(item => item.Name == methodName).ToList();
        // A factory export builds one provider per invocation, which keeps
        // collection-recurrence occurrence state from leaking between runs. The
        // host context is passed so a generic declared-read provider can be built.
        if (isFactory)
        {
            var factoryMethod = methods.FirstOrDefault(item => item.GetParameters().Length == 0
                || (item.GetParameters().Length == 1 && item.GetParameters()[0].ParameterType == typeof(JsonObject)))
                ?? throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '{methodName}'");
            var created = factoryMethod.GetParameters().Length == 0 ? factoryMethod.Invoke(null, null) : factoryMethod.Invoke(null, new object?[] { context });
            if (created is GraphProvider factoryProvider) return factoryProvider;
            throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID: '{methodName}'");
        }
        var method = methods.FirstOrDefault()
            ?? throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '{methodName}'");
        var parameters = method.GetParameters();
        return (input, graphContext, token) => InvokeProvider(method, parameters, input, graphContext, token);
    }

    private static Assembly? LoadAssembly(string reference, string? sdaRoot)
    {
        var assemblyPath = Path.IsPathRooted(reference) || sdaRoot is null
            ? reference
            : Path.Combine(sdaRoot, reference);
        if (File.Exists(assemblyPath)) return AssemblyLoadContext.Default.LoadFromAssemblyPath(Path.GetFullPath(assemblyPath));
        return Assembly.Load(reference);
    }

    private static async ValueTask<GraphProviderOutcome> InvokeProvider(
        MethodInfo method, ParameterInfo[] parameters, JsonNode? input, GraphExecutionContext context, CancellationToken token)
    {
        var arguments = new object?[parameters.Length];
        for (var index = 0; index < parameters.Length; index++)
        {
            var parameterType = parameters[index].ParameterType;
            arguments[index] = parameterType == typeof(CancellationToken) ? token
                : parameterType == typeof(GraphExecutionContext) ? context
                : input?.DeepClone();
        }
        var raw = method.Invoke(null, arguments);
        return raw switch
        {
            ValueTask<GraphProviderOutcome> valueTask => await valueTask,
            Task<GraphProviderOutcome> task => await task,
            GraphProviderOutcome outcome => outcome,
            JsonNode node => new GraphProviderOutcome(node),
            null => new GraphProviderOutcome(null),
            _ => throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_RESULT_INVALID")
        };
    }

    // Resolve the plan from the carrier. When the overlay is absent it is built
    // from the declared `configuration.overlayBindings` rule; a missing overlay
    // digest is bound from the canonical graph bytes.
    private static JsonObject ResolvePlan(JsonNode? input, JsonObject configuration)
    {
        var carrier = input is JsonObject source && source["plan"] is JsonObject plan
            ? (JsonObject)plan.DeepClone() : input as JsonObject;
        var graph = carrier?["canonicalGraph"] as JsonObject ?? carrier?["graph"] as JsonObject
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_INPUT_MISSING");
        var digest = carrier!["canonicalGraphDigest"]?.GetValue<string>() ?? GraphCanonical.CanonicalDigest(graph);
        var overlay = carrier["realizationOverlay"] as JsonObject;
        if (overlay is null)
        {
            if (configuration["overlayBindings"] is not JsonArray bindings)
                throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_OVERLAY_MISSING");
            overlay = SemanticExecutionGraphOverlayProvider.BuildSemanticExecutionGraphOverlay(
                new JsonObject
                {
                    ["targetId"] = configuration["targetId"]?.DeepClone(),
                    ["overlayId"] = configuration["overlayId"]?.DeepClone(),
                    ["bindings"] = bindings.DeepClone()
                },
                new JsonObject { ["canonicalGraph"] = graph.DeepClone(), ["canonicalGraphDigest"] = digest });
        }
        if (overlay["canonicalGraphDigest"] is null) overlay["canonicalGraphDigest"] = digest;
        return new JsonObject
        {
            ["executionEmbodimentPlanType"] = "consumer-execution-embodiment-plan.v3",
            ["target"] = carrier["target"]?.GetValue<string>() ?? "node",
            ["canonicalGraph"] = graph.DeepClone(),
            ["canonicalGraphDigest"] = digest,
            ["realizationOverlay"] = overlay.DeepClone()
        };
    }
}
