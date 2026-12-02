// The csharp target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings (a type and a method or constructor, by
// reflection over the kernel assemblies beside it), invokes it, and answers
// conformance-bridge-answer.v1 lines on stdout. It holds no comparison, no
// schema knowledge, no suite and no operation identity: everything it resolves
// is declared in the bindings document.
using System.Reflection;
using System.Runtime.Loader;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;

Console.InputEncoding = new UTF8Encoding(false);
Console.OutputEncoding = new UTF8Encoding(false);

var bindings = JsonNode.Parse(File.ReadAllText(Environment.GetEnvironmentVariable("SDA_CONFORMANCE_BINDINGS")!))!.AsObject();
var operations = bindings["operations"]!.AsArray().Select(node => node!.AsObject())
    .ToDictionary(operation => operation["providerProfileId"]!.GetValue<string>(), StringComparer.Ordinal);
foreach (var assembly in Directory.EnumerateFiles(AppContext.BaseDirectory, "*.dll"))
{
    try { AssemblyLoadContext.Default.LoadFromAssemblyPath(assembly); } catch (BadImageFormatException) { } catch (FileLoadException) { }
}
var instances = new Dictionary<string, object?>(StringComparer.Ordinal);
var output = Console.Out;

string? line;
while ((line = Console.In.ReadLine()) is not null)
{
    if (line.Trim().Length == 0) continue;
    JsonObject answer;
    try { answer = Bridge.Answer(JsonNode.Parse(line, documentOptions: Bridge.Document)!.AsObject(), operations, instances); }
    catch (JsonException error) { answer = Bridge.Report(1, "fault", "REQUEST_NOT_JSON", error.Message); }
    output.WriteLine(answer.ToJsonString(Bridge.Serializer));
    output.Flush();
}

sealed class Fault(string code, string message) : Exception(message)
{
    public string FaultCode { get; } = code;
}

static class Bridge
{
    // Declared documents may nest deeper than the serializer's default of 64.
    public static readonly JsonDocumentOptions Document = new() { MaxDepth = 1024 };
    // A CLR result crosses as JSON, whose members are camelCase; JSON nodes cross unchanged.
    public static readonly JsonSerializerOptions Serializer = new() { MaxDepth = 1024, PropertyNamingPolicy = JsonNamingPolicy.CamelCase };
    private static readonly Regex LeadingCode = new("^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])", RegexOptions.CultureInvariant);

    public static JsonObject Answer(JsonObject request, Dictionary<string, JsonObject> operations, Dictionary<string, object?> instances)
    {
        var requestId = request["requestId"]!.GetValue<long>();
        if (request["release"] is JsonValue release)
        {
            instances.Remove(release.GetValue<string>());
            return new JsonObject { ["requestId"] = requestId, ["released"] = true };
        }
        object? value;
        try
        {
            value = Invoke(request, operations, instances);
        }
        catch (Fault fault)
        {
            return Report(requestId, "fault", fault.FaultCode, fault.Message);
        }
        catch (Exception error)
        {
            var refusal = Unwrap(error);
            return Report(requestId, "refusal", CodeOf(refusal), refusal.Message);
        }
        try
        {
            return new JsonObject { ["requestId"] = requestId, ["value"] = value is null ? null : JsonSerializer.SerializeToNode(value, value.GetType(), Serializer) };
        }
        catch (Exception error) when (error is NotSupportedException or JsonException or InvalidOperationException)
        {
            return Report(requestId, "fault", "VALUE_NOT_JSON", error.Message);
        }
    }

    public static JsonObject Report(long requestId, string kind, string code, string message) =>
        new() { ["requestId"] = requestId, [kind] = new JsonObject { ["code"] = code, ["message"] = message } };

    private static Exception Unwrap(Exception error)
    {
        while (error is TargetInvocationException or AggregateException && error.InnerException is { } inner) error = inner;
        return error;
    }

