using System.Reflection;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

public delegate ValueTask<JsonNode?> PortMechanic(JsonObject configuration, JsonNode? input, JsonObject? context);

/// <summary>
/// The C# target's admitted mechanic registry. A Port that names a platform
/// mechanic by <c>platformCapabilityId</c> carries no type path; the boot
/// resolves the per-language implementation from the registry. The registry is
/// declared authority; this loader only reads it.
/// </summary>
public static class MechanicRegistry
{
    public const string RegistryRef = "kernel/semantic-authority/consumer/csharp-mechanic-registry.authority.v1.json";

    // Shared by concurrent envelopes (resident delivery R2): each document is
    // materialized before it is published, so concurrent readers never race the
    // lazy construction of a parsed node.
    private static readonly System.Collections.Concurrent.ConcurrentDictionary<string, JsonObject> Registries =
        new(StringComparer.Ordinal);

    public static JsonObject Read(string sdaRoot, string? providerAuthorityPath = null) =>
        Registries.GetOrAdd(sdaRoot + "\0" + (providerAuthorityPath ?? string.Empty),
            _ => Materialized(ReadRegistry(sdaRoot, providerAuthorityPath)));

    private static JsonObject Materialized(JsonObject document)
    {
        static void Walk(JsonNode? node)
        {
            switch (node)
            {
                case JsonObject members: foreach (var member in members) Walk(member.Value); break;
                case JsonArray items: foreach (var item in items) Walk(item); break;
            }
        }
        Walk(document);
        return document;
    }

    private static JsonObject ReadRegistry(string sdaRoot, string? providerAuthorityPath)
    {
        var path = Path.Combine(sdaRoot, RegistryRef.Replace('/', Path.DirectorySeparatorChar));
        var builtIn = JsonNode.Parse(File.ReadAllText(path)) as JsonObject
            ?? throw new InvalidOperationException("MECHANIC_REGISTRY_INVALID");
        if (string.IsNullOrEmpty(providerAuthorityPath)) return builtIn;
        if (!File.Exists(providerAuthorityPath))
            throw new InvalidOperationException("PROVIDER_AUTHORITY_NOT_FOUND:" + providerAuthorityPath);
        var host = JsonNode.Parse(File.ReadAllText(providerAuthorityPath)) as JsonObject
            ?? throw new InvalidOperationException("PROVIDER_AUTHORITY_INVALID:" + providerAuthorityPath);
        return Merge(builtIn, host);
    }

    /// <summary>
    /// Merge the host/estate-owned provider entries over the built-in language
    /// registry. The built-in registry remains the resolver's platform catalog;
    /// the host authority adds the providers the deployment chooses. A duplicate
    /// profile identity is a conflict, never a silent override.
    /// </summary>
    private static JsonObject Merge(JsonObject builtIn, JsonObject host)
    {
        var merged = (JsonObject)builtIn.DeepClone();
        foreach (var section in new[] { "graphProviderProfiles", "schedulerProviders", "contractAdmissions", "eventPorts", "stateProjections", "executionPatterns", "overlayBindings", "declaredProviders" })
        {
            if (host[section] is not JsonArray hostEntries) continue;
            // A section the built-in registry lacks starts empty: the host's own
            // entries are held to one identity each, as in every kernel.
            if (merged[section] is not JsonArray target) merged[section] = target = [];
            var identity = section switch
            {
                "schedulerProviders" or "declaredProviders" => "providerProfileId",
                "overlayBindings" => "mechanicId",
                "graphProviderProfiles" => "profileId",
                "executionPatterns" => "patternType",
                _ => "platformCapabilityId"
            };
            var present = new HashSet<string>(
                target.OfType<JsonObject>().Select(entry => entry[identity]?.GetValue<string>() ?? string.Empty),
                StringComparer.Ordinal);
            foreach (var entry in hostEntries.OfType<JsonObject>())
            {
                var id = entry[identity]?.GetValue<string>();
                if (string.IsNullOrEmpty(id) || !present.Add(id))
                    throw new InvalidOperationException("PROVIDER_AUTHORITY_DUPLICATE:" + (id ?? "unknown"));
                target.Add(entry.DeepClone());
            }
        }
        if (host["providerModuleRoot"] is JsonValue root && merged["providerModuleRoot"] is null)
            merged["providerModuleRoot"] = root.DeepClone();
        return merged;
    }

