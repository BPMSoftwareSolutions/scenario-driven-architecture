using System.Collections;
using System.Reflection;
using System.Runtime.Loader;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

public static class DeclaredProviderResolver
{
    public static IReadOnlyDictionary<string, GraphProvider> ResolveDeclaredProviders(
        JsonObject configuration,
        JsonObject? context = null,
        IReadOnlyDictionary<string, GraphProvider>? baseProviders = null,
        string targetLanguage = "csharp",
        Func<JsonObject, JsonNode?, string?>? resolveCredential = null,
        IReadOnlySet<string>? requiredProfiles = null,
        Action<Func<ValueTask>>? deliveryLifetime = null)
    {
        var providers = baseProviders is null
            ? new Dictionary<string, GraphProvider>(StringComparer.Ordinal)
            : new Dictionary<string, GraphProvider>(baseProviders, StringComparer.Ordinal);
        if (configuration["providers"] is not JsonArray declared) return providers;
        var declaredIds = new HashSet<string>(StringComparer.Ordinal);
        var unavailable = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var node in declared.OfType<JsonObject>())
        {
            var profileId = node["providerProfileId"]?.GetValue<string>();
            if (node["language"] is JsonValue language && language.TryGetValue<string>(out var declaredLanguage)
                && !string.Equals(declaredLanguage, targetLanguage, StringComparison.Ordinal))
            {
                if (profileId is { Length: > 0 }) unavailable[profileId] = declaredLanguage;
                continue;
            }
            if (node["type"] is null && node["method"] is null)
                continue;
            if (string.IsNullOrEmpty(profileId))
                throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
            if (!declaredIds.Add(profileId) || providers.ContainsKey(profileId))
                throw new InvalidOperationException("PROVIDER_AUTHORITY_DUPLICATE:" + profileId);
            providers[profileId] = ResolveProvider(node, context, resolveCredential, deliveryLifetime);
        }
        foreach (var (profileId, declaredLanguage) in unavailable)
        {
            if (providers.ContainsKey(profileId)) continue;
            if (requiredProfiles is not null && !requiredProfiles.Contains(profileId)) continue;
            throw new InvalidOperationException(
                $"PROVIDER_LANGUAGE_UNAVAILABLE: '{profileId}' is declared for '{declaredLanguage}', not '{targetLanguage}'.");
        }
        return providers;
    }

    public static GraphProvider ResolveProvider(
        JsonObject entry,
        JsonObject? context = null,
        Func<JsonObject, JsonNode?, string?>? resolveCredential = null,
        Action<Func<ValueTask>>? deliveryLifetime = null)
    {
        if (entry["operations"] is JsonArray operations && operations.Count > 0)
            return CreateOperationProvider(entry, operations[0]!.AsObject(), context, resolveCredential);
        return CreateStaticProvider(entry, context, deliveryLifetime);
    }

    private static GraphProvider CreateStaticProvider(
        JsonObject entry, JsonObject? context, Action<Func<ValueTask>>? deliveryLifetime)
    {
        var typeName = entry["type"]?.GetValue<string>()
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        var methodName = entry["method"]?.GetValue<string>()
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        var assemblyRef = entry["assembly"]?.GetValue<string>() ?? entry["providerAssembly"]?.GetValue<string>();
        var type = ResolveType(typeName, assemblyRef, context);
        var isFactory = entry["factory"] is JsonValue factoryFlag && factoryFlag.GetValue<bool>();
        var methods = type.GetMethods(BindingFlags.Public | BindingFlags.Static).Where(item => item.Name == methodName).ToList();
        if (isFactory)
        {
            // A factory takes the context and, when it declares one, the
            // delivery's lifetime (declared-read port rule D18).
            var factoryMethod = methods.FirstOrDefault(item => item.GetParameters().All(parameter =>
                    parameter.ParameterType == typeof(JsonObject) || parameter.ParameterType == typeof(Action<Func<ValueTask>>)))
                ?? throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '{methodName}'");
            var created = factoryMethod.Invoke(null, factoryMethod.GetParameters()
                .Select(parameter => parameter.ParameterType == typeof(JsonObject) ? (object?)context : deliveryLifetime)
                .ToArray());
            if (created is GraphProvider factoryProvider) return factoryProvider;
            throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_FACTORY_INVALID: '{methodName}'");
        }
        var method = methods.FirstOrDefault()
            ?? throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_EXPORT_MISSING: '{methodName}'");
        var parameters = method.GetParameters();
        return (input, graphContext, token) => InvokeStatic(method, parameters, input, graphContext, token);
    }

    private static async ValueTask<GraphProviderOutcome> InvokeStatic(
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

    private static GraphProvider CreateOperationProvider(
        JsonObject entry,
        JsonObject operation,
        JsonObject? context,
        Func<JsonObject, JsonNode?, string?>? resolveCredential)
    {
        var typeName = entry["type"]?.GetValue<string>()
            ?? throw new InvalidOperationException("SEMANTIC_EXECUTION_GRAPH_PROVIDER_DECLARATION_INVALID");
        var assemblyRef = entry["assembly"]?.GetValue<string>() ?? entry["providerAssembly"]?.GetValue<string>();
        var type = ResolveType(typeName, assemblyRef, context);
        return (input, context, token) => ExecuteOperationAsync(entry, operation, type, input, context, resolveCredential, token);
    }

    private static async ValueTask<GraphProviderOutcome> ExecuteOperationAsync(
        JsonObject entry,
        JsonObject operation,
        Type type,
        JsonNode? input,
        GraphExecutionContext? context,
        Func<JsonObject, JsonNode?, string?>? resolveCredential,
        CancellationToken cancellationToken)
    {
        var scope = new Dictionary<string, object?>(StringComparer.Ordinal);
        foreach (var parameter in (operation["parameters"] as JsonArray)?.OfType<JsonObject>() ?? [])
        {
            var name = parameter["name"]?.GetValue<string>()
                ?? throw new InvalidOperationException("DECLARED_PROVIDER_PARAMETER_NAME_MISSING");
            var source = parameter["source"]?.GetValue<string>()
                ?? throw new InvalidOperationException("DECLARED_PROVIDER_PARAMETER_SOURCE_MISSING");
            object? value;
            if (source is "input" or "configuration")
            {
                var path = parameter["path"]?.GetValue<string>() ?? name;
                value = source == "input" ? SelectValue(input, path) : SelectBindingConfiguration(context, path, name);
                if (parameter["encoding"]?.GetValue<string>() == "json-text" && value is not string)
                    value = ToNode(value)?.ToJsonString();
            }
            else if (source == "credential")
            {
                var direct = ResolveDeclaredCredential(parameter, input);
                if (!string.IsNullOrEmpty(direct))
                {
                    value = direct;
                }
                else
                {
                    if (resolveCredential is null)
                        throw new InvalidOperationException("DECLARED_PROVIDER_CREDENTIAL_RESOLVER_MISSING:" + name);
                    var resolved = resolveCredential(parameter, input);
                    if (string.IsNullOrEmpty(resolved))
                        throw new InvalidOperationException("DECLARED_PROVIDER_CREDENTIAL_NOT_RESOLVED:" + name);
                    value = resolved;
                }
            }
            else
            {
                throw new InvalidOperationException("DECLARED_PROVIDER_PARAMETER_SOURCE_UNSUPPORTED:" + source);
            }
            scope[name] = value;
        }

        // Every bound resource is released, in reverse order, whether the
        // program completes or refuses part way through.
        var releases = new List<(string Name, JsonObject Instruction)>();
        try
        {
            foreach (var node in operation["program"] as JsonArray ?? new JsonArray())
            {
                if (node is not JsonObject instruction) continue;
                var invocation = instruction["invocation"]?.GetValue<string>()
                    ?? throw new InvalidOperationException("DECLARED_PROVIDER_INVOCATION_MISSING");
                var arguments = EvaluateArguments(instruction["arguments"], scope, input);
                var value = await InvokeAsync(invocation, arguments, type, scope, instruction, cancellationToken);
                if (instruction["bind"]?.GetValue<string>() is { Length: > 0 } bind)
                {
                    scope[bind] = value;
                    if (instruction["release"] is JsonObject release) releases.Add((bind, release));
                }
            }
        }
        finally
        {
            for (var index = releases.Count - 1; index >= 0; index--)
            {
                var (_, release) = releases[index];
                var releaseInvocation = release["invocation"]?.GetValue<string>()
                    ?? throw new InvalidOperationException("DECLARED_PROVIDER_RELEASE_MISSING");
                await InvokeAsync(releaseInvocation, new List<object?>(), type, scope, release, cancellationToken);
            }
        }

        var result = operation["result"] as JsonObject;
        var from = result?["from"]?.GetValue<string>() ?? "value";
        var valueNode = ToNode(scope.GetValueOrDefault(from));
        if (result?["encoding"]?.GetValue<string>() == "json-text" && valueNode is JsonValue text
            && text.TryGetValue<string>(out var encoded))
            valueNode = JsonNode.Parse(encoded);
        return new GraphProviderOutcome(valueNode);
    }

    private static List<object?> EvaluateArguments(JsonNode? node, IReadOnlyDictionary<string, object?> scope, JsonNode? input)
    {
        if (node is not JsonArray array) return new List<object?>();
        return array.Select(item => EvaluateExpression(item, scope, input)).ToList();
    }

    private static object? EvaluateExpression(JsonNode? node, IReadOnlyDictionary<string, object?> scope, JsonNode? input)
    {
        if (node is not JsonObject expression) return LiteralValue(node);
        var op = expression["op"]?.GetValue<string>()
            ?? throw new InvalidOperationException("DECLARED_PROVIDER_EXPRESSION_OP_MISSING");
        switch (op)
        {
            case "path":
                object? source = expression["from"]?.GetValue<string>() == "input" ? input : scope;
                return SelectValue(source, expression["path"]?.GetValue<string>() ?? string.Empty);
            case "literal":
                return LiteralValue(expression["value"]);
            case "array":
                return new JsonArray((expression["items"] as JsonArray ?? new JsonArray())
                    .Select(item => ToNode(EvaluateExpression(item, scope, input))).ToArray());
            case "join":
                var values = EvaluateExpression(expression["value"], scope, input);
                var separator = expression["separator"]?.GetValue<string>() ?? string.Empty;
                var items = values is JsonArray array
                    ? array.Select(item => item?.GetValue<string>() ?? string.Empty)
                    : Array.Empty<string>();
                return string.Join(separator, items);
            default:
                throw new InvalidOperationException("DECLARED_PROVIDER_EXPRESSION_UNSUPPORTED:" + op);
        }
    }

    private static async ValueTask<object?> InvokeAsync(
        string invocation,
        IReadOnlyList<object?> arguments,
        Type type,
        IReadOnlyDictionary<string, object?> scope,
        JsonObject instruction,
        CancellationToken cancellationToken)
    {
        if (invocation.StartsWith("new ", StringComparison.Ordinal))
            return Construct(type, invocation[4..].Trim(), arguments);
        var segments = invocation.Split('.');
        if (segments.Length < 2)
            throw new InvalidOperationException("DECLARED_PROVIDER_INVOCATION_INVALID:" + invocation);
        var current = scope.GetValueOrDefault(segments[0])
            ?? throw new InvalidOperationException("DECLARED_PROVIDER_TARGET_MISSING:" + segments[0]);
        for (var index = 1; index < segments.Length; index++)
        {
            var segment = segments[index];
            if (index + 1 < segments.Length && segments[index + 1] == "$write")
            {
                SetMember(current, segment, arguments.FirstOrDefault());
                return arguments.FirstOrDefault();
            }
            if (segment == "$computed")
            {
                if (index + 1 >= segments.Length || segments[index + 1] != "$read")
                    throw new InvalidOperationException("DECLARED_PROVIDER_COMPUTED_INVOCATION_INVALID:" + invocation);
                var selector = EvaluateExpression(instruction["selector"], scope, null);
                return ReadComputed(current, selector);
            }
            if (index == segments.Length - 1)
                return await AwaitIfNeeded(InvokeMember(current, segment, arguments),
                    instruction["await"]?.GetValue<bool>() == true, cancellationToken);
            current = GetMember(current, segment);
        }
        return current;
    }

    private static object? Construct(Type type, string declaredName, IReadOnlyList<object?> arguments)
    {
        if (!string.Equals(declaredName, type.Name, StringComparison.Ordinal)
            && !string.Equals(declaredName, type.FullName, StringComparison.Ordinal))
            type = ResolveType(declaredName, null, null);
        var constructor = type.GetConstructors(BindingFlags.Public | BindingFlags.Instance)
            .FirstOrDefault(candidate => TryBindArguments(candidate.GetParameters(), arguments, out _))
            ?? throw new InvalidOperationException("DECLARED_PROVIDER_CONSTRUCTOR_MISSING:" + declaredName);
        TryBindArguments(constructor.GetParameters(), arguments, out var converted);
        try
        {
            return constructor.Invoke(converted);
        }
        catch (TargetInvocationException error) when (error.InnerException is not null)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error.InnerException).Throw();
            throw;
        }
    }

    private static object? InvokeMember(object? target, string name, IReadOnlyList<object?> arguments)
    {
        if (target is null) throw new InvalidOperationException("DECLARED_PROVIDER_TARGET_NULL:" + name);
        var type = target.GetType();
        var method = type.GetMethods(BindingFlags.Public | BindingFlags.Instance)
            .FirstOrDefault(candidate => candidate.Name == name
                && TryBindArguments(candidate.GetParameters(), arguments, out _))
            ?? throw new InvalidOperationException("DECLARED_PROVIDER_METHOD_MISSING:" + name);
        TryBindArguments(method.GetParameters(), arguments, out var converted);
        try
        {
            return method.Invoke(target, converted);
        }
        catch (TargetInvocationException error) when (error.InnerException is not null)
        {
            System.Runtime.ExceptionServices.ExceptionDispatchInfo.Capture(error.InnerException).Throw();
            throw;
        }
    }

    private static bool TryBindArguments(
        ParameterInfo[] parameters, IReadOnlyList<object?> arguments, out object?[] converted)
    {
        converted = new object?[parameters.Length];
        if (parameters.Length != arguments.Count) return false;
        for (var index = 0; index < parameters.Length; index++)
        {
            var parameterType = parameters[index].ParameterType;
            if (parameterType.IsByRef || parameterType.IsPointer || parameterType.IsByRefLike) return false;
            if (!TryConvertValue(arguments[index], parameterType, out converted[index])) return false;
        }
        return true;
    }

    private static bool TryConvertValue(object? value, Type targetType, out object? converted)
    {
        try
        {
            converted = ConvertValue(value, targetType);
            return true;
        }
        catch (Exception error) when (error is InvalidCastException or FormatException or JsonException
            or NotSupportedException or ArgumentException)
        {
            converted = null;
            return false;
        }
    }

    private static object? GetMember(object? target, string name)
    {
        if (target is null) throw new InvalidOperationException("DECLARED_PROVIDER_TARGET_NULL:" + name);
        var type = target.GetType();
        var property = FindProperty(type, name);
        if (property is not null) return property.GetValue(target);
        var field = type.GetField(name, BindingFlags.Public | BindingFlags.Instance);
        if (field is not null) return field.GetValue(target);
        if (target is JsonObject obj) return obj[name]?.DeepClone();
        throw new InvalidOperationException("DECLARED_PROVIDER_MEMBER_MISSING:" + name);
    }

    private static void SetMember(object? target, string name, object? value)
    {
        if (target is null) throw new InvalidOperationException("DECLARED_PROVIDER_TARGET_NULL:" + name);
        var type = target.GetType();
        var property = FindProperty(type, name);
        if (property is not null && property.CanWrite)
        {
            property.SetValue(target, ConvertValue(value, property.PropertyType));
            return;
        }
        var field = type.GetField(name, BindingFlags.Public | BindingFlags.Instance);
        if (field is not null)
        {
            field.SetValue(target, ConvertValue(value, field.FieldType));
            return;
        }
        throw new InvalidOperationException("DECLARED_PROVIDER_WRITE_MEMBER_MISSING:" + name);
    }

    private static PropertyInfo? FindProperty(Type type, string name)
    {
        return type.GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(candidate => candidate.Name == name && candidate.GetIndexParameters().Length == 0)
            .OrderByDescending(candidate => Depth(candidate.DeclaringType))
            .FirstOrDefault();
    }

    private static PropertyInfo? FindIndexer(Type type, Type indexType)
    {
        return type.GetProperties(BindingFlags.Public | BindingFlags.Instance)
            .Where(candidate => candidate.Name == "Item"
                && candidate.GetIndexParameters().Length == 1
                && candidate.GetIndexParameters()[0].ParameterType == indexType)
            .OrderByDescending(candidate => Depth(candidate.DeclaringType))
            .FirstOrDefault();
    }

    private static int Depth(Type? type)
    {
        var depth = 0;
        while (type is not null)
        {
            depth++;
            type = type.BaseType;
        }
        return depth;
    }

    private static object? ReadComputed(object? target, object? selector)
    {
        if (target is JsonObject obj && selector is string key)
            return obj[key]?.DeepClone();
        if (target is JsonArray array && selector is int index)
            return index >= 0 && index < array.Count ? array[index]?.DeepClone() : null;
        if (target is null) return null;
        var type = target.GetType();
        if (selector is string keyName)
        {
            var indexer = FindIndexer(type, typeof(string));
            if (indexer is not null) return indexer.GetValue(target, new object?[] { keyName });
            var property = FindProperty(type, keyName);
            if (property is not null) return property.GetValue(target);
        }
        if (selector is int ordinal)
        {
            var indexer = FindIndexer(type, typeof(int));
            if (indexer is not null) return indexer.GetValue(target, new object?[] { ordinal });
        }
        throw new InvalidOperationException("DECLARED_PROVIDER_COMPUTED_READ_UNSUPPORTED");
    }

    private static async ValueTask<object?> AwaitIfNeeded(object? value, bool awaitDeclared, CancellationToken cancellationToken)
    {
        if (!awaitDeclared || value is null) return value;
        if (value is Task task)
        {
            await task.WaitAsync(cancellationToken);
            return task.GetType().GetProperty("Result")?.GetValue(task);
        }
        if (value is ValueTask valueTask)
        {
            await valueTask;
            return null;
        }
        var valueTaskType = value.GetType();
        if (valueTaskType.IsGenericType && valueTaskType.GetGenericTypeDefinition() == typeof(ValueTask<>))
        {
            var asTask = valueTaskType.GetMethod("AsTask")!.Invoke(value, null) as Task
                ?? throw new InvalidOperationException("DECLARED_PROVIDER_AWAIT_INVALID");
            await asTask.WaitAsync(cancellationToken);
            return asTask.GetType().GetProperty("Result")?.GetValue(asTask);
        }
        return value;
    }

    // The configuration source reads only the invoking cell's port binding configuration.
    private static object? SelectBindingConfiguration(GraphExecutionContext? context, string path, string name)
    {
        if (context?.Configuration?["binding"] is not JsonObject binding
            || binding["configuration"] is not JsonObject configuration)
            throw new InvalidOperationException("DECLARED_PROVIDER_CONFIGURATION_ABSENT:" + name);
        return SelectValue(configuration, path)
            ?? throw new InvalidOperationException("DECLARED_PROVIDER_CONFIGURATION_VALUE_MISSING:" + name);
    }

    private static string? ResolveDeclaredCredential(JsonObject parameter, JsonNode? input)
    {
        if (parameter["dataSource"] is not JsonObject dataSourceSpec) return null;
        var idPath = dataSourceSpec["idPath"]?.GetValue<string>();
        var dataSource = idPath is null ? input : SelectValue(input, idPath);
        var connectionPath = parameter["connectionPath"]?.GetValue<string>();
        if (dataSource is JsonObject source && connectionPath is not null
            && source[connectionPath] is JsonValue connection && connection.TryGetValue<string>(out var text))
            return text;
        return null;
    }
    private static object? ConvertValue(object? value, Type targetType)
    {
        if (value is null) return targetType.IsValueType ? Activator.CreateInstance(targetType) : null;
        var effective = Nullable.GetUnderlyingType(targetType) ?? targetType;
        if (value is JsonNode node)
            return ConvertNode(node, effective);
        if (effective == typeof(object)) return value;
        if (effective.IsInstanceOfType(value)) return value;
        return JsonSerializer.Deserialize(ToNode(value)?.ToJsonString() ?? "null", effective);
    }

    private static object? ConvertNode(JsonNode node, Type targetType)
    {
        if (targetType == typeof(JsonNode) || targetType == typeof(JsonObject) || targetType == typeof(JsonArray))
            return node.DeepClone();
        if (targetType == typeof(object))
        {
            if (node is JsonValue scalar && scalar.TryGetValue<string>(out var text)) return text;
            if (node is JsonValue integer && integer.TryGetValue<int>(out var number)) return number;
            if (node is JsonValue boolean && boolean.TryGetValue<bool>(out var flag)) return flag;
            return node.DeepClone();
        }
        if (node is JsonValue value)
        {
            if (targetType == typeof(string) && value.TryGetValue<string>(out var text)) return text;
            if (targetType == typeof(int) && value.TryGetValue<int>(out var integer)) return integer;
            if (targetType == typeof(long) && value.TryGetValue<long>(out var longInteger)) return longInteger;
            if (targetType == typeof(bool) && value.TryGetValue<bool>(out var boolean)) return boolean;
        }
        return JsonSerializer.Deserialize(node.ToJsonString(), targetType);
    }

    private static object? SelectValue(object? source, string path)
    {
        if (source is null) return null;
        if (string.IsNullOrEmpty(path)) return source;
        object? current = source;
        foreach (var segment in path.Split('.'))
        {
            if (current is IReadOnlyDictionary<string, object?> dictionary)
            {
                current = dictionary.GetValueOrDefault(segment);
                continue;
            }
            if (current is JsonObject obj)
            {
                current = obj[segment];
                continue;
            }
            if (current is JsonArray array && int.TryParse(segment, out var index) && index >= 0 && index < array.Count)
            {
                current = array[index];
                continue;
            }
            if (current is null) return null;
            current = GetMember(current, segment);
        }
        return Unwrap(current);
    }

    private static object? Unwrap(object? value)
    {
        if (value is not JsonValue scalar) return value;
        if (scalar.TryGetValue<string>(out var text)) return text;
        if (scalar.TryGetValue<int>(out var integer)) return integer;
        if (scalar.TryGetValue<long>(out var longInteger)) return longInteger;
        if (scalar.TryGetValue<bool>(out var boolean)) return boolean;
        if (scalar.TryGetValue<double>(out var number)) return number;
        return value;
    }

    private static object? LiteralValue(JsonNode? node)
    {
        if (node is JsonValue value)
        {
            if (value.TryGetValue<string>(out var text)) return text;
            if (value.TryGetValue<int>(out var integer)) return integer;
            if (value.TryGetValue<long>(out var longInteger)) return longInteger;
            if (value.TryGetValue<bool>(out var boolean)) return boolean;
        }
        return node?.DeepClone();
    }

    private static JsonNode? ToNode(object? value)
    {
        if (value is null) return null;
        if (value is JsonNode node) return node.DeepClone();
        if (value is string text) return JsonValue.Create(text);
        if (value is bool boolean) return JsonValue.Create(boolean);
        if (value is int integer) return JsonValue.Create(integer);
        if (value is long longInteger) return JsonValue.Create(longInteger);
        if (value is double number) return JsonValue.Create(number);
        return JsonSerializer.SerializeToNode(value);
    }

    private static Type ResolveType(string typeName, string? assemblyRef, JsonObject? context)
    {
        var assembly = assemblyRef is null
            ? null
            : LoadAssembly(assemblyRef, context?["sdaRoot"]?.GetValue<string>());
        var type = assembly?.GetType(typeName, throwOnError: false)
            ?? Type.GetType(typeName, throwOnError: false);
        if (type is not null) return type;
        var name = Path.GetFileNameWithoutExtension(typeName);
        foreach (var loaded in AppDomain.CurrentDomain.GetAssemblies())
        {
            try
            {
                type = loaded.GetType(typeName, throwOnError: false)
                    ?? loaded.GetTypes().FirstOrDefault(candidate => candidate.Name == name || candidate.FullName == typeName);
            }
            catch (ReflectionTypeLoadException error)
            {
                type = error.Types.FirstOrDefault(candidate => candidate?.Name == name || candidate?.FullName == typeName);
            }
            if (type is not null) return type;
        }
        throw new InvalidOperationException($"SEMANTIC_EXECUTION_GRAPH_PROVIDER_TYPE_MISSING: '{typeName}'");
    }

    private static Assembly? LoadAssembly(string reference, string? sdaRoot)
    {
        var assemblyPath = Path.IsPathRooted(reference) || sdaRoot is null
            ? reference
            : Path.Combine(sdaRoot, reference);
        if (File.Exists(assemblyPath)) return AssemblyLoadContext.Default.LoadFromAssemblyPath(Path.GetFullPath(assemblyPath));
        return Assembly.Load(reference);
    }
}