    private static object? Invoke(JsonObject request, Dictionary<string, JsonObject> operations, Dictionary<string, object?> instances)
    {
        var operationId = request["operation"]!.GetValue<string>();
        if (!operations.TryGetValue(operationId, out var operation)) throw new Fault("OPERATION_NOT_BOUND", operationId);
        var type = ResolveType(operation["providerModule"]!.GetValue<string>())
            ?? throw new Fault("PROVIDER_NOT_RESOLVED", $"{operationId}: type {operation["providerModule"]}");
        var export = operation["providerExport"]!.GetValue<string>();
        var instance = request["instance"]!.GetValue<string>();
        var pure = operation["effectClassification"]?.GetValue<string>() == "pure";
        var arguments = ArgumentsOf(operation["arguments"]?.AsArray(), request, "input");
        if (operation["factory"]?.GetValue<bool>() == true)
        {
            if (!instances.TryGetValue(instance, out var created))
            {
                var factoryArguments = ArgumentsOf(operation["factoryArguments"]?.AsArray(), request, "configuration");
                created = operation["construct"]?.GetValue<bool>() == true
                    ? Construct(type, factoryArguments, operationId, pure)
                    : Call(type, null, export, factoryArguments, operationId, pure);
                if (operation["initialize"] is JsonObject initialize)
                {
                    var initializeArguments = ArgumentsOf(initialize["arguments"]?.AsArray() ?? [], request, "configuration");
                    Call(created!.GetType(), created, initialize["member"]!.GetValue<string>(), initializeArguments, operationId, pure);
                }
                instances[instance] = created;
            }
            if (operation["invoke"]?.GetValue<string>() is { } member)
                return Call(created!.GetType(), created, member, arguments, operationId, pure);
            if (created is not Delegate callable) throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
            var converted = Convert(arguments, callable.Method.GetParameters(), operationId);
            return Unchanged(pure, converted, operationId, () => Settle(callable.DynamicInvoke(converted)));
        }
        if (!instances.TryGetValue(instance, out var target))
        {
            target = Methods(type, export).All(method => method.IsStatic) ? null : Activator.CreateInstance(type);
            instances[instance] = target;
        }
        return Call(type, target, export, arguments, operationId, pure);
    }

    // A provider declared pure may not change what it was given.
    private static object? Unchanged(bool pure, object?[] arguments, string operationId, Func<object?> call)
    {
        var before = pure ? Snapshot(arguments) : null;
        var result = call();
        if (before is not null && Snapshot(arguments) != before)
            throw new Fault("ARGUMENT_MUTATED", $"{operationId} is declared pure but changed its arguments");
        return result;
    }

    private static string Snapshot(object?[] arguments) =>
        string.Join("\u0000", arguments.Select(argument => argument is null ? "null" : JsonSerializer.Serialize(argument, argument.GetType(), Serializer)));

    private static object? Construct(Type type, IReadOnlyList<object?> arguments, string operationId, bool pure)
    {
        Fault last = new("PROVIDER_NOT_RESOLVED", $"{operationId}: no constructor of {type.FullName} takes {arguments.Count} arguments");
        foreach (var constructor in type.GetConstructors().Where(candidate => candidate.GetParameters().Length == arguments.Count))
        {
            object?[] converted;
            try { converted = Convert(arguments, constructor.GetParameters(), operationId); }
            catch (Fault fault) { last = fault; continue; }
            return Unchanged(pure, converted, operationId, () => constructor.Invoke(converted));
        }
        throw last;
    }

    private static object? Call(Type type, object? target, string export, IReadOnlyList<object?> arguments, string operationId, bool pure)
    {
        var candidates = Methods(type, export)
            .Where(method => method.IsStatic || target is not null)
            .Where(method => method.GetParameters().Length >= arguments.Count
                && method.GetParameters().Skip(arguments.Count).All(parameter => parameter.HasDefaultValue))
            .ToList();
        if (candidates.Count == 0) throw new Fault("PROVIDER_NOT_RESOLVED", $"{operationId}: no method {type.FullName}.{export} takes {arguments.Count} arguments");
        Fault? lastFault = null;
        foreach (var method in candidates)
        {
            object?[] converted;
            try { converted = Convert(arguments, method.GetParameters(), operationId); }
            catch (Fault fault) { lastFault = fault; continue; }
            return Unchanged(pure, converted, operationId, () => Settle(method.Invoke(method.IsStatic ? null : target, converted)));
        }
        throw lastFault!;
    }