    public static IReadOnlyDictionary<string, GraphProvider> ResolveSchedulerProviders(
        string sdaRoot, KernelHostBindings? host, CarrierContext? carrier = null, string? providerAuthorityPath = null)
    {
        var registry = Read(sdaRoot, providerAuthorityPath);
        var providers = new Dictionary<string, GraphProvider>(StringComparer.Ordinal);
        if (registry["schedulerProviders"] is not JsonArray declared) return providers;
        foreach (var node in declared)
        {
            if (node is not JsonObject entry) continue;
            var profileId = entry["providerProfileId"]?.GetValue<string>()
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            var providerModule = entry["providerModule"]?.GetValue<string>()
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            var providerExport = entry["providerExport"]?.GetValue<string>()
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            var factory = entry["factory"]?.GetValue<bool>() == true;
            var type = ResolveType(providerModule, AssemblyPath(entry, providerAuthorityPath));
            // The typed host binding decides the overload: a factory that can
            // consume the pinned read runner, the governed effect dispatcher or
            // the observation sink takes it over the host-metadata-only shape.
            var method = type.GetMethods(BindingFlags.Public | BindingFlags.Static)
                    .Where(candidate => candidate.Name == providerExport
                        && candidate.GetParameters().All(parameter =>
                            IsFactoryBindable(parameter.ParameterType) || parameter.HasDefaultValue))
                    // The scheduler-shaped overload carrying the graph execution
                    // context is the preferable binding: a dispatch that cannot
                    // see the context cannot emit effect lineage or a root id.
                    .OrderByDescending(FactoryBindingRank)
                    .ThenByDescending(candidate => candidate.GetParameters().Length)
                    .FirstOrDefault()
                ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING:" + providerExport);
            if (!factory)
                throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_REQUIRED:" + profileId);
            var created = method.Invoke(null, MethodArguments(method, null, null, host?.Metadata, null, host, carrier: carrier));
            if (created is not GraphProvider provider)
                throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID:" + profileId);
            providers[profileId] = provider;
        }
        return providers;
    }

    private static bool IsFactoryBindable(Type parameterType) =>
        parameterType == typeof(JsonObject)
        || parameterType == typeof(CarrierContext)
        || parameterType == typeof(Action<JsonObject>)
        || parameterType == typeof(DeclaredChangeExecution)
        || parameterType == typeof(Func<string, JsonNode?, DeclaredReadResult>)
        || parameterType == typeof(Func<string, JsonObject, JsonNode?, JsonObject?, JsonNode?>)
        || parameterType == typeof(Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>)
        || parameterType == typeof(Func<string, string, CancellationToken, ValueTask<JsonObject?>>)
        || parameterType == typeof(Action<Func<ValueTask>>);

    private static int FactoryBindingRank(MethodInfo candidate)
    {
        var rank = 0;
        foreach (var parameter in candidate.GetParameters())
        {
            if (parameter.ParameterType == typeof(Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>))
                rank = Math.Max(rank, 2);
            else if (parameter.ParameterType == typeof(Func<string, JsonObject, JsonNode?, JsonObject?, JsonNode?>))
                rank = Math.Max(rank, 1);
        }
        return rank;
    }

    public static PortMechanic? ResolvePlatformMechanic(
        JsonObject binding,
        string sdaRoot,
        IReadOnlyDictionary<string, GraphProvider>? providers = null,
        KernelHostBindings? host = null,
        string invocation = "configuration",
        GraphExecutionContext? execution = null,
        GovernedEffectContext? effects = null,
        CancellationToken cancellationToken = default,
        CarrierContext? carrier = null,
        string? providerAuthorityPath = null) =>
        ResolvePlatformBinding(binding, sdaRoot, providers, host, invocation, execution, effects,
            cancellationToken, carrier, providerAuthorityPath)?.Mechanic;

