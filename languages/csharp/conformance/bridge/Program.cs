// The csharp target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings (a type and a method or constructor, by
// reflection over the kernel assemblies beside it), invokes it, and answers
// conformance-bridge-answer.v1 lines on stdout. It holds no comparison, no
// schema knowledge, no suite and no operation identity: everything it resolves
// is declared in the bindings document.
using System.Linq.Expressions;
using System.Reflection;
using System.Runtime.Loader;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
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

/// <summary>A declared stub collaborator's refusal; its code is the message's leading code.</summary>
public sealed class StubRefusal(string message) : Exception(message)
{
    public string Code { get; } = Regex.Match(message, "^[A-Z][A-Z0-9_]*").Value;
}

/// <summary>A declared collaborator of a step or an instance: a stub, an observer or a captured stream.</summary>
public abstract class Collaborator(string kind, string id)
{
    public string Kind { get; } = kind;
    public string Id { get; } = id;
    public List<JsonNode?> Received { get; } = [];
    public Dictionary<string, Collaborator>? Members { get; init; }

    /// <summary>What a call of the collaborator answers, in the declared return type.</summary>
    public abstract object? Answer(object?[] arguments, Type returnType);
}

/// <summary>A declared stub: answers from its table and records every call.</summary>
public sealed class StubSpec(string id, JsonArray? answers) : Collaborator("stub", id)
{
    private int count;

    public JsonNode? Respond(object?[] arguments)
    {
        var call = new JsonArray(arguments.Select(Bridge.Recorded).ToArray());
        var index = count++;
        Received.Add(call);
        Bridge.Sequence.Add(Id);
        var table = (answers ?? []).OfType<JsonObject>().ToList();
        bool Matches(JsonObject candidate) => candidate.ContainsKey("match") && JsonNode.DeepEquals(candidate["match"], call);
        bool At(JsonObject candidate) => candidate["call"] is JsonValue position && position.GetValue<int>() == index;
        var entry = table.FirstOrDefault(candidate => At(candidate) && Matches(candidate))
            ?? table.FirstOrDefault(candidate => At(candidate) && !candidate.ContainsKey("match"))
            ?? table.FirstOrDefault(candidate => !candidate.ContainsKey("call") && Matches(candidate))
            ?? table.LastOrDefault(candidate => !candidate.ContainsKey("call") && !candidate.ContainsKey("match"))
            ?? throw new StubRefusal($"STUB_UNANSWERED: {Id} {call.ToJsonString()}");
        if (entry["refusal"] is JsonValue refusal) throw new StubRefusal(refusal.GetValue<string>());
        return entry["value"]?.DeepClone();
    }

    // A refusal faults a returned task, or throws.
    public override object? Answer(object?[] arguments, Type returnType)
    {
        JsonNode? value = null;
        Exception? refusal = null;
        try { value = Respond(arguments); } catch (StubRefusal error) { refusal = error; }
        return Bridge.Returned(value, refusal, returnType);
    }
}

/// <summary>A declared observer: records each emission and answers nothing.</summary>
public sealed class ObserverSpec(string id) : Collaborator("observer", id)
{
    public override object? Answer(object?[] arguments, Type returnType)
    {
        Received.Add(arguments.Length == 1 ? Bridge.Recorded(arguments[0]) : new JsonArray(arguments.Select(Bridge.Recorded).ToArray()));
        Bridge.Sequence.Add(Id);
        return Bridge.Returned(null, null, returnType);
    }
}

/// <summary>A captured text stream: a reader of declared text, or a writer whose text is captured.</summary>
public sealed class StreamSpec(string id, string? text) : Collaborator("stream", id)
{
    public string? Text { get; } = text;
    public Func<string>? Written { get; set; }
    public int Taken { get; set; }

    public override object? Answer(object?[] arguments, Type returnType) => throw new InvalidOperationException("a stream is not callable");
}

/// <summary>A stub or observer object for an interface parameter: each member answers from its own collaborator.</summary>
public class CollaboratorProxy : DispatchProxy
{
    internal Collaborator? Collaborator;

    protected override object? Invoke(MethodInfo? targetMethod, object?[]? args)
    {
        if (targetMethod is null || Collaborator?.Members is null || !Collaborator.Members.TryGetValue(targetMethod.Name, out var member))
            throw new StubRefusal($"STUB_UNANSWERED: {Collaborator?.Id}.{targetMethod?.Name}");
        return member.Answer(args ?? [], targetMethod.ReturnType);
    }
}