    private static IEnumerable<MethodInfo> Methods(Type type, string name) =>
        type.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.Instance).Where(method => method.Name == name);

    private static object?[] Convert(IReadOnlyList<object?> arguments, ParameterInfo[] parameters, string operationId)
    {
        var converted = new object?[parameters.Length];
        for (var index = 0; index < parameters.Length; index++)
        {
            if (index >= arguments.Count) { converted[index] = parameters[index].DefaultValue; continue; }
            var argument = arguments[index];
            var parameterType = parameters[index].ParameterType;
            if (argument is null) { converted[index] = null; continue; }
            if (parameterType.IsInstanceOfType(argument)) { converted[index] = argument; continue; }
            if (argument is not JsonNode node) throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: argument {index} to {parameterType.Name}");
            try { converted[index] = node.Deserialize(parameterType, Serializer); }
            catch (Exception error) when (error is JsonException or NotSupportedException or InvalidOperationException)
            {
                throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: argument {index} to {parameterType.Name}: {error.Message}");
            }
        }
        return converted;
    }

    // Each declared argument as a JSON node, or as bytes when it declares an encoding.
    private static List<object?> ArgumentsOf(JsonArray? declared, JsonObject request, string fallback)
    {
        var values = new List<object?>();
        foreach (var argument in declared ?? new JsonArray(new JsonObject { ["from"] = fallback }))
        {
            var spec = argument!.AsObject();
            JsonNode? value;
            if (spec.TryGetPropertyValue("literal", out var literal)) value = literal?.DeepClone();
            else
            {
                value = request[spec["from"]!.GetValue<string>()]?.DeepClone();
                if (spec["path"]?.GetValue<string>() is { } path)
                {
                    foreach (var member in path.Split('.'))
                        value = value is JsonObject node && node.TryGetPropertyValue(member, out var next) ? next?.DeepClone() : null;
                }
            }
            values.Add(spec["encoding"]?.GetValue<string>() switch
            {
                "utf-8" => Encoding.UTF8.GetBytes(value is JsonValue text && text.TryGetValue<string>(out var s) ? s : value?.ToJsonString() ?? "null"),
                "json-text" => Encoding.UTF8.GetBytes(value?.ToJsonString(Serializer) ?? "null"),
                "base64" => System.Convert.FromBase64String(value?.GetValue<string>() ?? ""),
                _ => value
            });
        }
        return values;
    }

    private static Type? ResolveType(string name) =>
        AppDomain.CurrentDomain.GetAssemblies().Select(assembly => assembly.GetType(name, throwOnError: false)).FirstOrDefault(type => type is not null);

    private static object? Settle(object? value)
    {
        // A ValueTask or ValueTask<T> settles through its Task.
        if (value is ValueTask valueTask) value = valueTask.AsTask();
        else if (value?.GetType() is { IsGenericType: true } valueType && valueType.GetGenericTypeDefinition() == typeof(ValueTask<>))
            value = valueType.GetMethod("AsTask")!.Invoke(value, null);
        if (value is not Task task) return value;
        task.GetAwaiter().GetResult();
        var type = task.GetType();
        return type.IsGenericType ? type.GetProperty("Result")!.GetValue(task) : null;
    }

    private static string CodeOf(Exception error)
    {
        if (error.GetType().GetProperty("Code")?.GetValue(error) is string { Length: > 0 } code) return code;
        var leading = LeadingCode.Match(error.Message);
        return leading.Success ? leading.Groups[1].Value : error.GetType().Name;
    }
}