    /// <summary>
    /// The resolved mechanic with the registry entry that binds it. A kernel
    /// boot port has no binding of its own, so it takes the configuration the
    /// entry declares (declared-read port rule D12).
    /// </summary>
    public static (PortMechanic Mechanic, JsonObject Entry)? ResolvePlatformBinding(
        JsonObject binding,
        string sdaRoot,
        IReadOnlyDictionary<string, GraphProvider>? providers = null,
        KernelHostBindings? host = null,
        string invocation = "configuration",
        GraphExecutionContext? execution = null,
        GovernedEffectContext? effects = null,
        CancellationToken cancellationToken = default,
        CarrierContext? carrier = null,
        string? providerAuthorityPath = null)
    {
        if (invocation is not ("configuration" or "effects")) return null;
        if (invocation == "effects" && (execution is null || effects is null))
            throw new InvalidOperationException("PLATFORM_EFFECT_CONTEXT_REQUIRED");
        var platformCapabilityId = binding["platformCapabilityId"]?.GetValue<string>();
        if (string.IsNullOrEmpty(platformCapabilityId)) return null;
        var registry = Read(sdaRoot, providerAuthorityPath);
        foreach (var section in invocation == "effects" ? new[] { "eventPorts" } : new[] { "contractAdmissions", "eventPorts", "stateProjections" })
        {
            if (registry[section] is not JsonArray entries) continue;
            foreach (var node in entries)
            {
                if (node is not JsonObject entry) continue;
                if (entry["platformCapabilityId"]?.GetValue<string>() != platformCapabilityId) continue;
                if (entry["kind"]?.GetValue<string>() != "direct") continue;
                if (entry["invocation"]?.GetValue<string>() != invocation) continue;
                var providerModule = entry["providerModule"]?.GetValue<string>();
                var providerExport = entry["providerExport"]?.GetValue<string>();
                if (providerModule is null || providerExport is null) continue;
                var type = ResolveType(providerModule, AssemblyPath(entry, providerAuthorityPath));
                var method = PickPortMethod(type, providerExport, invocation);
                if (method is null) continue;
                PortMechanic mechanic = (configuration, input, context) =>
                    InvokePortMethodAsync(method, configuration, input, context,
                        providers ?? new Dictionary<string, GraphProvider>(StringComparer.Ordinal), host, execution, effects, cancellationToken, carrier);
                // A provider whose entry declares credentialPointers returns released
                // credentials at those pointers; they are registered before the
                // result reaches any cell, so no observation can carry them (C1).
                var pointers = (entry["credentialPointers"] as JsonArray)?
                    .Select(item => item?.GetValue<string>()).Where(item => item is not null).Select(item => item!).ToArray();
                if (pointers is not { Length: > 0 }) return (mechanic, entry);
                return (async (configuration, input, context) =>
                {
                    var result = await mechanic(configuration, input, context);
                    ReleasedCredentials.Process.RegisterAt(result, pointers);
                    return result;
                }, entry);
            }
        }
        return null;
    }

    public static Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>
        CreateEffectDispatcher(string sdaRoot, GovernedEffectContext effects, string? providerAuthorityPath = null) =>
        (identity, configuration, input, execution, context, cancellationToken) =>
        {
            cancellationToken.ThrowIfCancellationRequested();
            var mechanic = ResolvePlatformMechanic(new JsonObject { ["platformCapabilityId"] = identity },
                sdaRoot, new Dictionary<string, GraphProvider>(), invocation: "effects",
                execution: execution, effects: effects, cancellationToken: cancellationToken,
                providerAuthorityPath: providerAuthorityPath)
                ?? throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: '{identity}'");
            return mechanic(configuration, input, context);
        };

    private static string? AssemblyPath(JsonObject entry, string? providerAuthorityPath)
    {
        var assembly = entry["providerAssembly"]?.GetValue<string>();
        if (string.IsNullOrEmpty(assembly)) return null;
        if (Path.IsPathRooted(assembly)) return Path.GetFullPath(assembly);
        var root = string.IsNullOrEmpty(providerAuthorityPath)
            ? Directory.GetCurrentDirectory()
            : Path.GetDirectoryName(Path.GetFullPath(providerAuthorityPath))!;
        return Path.GetFullPath(Path.Combine(root, assembly));
    }