/// <summary>A regular expression crosses as its pattern.</summary>
sealed class PatternConverter : JsonConverter<Regex>
{
    public override Regex Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) => new(reader.GetString()!);
    public override void Write(Utf8JsonWriter writer, Regex value, JsonSerializerOptions options) => writer.WriteStringValue(value.ToString());
}

/// <summary>A file system path crosses as its string with / separators.</summary>
sealed class PathConverter : JsonConverter<FileSystemInfo>
{
    public override bool CanConvert(Type typeToConvert) => typeof(FileSystemInfo).IsAssignableFrom(typeToConvert);
    public override FileSystemInfo Read(ref Utf8JsonReader reader, Type typeToConvert, JsonSerializerOptions options) =>
        typeToConvert == typeof(DirectoryInfo) ? new DirectoryInfo(reader.GetString()!) : new FileInfo(reader.GetString()!);
    public override void Write(Utf8JsonWriter writer, FileSystemInfo value, JsonSerializerOptions options) =>
        writer.WriteStringValue(value.ToString().Replace('\\', '/'));
}

static class Bridge
{
    // Declared documents may nest deeper than the serializer's default of 64.
    public static readonly JsonDocumentOptions Document = new() { MaxDepth = 1024 };
    // A CLR result crosses as JSON by the bridges' one rule: an object as its public
    // members (camelCase), an enum as its name, a regular expression as its pattern,
    // a path as its string with / separators; JSON nodes cross unchanged.
    public static readonly JsonSerializerOptions Serializer = new()
    {
        MaxDepth = 1024,
        PropertyNamingPolicy = JsonNamingPolicy.CamelCase,
        Converters = { new JsonStringEnumConverter(), new PatternConverter(), new PathConverter() }
    };
    private static readonly Regex LeadingCode = new("^([A-Z][A-Z0-9_]*[A-Z0-9])(?![a-z])", RegexOptions.CultureInvariant);
    private static readonly UTF8Encoding StrictUtf8 = new(encoderShouldEmitUTF8Identifier: false, throwOnInvalidBytes: true);
    private static readonly string Root = Environment.GetEnvironmentVariable("SDA_CONFORMANCE_ROOT") ?? Directory.GetCurrentDirectory();
    // The collaborators that live as long as an instance (declared in its factory or initialize arguments).
    private static readonly Dictionary<string, List<Collaborator>> InstanceCollaborators = new(StringComparer.Ordinal);
    // Every stub call and observer emission, in order, since the last answer.
    public static readonly List<string> Sequence = [];

    public static JsonObject Answer(JsonObject request, Dictionary<string, JsonObject> operations, Dictionary<string, object?> instances)
    {
        var requestId = request["requestId"]!.GetValue<long>();
        if (request["release"] is JsonValue release)
        {
            instances.Remove(release.GetValue<string>());
            InstanceCollaborators.Remove(release.GetValue<string>());
            return new JsonObject { ["requestId"] = requestId, ["released"] = true };
        }
        var collaborators = new List<Collaborator>();
        List<Collaborator> Every() => [.. InstanceCollaborators.GetValueOrDefault(request["instance"]?.GetValue<string>() ?? "") ?? [], .. collaborators];
        object? value;
        try
        {
            value = Invoke(request, operations, instances, collaborators);
        }
        catch (Fault fault)
        {
            Sequence.Clear();
            return Report(requestId, "fault", fault.FaultCode, fault.Message);
        }
        catch (Exception error)
        {
            var refusal = Unwrap(error);
            return Drained(Report(requestId, "refusal", CodeOf(refusal), refusal.Message), Every());
        }
        try
        {
            return Drained(new JsonObject { ["requestId"] = requestId, ["value"] = value is null ? null : JsonSerializer.SerializeToNode(value, value.GetType(), Serializer) }, Every());
        }
        catch (Exception error) when (error is NotSupportedException or JsonException or InvalidOperationException)
        {
            Sequence.Clear();
            return Report(requestId, "fault", "VALUE_NOT_JSON", error.Message);
        }
    }

    public static JsonObject Report(long requestId, string kind, string code, string message) =>
        new() { ["requestId"] = requestId, [kind] = new JsonObject { ["code"] = code, ["message"] = message } };

    // What the step's collaborators received while it was answered: calls of its
    // stubs, emissions of its observers, the order of both, and the text of its
    // out streams; nothing for a kind the step does not have.
    private static JsonObject Drained(JsonObject answer, List<Collaborator> collaborators)
    {
        var order = new JsonArray(Sequence.Select(id => (JsonNode?)JsonValue.Create(id)).ToArray());
        Sequence.Clear();
        JsonObject? Received(string kind)
        {
            var found = collaborators.Where(collaborator => collaborator.Kind == kind).ToList();
            if (found.Count == 0) return null;
            var byId = new JsonObject();
            foreach (var collaborator in found.Where(collaborator => collaborator.Received.Count > 0))
            {
                var received = byId[collaborator.Id] as JsonArray ?? [];
                foreach (var item in collaborator.Received) received.Add(item?.DeepClone());
                byId[collaborator.Id] = received;
                collaborator.Received.Clear();
            }
            return byId;
        }
        var calls = Received("stub");
        var observed = Received("observer");
        if (calls is not null) answer["calls"] = calls;
        if (observed is not null) answer["observed"] = observed;
        if (calls is not null || observed is not null) answer["sequence"] = order;
        var streams = collaborators.OfType<StreamSpec>().Where(stream => stream.Text is null).ToList();
        if (streams.Count > 0)
        {
            var texts = new JsonObject();
            foreach (var stream in streams.Where(stream => stream.Written is not null))
            {
                var text = stream.Written!();
                if (text.Length <= stream.Taken) continue;
                texts[stream.Id] = (texts[stream.Id]?.GetValue<string>() ?? "") + text[stream.Taken..];
                stream.Taken = text.Length;
            }
            answer["streams"] = texts;
        }
        return answer;
    }

    private static Exception Unwrap(Exception error)
    {
        while (error is TargetInvocationException or AggregateException && error.InnerException is { } inner) error = inner;
        return error;
    }