    private static Type ResolveType(string providerModule, string? providerAssembly = null)
    {
        if (!string.IsNullOrEmpty(providerAssembly))
        {
            try
            {
                var assembly = Assembly.LoadFrom(providerAssembly);
                var assemblyTypeName = Path.GetFileNameWithoutExtension(providerModule);
                var type = assembly.GetType(providerModule, throwOnError: false)
                    ?? assembly.GetTypes().FirstOrDefault(candidate => candidate.Name == assemblyTypeName);
                if (type is not null) return type;
            }
            catch (Exception error) when (error is IOException or BadImageFormatException or FileNotFoundException)
            {
                throw new InvalidOperationException("PLATFORM_MECHANIC_ASSEMBLY_NOT_LOADED:" + providerAssembly, error);
            }
        }
        var qualified = Type.GetType(providerModule, throwOnError: false);
        if (qualified is not null) return qualified;
        var name = Path.GetFileNameWithoutExtension(providerModule);
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            var type = assembly.GetType(name, throwOnError: false);
            if (type is not null) return type;
            try
            {
                type = assembly.GetTypes().FirstOrDefault(candidate => candidate.Name == name);
            }
            catch (ReflectionTypeLoadException error)
            {
                type = error.Types.FirstOrDefault(candidate => candidate?.Name == name);
            }
            catch (NotSupportedException)
            {
                type = null;
            }
            if (type is not null) return type;
        }
        throw new InvalidOperationException("PLATFORM_MECHANIC_TYPE_NOT_RESOLVED:" + providerModule);
    }

    private static MethodInfo? PickPortMethod(Type type, string providerExport, string invocation)
    {
        var methods = type.GetMethods(BindingFlags.Public | BindingFlags.Static)
            .Where(method => method.Name == providerExport)
            .Where(method => invocation == "effects" || !method.GetParameters().Any(parameter =>
                parameter.ParameterType == typeof(GraphExecutionContext) || parameter.ParameterType == typeof(GovernedEffectContext)))
            .ToList();
        // A provider that can consume the registry-resolved provider map is the
        // carrier-shaped overload; the carrier supplies the native graph ground.
        return methods.FirstOrDefault(method => method.GetParameters().Any(parameter =>
                   parameter.ParameterType == typeof(IReadOnlyDictionary<string, GraphProvider>)))
               ?? methods.FirstOrDefault(method => method.GetParameters().All(parameter =>
                   IsBindable(parameter.ParameterType) || parameter.HasDefaultValue));
    }

    private static bool IsBindable(Type parameterType) =>
        parameterType == typeof(JsonObject)
        || parameterType == typeof(JsonNode)
        || parameterType == typeof(object)
        || parameterType == typeof(GraphExecutionContext)
        || parameterType == typeof(GovernedEffectContext)
        || parameterType == typeof(CarrierContext)
        || parameterType == typeof(BuiltInDeclaredRead)
        || parameterType == typeof(Action<Func<ValueTask>>)
        || parameterType == typeof(CancellationToken);

    private static object?[] MethodArguments(
        MethodInfo method,
        JsonObject? configuration,
        JsonNode? input,
        JsonObject? host,
        IReadOnlyDictionary<string, GraphProvider>? providers,
        KernelHostBindings? bindings = null,
        GraphExecutionContext? execution = null,
        GovernedEffectContext? effects = null,
        CancellationToken cancellationToken = default,
        CarrierContext? carrier = null)
    {
        var parameters = method.GetParameters();
        var arguments = new object?[parameters.Length];
        for (var index = 0; index < parameters.Length; index++)
        {
            var parameter = parameters[index];
            var parameterType = parameter.ParameterType;
            var name = parameter.Name ?? string.Empty;
            if (parameterType == typeof(JsonObject) || parameterType == typeof(object))
            {
                if (name.Contains("input", StringComparison.OrdinalIgnoreCase) && !name.Contains("rootInput", StringComparison.OrdinalIgnoreCase))
                    arguments[index] = input?.DeepClone();
                else if (name.Contains("host", StringComparison.OrdinalIgnoreCase) || name.Contains("context", StringComparison.OrdinalIgnoreCase))
                    arguments[index] = (host ?? configuration)?.DeepClone();
                else
                    arguments[index] = (configuration ?? host)?.DeepClone();
            }
            else if (parameterType == typeof(JsonNode))
                arguments[index] = name.Contains("rootInput", StringComparison.OrdinalIgnoreCase)
                    ? host?["rootInput"]?.DeepClone()
                    : input?.DeepClone();
            else if (parameterType == typeof(CancellationToken))
                arguments[index] = cancellationToken;
            else if (parameterType == typeof(GraphExecutionContext))
                arguments[index] = execution;
            else if (parameterType == typeof(GovernedEffectContext))
                arguments[index] = effects;
            else if (parameterType == typeof(CarrierContext))
                arguments[index] = carrier;
            else if (parameterType == typeof(IReadOnlyDictionary<string, GraphProvider>))
                arguments[index] = providers;
            else if (parameterType == typeof(DeclaredChangeExecution))
                arguments[index] = bindings?.ExecuteDeclaredChange;
            else if (parameterType == typeof(GraphBindingProjector))
                arguments[index] = null;
            else if (parameterType == typeof(Func<string, JsonNode?, DeclaredReadResult>))
                arguments[index] = bindings?.ReadQuery;
            else if (parameterType == typeof(Action<JsonObject>))
                arguments[index] = bindings?.ObservationSink;
            else if (parameterType == typeof(BuiltInDeclaredRead))
                arguments[index] = bindings?.BuiltInDeclaredRead;
            else if (parameterType == typeof(Action<Func<ValueTask>>))
                arguments[index] = bindings?.DeliveryLifetime;
            else if (parameterType == typeof(Func<string, JsonObject, JsonNode?, JsonObject?, JsonNode?>))
                arguments[index] = bindings?.InvokePlatformEffect is null
                    ? null
                    : new Func<string, JsonObject, JsonNode?, JsonObject?, JsonNode?>(
                        (mechanicId, effectConfiguration, effectInput, effectContext) =>
                            bindings.InvokePlatformEffect(mechanicId, effectConfiguration, effectInput, null!, effectContext, CancellationToken.None)
                                .GetAwaiter().GetResult());
            else if (parameterType == typeof(Func<string, JsonObject, JsonNode?, GraphExecutionContext, JsonObject?, CancellationToken, ValueTask<JsonNode?>>))
                arguments[index] = bindings?.InvokePlatformEffect;
            else if (parameterType == typeof(Func<string, string, CancellationToken, ValueTask<JsonObject?>>))
                arguments[index] = bindings?.ResolveDeclaredApplication;
            else if (parameterType == typeof(Func<JsonObject, JsonNode?, string?>))
                arguments[index] = bindings?.ResolveProviderCredential;
            else if (parameterType == typeof(string) && name.Contains("rootExecutionId", StringComparison.Ordinal))
                arguments[index] = host?["rootExecutionId"]?.GetValue<string>()
                    ?? configuration?["rootExecutionId"]?.GetValue<string>();
            else
                arguments[index] = parameter.HasDefaultValue ? parameter.DefaultValue : null;
        }
        return arguments;
    }

    private static async ValueTask<JsonNode?> InvokePortMethodAsync(
        MethodInfo method,
        JsonObject configuration,
        JsonNode? input,
        JsonObject? context,
        IReadOnlyDictionary<string, GraphProvider>? providers = null,
        KernelHostBindings? bindings = null,
        GraphExecutionContext? execution = null,
        GovernedEffectContext? effects = null,
        CancellationToken cancellationToken = default,
        CarrierContext? carrier = null)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var arguments = MethodArguments(method, configuration, input, context, providers, bindings, execution, effects, cancellationToken, carrier);
        object? raw;
        try { raw = method.Invoke(null, arguments); }
        catch (TargetInvocationException error) when (error.InnerException is not null)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error.InnerException).Throw();
            throw;
        }
        return raw switch
        {
            Task<JsonObject> task => await task,
            Task<JsonNode?> task => await task,
            ValueTask<JsonObject> valueTask => await valueTask,
            ValueTask<JsonNode?> valueTask => await valueTask,
            JsonNode node => node,
            null => null,
            _ => throw new InvalidOperationException("PLATFORM_MECHANIC_RESULT_INVALID:" + method.Name)
        };
    }
}