    private static object? Invoke(JsonObject request, Dictionary<string, JsonObject> operations, Dictionary<string, object?> instances, List<Collaborator> collaborators)
    {
        var operationId = request["operation"]!.GetValue<string>();
        if (!operations.TryGetValue(operationId, out var operation)) throw new Fault("OPERATION_NOT_BOUND", operationId);
        var type = ResolveType(operation["providerModule"]!.GetValue<string>())
            ?? throw new Fault("PROVIDER_NOT_RESOLVED", $"{operationId}: type {operation["providerModule"]}");
        var export = operation["providerExport"]!.GetValue<string>();
        var instance = request["instance"]!.GetValue<string>();
        var pure = operation["effectClassification"]?.GetValue<string>() == "pure";
        var construct = operation["construct"]?.GetValue<bool>() == true;
        if (operation["factory"]?.GetValue<bool>() == true)
        {
            if (!instances.TryGetValue(instance, out var created))
            {
                var lasting = new List<Collaborator>();
                InstanceCollaborators[instance] = lasting;
                var factoryArguments = ArgumentsOf(operation["factoryArguments"]?.AsArray(), request, "configuration", operation, lasting);
                created = construct
                    ? Construct(type, factoryArguments, operationId, pure)
                    : Call(type, null, export, factoryArguments, operationId, pure);
                if (operation["initialize"] is JsonObject initialize)
                {
                    var initializeArguments = ArgumentsOf(initialize["arguments"]?.AsArray() ?? [], request, null, operation, lasting);
                    Call(created!.GetType(), created, initialize["member"]!.GetValue<string>(), initializeArguments, operationId, pure);
                }
                instances[instance] = created;
            }
            var arguments = ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators);
            if (operation["invoke"]?.GetValue<string>() is { } member)
                return Decoded(operation, Call(created!.GetType(), created, member, arguments, operationId, pure));
            if (created is not Delegate callable) throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
            var converted = Convert(arguments, callable.Method.GetParameters(), operationId);
            return Decoded(operation, Unchanged(pure, converted, operationId, () => Settle(callable.DynamicInvoke(converted))));
        }
        // Without factory, construct makes each step's result a constructed value.
        if (construct) return Decoded(operation, Construct(type, ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators), operationId, pure));
        if (!instances.TryGetValue(instance, out var target))
        {
            target = StaticTarget(type, export) ? null : Activator.CreateInstance(type);
            instances[instance] = target;
        }
        return Decoded(operation, Call(type, target, export, ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators), operationId, pure));
    }

    // A type is called statically when the export has a static overload or the type cannot be created.
    private static bool StaticTarget(Type type, string export) => Methods(type, export).Any(method => method.IsStatic) || type.IsAbstract;

    // A declared result decoding turns a byte result into text.
    private static object? Decoded(JsonObject operation, object? result)
    {
        var decoding = operation["result"]?.GetValue<string>();
        if (decoding is null) return result;
        var operationId = operation["providerProfileId"]!.GetValue<string>();
        if (result is not byte[] bytes) throw new Fault("RESULT_NOT_BYTES", $"{operationId} declares a {decoding} result");
        if (decoding == "hex") return System.Convert.ToHexString(bytes).ToLowerInvariant();
        try { return StrictUtf8.GetString(bytes); }
        catch (DecoderFallbackException error) { throw new Fault("RESULT_NOT_UTF8", $"{operationId}: {error.Message}"); }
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

    private static string Snapshot(object?[] arguments) => string.Join("\u0000", arguments.Select(SnapshotOf));

    // A native argument without a JSON form (a collaborator, a kernel object that does not serialize) is held by its type.
    private static string SnapshotOf(object? argument)
    {
        if (argument is null) return "null";
        if (argument is Delegate or DispatchProxy or CancellationToken or TextReader or TextWriter or Stream) return argument.GetType().FullName ?? "native";
        try { return JsonSerializer.Serialize(argument, argument.GetType(), Serializer); }
        catch (Exception) { return argument.GetType().FullName ?? "native"; }
    }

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
        type.GetMethods(BindingFlags.Public | BindingFlags.Static | BindingFlags.Instance).Where(method => method.Name == name && !method.ContainsGenericParameters);

    private static object?[] Convert(IReadOnlyList<object?> arguments, ParameterInfo[] parameters, string operationId)
    {
        var converted = new object?[parameters.Length];
        for (var index = 0; index < parameters.Length; index++)
        {
            if (index >= arguments.Count) { converted[index] = parameters[index].DefaultValue; continue; }
            var argument = arguments[index];
            var parameterType = parameters[index].ParameterType;
            if (argument is null) { converted[index] = null; continue; }
            if (argument is Collaborator collaborator) { converted[index] = CollaboratorFor(collaborator, parameterType, operationId, index); continue; }
            if (parameterType.IsInstanceOfType(argument)) { converted[index] = argument; continue; }
            // Bytes cross only through a declared encoding, never from a JSON value.
            if (argument is not JsonNode node || parameterType == typeof(byte[]))
                throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: argument {index} to {parameterType.Name}");
            try { converted[index] = node.Deserialize(parameterType, Serializer); }
            catch (Exception error) when (error is JsonException or NotSupportedException or InvalidOperationException)
            {
                throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: argument {index} to {parameterType.Name}: {error.Message}");
            }
        }
        return converted;
    }

    // A collaborator becomes what the parameter needs: a delegate of its delegate type, a
    // dispatch proxy of its interface, or a reader or writer of the stream kind it takes.
    private static object CollaboratorFor(Collaborator collaborator, Type parameterType, string operationId, int index)
    {
        if (collaborator is StreamSpec stream)
        {
            if (stream.Text is { } text)
            {
                if (parameterType.IsAssignableFrom(typeof(StringReader))) return new StringReader(text);
                if (parameterType.IsAssignableFrom(typeof(MemoryStream))) return new MemoryStream(Encoding.UTF8.GetBytes(text), writable: false);
            }
            else if (parameterType.IsAssignableFrom(typeof(StringWriter)))
            {
                var writer = new StringWriter();
                stream.Written = () => writer.ToString();
                return writer;
            }
            else if (parameterType.IsAssignableFrom(typeof(MemoryStream)))
            {
                var written = new MemoryStream();
                stream.Written = () => Encoding.UTF8.GetString(written.ToArray());
                return written;
            }
            throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: stream {stream.Id} as argument {index} to {parameterType.Name}");
        }
        if (collaborator.Members is null && typeof(Delegate).IsAssignableFrom(parameterType) && parameterType.GetMethod("Invoke") is { } invoke
            && invoke.GetParameters().All(parameter => !parameter.ParameterType.IsByRef && !parameter.ParameterType.IsByRefLike))
        {
            var parameters = invoke.GetParameters().Select(parameter => Expression.Parameter(parameter.ParameterType, parameter.Name)).ToArray();
            var answered = Expression.Call(Expression.Constant(collaborator), typeof(Collaborator).GetMethod(nameof(Collaborator.Answer))!,
                Expression.NewArrayInit(typeof(object), parameters.Select(parameter => Expression.Convert(parameter, typeof(object)))),
                Expression.Constant(invoke.ReturnType, typeof(Type)));
            Expression body = invoke.ReturnType == typeof(void) ? answered : Expression.Convert(answered, invoke.ReturnType);
            return Expression.Lambda(parameterType, body, parameters).Compile();
        }
        if (collaborator.Members is not null && parameterType.IsInterface)
        {
            var proxy = (CollaboratorProxy)DispatchProxy.Create(parameterType, typeof(CollaboratorProxy));
            proxy.Collaborator = collaborator;
            return proxy;
        }
        throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: {collaborator.Kind} {collaborator.Id} as argument {index} to {parameterType.Name}");
    }

    // An answer in the declared return type; a refusal faults a returned task, or throws.
    public static object? Returned(JsonNode? value, Exception? refusal, Type returnType)
    {
        if (returnType == typeof(Task)) return refusal is null ? Task.CompletedTask : Task.FromException(refusal);
        if (returnType == typeof(ValueTask)) return refusal is null ? ValueTask.CompletedTask : ValueTask.FromException(refusal);
        if (returnType.IsGenericType && returnType.GetGenericTypeDefinition() is var shape && (shape == typeof(Task<>) || shape == typeof(ValueTask<>)))
        {
            var result = returnType.GetGenericArguments()[0];
            var task = refusal is null
                ? typeof(Task).GetMethod(nameof(Task.FromResult))!.MakeGenericMethod(result).Invoke(null, [Typed(value, result)])!
                : typeof(Task).GetMethods().Single(method => method.Name == nameof(Task.FromException) && method.IsGenericMethod).MakeGenericMethod(result).Invoke(null, [refusal])!;
            return shape == typeof(Task<>) ? task : Activator.CreateInstance(returnType, task);
        }
        if (refusal is not null) throw refusal;
        return returnType == typeof(void) ? null : Typed(value, returnType);
    }

    private static object? Typed(JsonNode? value, Type type)
    {
        if (value is null) return type.IsValueType ? Activator.CreateInstance(type) : null;
        if (type.IsInstanceOfType(value)) return value;
        return value.Deserialize(type, Serializer);
    }

    // The JSON a collaborator records for a value; a value without a JSON form is {"$native": true}.
    public static JsonNode? Recorded(object? argument)
    {
        if (argument is null) return null;
        if (argument is JsonNode node) return node.DeepClone();
        if (argument is Delegate or DispatchProxy or CancellationToken or TextReader or TextWriter or Stream or Type) return new JsonObject { ["$native"] = true };
        try { return JsonSerializer.SerializeToNode(argument, argument.GetType(), Serializer); }
        catch (Exception) { return new JsonObject { ["$native"] = true }; }
    }

    // Each declared argument as a JSON node, bytes when it declares an encoding, an
    // absolute path, the native result of a nested call, or a collaborator the call's
    // parameter type turns into a native value.
    private static List<object?> ArgumentsOf(JsonArray? declared, JsonObject request, string? fallback, JsonObject operation, List<Collaborator> collaborators)
    {
        var values = new List<object?>();
        var specs = declared ?? (fallback is null ? [] : new JsonArray(new JsonObject { ["from"] = fallback }));
        foreach (var argument in specs)
        {
            var spec = argument!.AsObject();
            if (spec["stub"] is JsonObject stub) { values.Add(StubOf(stub, request, collaborators)); continue; }
            if (spec["observer"] is JsonObject observer) { values.Add(ObserverOf(observer, collaborators)); continue; }
            if (spec["stream"] is JsonObject stream) { values.Add(StreamOf(stream, request, collaborators)); continue; }
            if (spec["call"] is JsonObject call)
            {
                var operationId = operation["providerProfileId"]!.GetValue<string>();
                var module = call["providerModule"]?.GetValue<string>() ?? operation["providerModule"]!.GetValue<string>();
                var type = ResolveType(module) ?? throw new Fault("PROVIDER_NOT_RESOLVED", $"{operationId}: type {module}");
                var export = call["providerExport"]!.GetValue<string>();
                var nested = ArgumentsOf(call["arguments"]?.AsArray() ?? [], request, null, operation, collaborators);
                var target = StaticTarget(type, export) ? null : Activator.CreateInstance(type);
                values.Add(Call(type, target, export, nested, operationId, pure: false));
                continue;
            }
            if (spec["from"]?.GetValue<string>() == "directory") { values.Add(DirectoryPath(request, spec["path"]!.GetValue<string>())); continue; }
            JsonNode? value;
            if (spec.TryGetPropertyValue("literal", out var literal)) value = literal?.DeepClone();
            else value = Select(request[spec["from"]!.GetValue<string>()], spec["path"]?.GetValue<string>());
            values.Add(spec["encoding"]?.GetValue<string>() switch
            {
                "utf-8" => Encoding.UTF8.GetBytes(value is JsonValue text && text.TryGetValue<string>(out var s) ? s : value?.ToJsonString() ?? "null"),
                "json-text" => Encoding.UTF8.GetBytes(value?.ToJsonString(Serializer) ?? "null"),
                "base64" => System.Convert.FromBase64String(value?.GetValue<string>() ?? ""),
                "hex" => System.Convert.FromHexString(value?.GetValue<string>() ?? ""),
                "path" => Path.GetFullPath(Path.Combine(Root, value?.GetValue<string>() ?? "")),
                _ => value
            });
        }
        return values;
    }

    // A fresh directory of the vector, or a file inside it: <name> or <name>/<relative path>.
    private static string DirectoryPath(JsonObject request, string declared)
    {
        var segments = declared.Split('/');
        var directory = request["directories"]?[segments[0]]?.GetValue<string>() ?? throw new Fault("DIRECTORY_NOT_DECLARED", segments[0]);
        return Path.Combine([directory, .. segments.Skip(1)]);
    }

    private static JsonNode? Select(JsonNode? source, string? path)
    {
        var value = source?.DeepClone();
        foreach (var member in path?.Split('.') ?? [])
            value = value is JsonObject node && node.TryGetPropertyValue(member, out var next) ? next?.DeepClone() : null;
        return value;
    }

    private static StubSpec StubOf(JsonObject declared, JsonObject request, List<Collaborator> collaborators)
    {
        var id = declared["id"]!.GetValue<string>();
        if (declared["members"] is JsonObject declaredMembers)
        {
            var members = new Dictionary<string, Collaborator>(StringComparer.Ordinal);
            foreach (var (member, memberDeclared) in declaredMembers)
            {
                var memberStub = new StubSpec($"{id}.{member}", AnswersOf(memberDeclared!["answers"], request));
                collaborators.Add(memberStub);
                members[member] = memberStub;
            }
            return new StubSpec(id, null) { Members = members };
        }
        var stub = new StubSpec(id, AnswersOf(declared["answers"], request));
        collaborators.Add(stub);
        return stub;
    }

    private static ObserverSpec ObserverOf(JsonObject declared, List<Collaborator> collaborators)
    {
        var id = declared["id"]!.GetValue<string>();
        if (declared["members"] is JsonArray declaredMembers)
        {
            var members = new Dictionary<string, Collaborator>(StringComparer.Ordinal);
            foreach (var member in declaredMembers.Select(node => node!.GetValue<string>()))
            {
                var memberObserver = new ObserverSpec($"{id}.{member}");
                collaborators.Add(memberObserver);
                members[member] = memberObserver;
            }
            return new ObserverSpec(id) { Members = members };
        }
        var observer = new ObserverSpec(id);
        collaborators.Add(observer);
        return observer;
    }

    private static StreamSpec StreamOf(JsonObject declared, JsonObject request, List<Collaborator> collaborators)
    {
        if (declared["out"] is JsonValue name)
        {
            var written = new StreamSpec(name.GetValue<string>(), null);
            collaborators.Add(written);
            return written;
        }
        var text = declared["in"] is JsonObject selected
            ? Select(request[selected["from"]!.GetValue<string>()], selected["path"]?.GetValue<string>())
            : declared["in"];
        return new StreamSpec("in", text is JsonValue value && value.TryGetValue<string>(out var s) ? s : text?.ToJsonString() ?? "");
    }

    private static JsonArray? AnswersOf(JsonNode? answers, JsonObject request) =>
        answers is JsonObject selected
            ? Select(request[selected["from"]!.GetValue<string>()], selected["path"]?.GetValue<string>()) as JsonArray
            : answers?.DeepClone() as JsonArray;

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
