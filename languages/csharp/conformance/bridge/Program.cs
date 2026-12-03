// The csharp target's conformance bridge: a resolver body. It reads
// conformance-bridge-request.v1 lines on stdin, resolves each operation from the
// target's conformance bindings (a type and a method or constructor, by
// reflection over the kernel assemblies beside it), invokes it, and answers
// conformance-bridge-answer.v1 lines on stdout. It holds no comparison, no
// schema knowledge, no suite and no operation identity: everything it resolves
// is declared in the bindings document.
using System.Diagnostics;
using System.Globalization;
using System.Linq.Expressions;
using System.Reflection;
using System.Runtime.ExceptionServices;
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

/// <summary>A declared stub collaborator's refusal; its code is the message's leading code, and it carries any declared details and exit code.</summary>
public sealed class StubRefusal(string message, JsonNode? details = null, int? exitCode = null) : Exception(message)
{
    public string Code { get; } = Regex.Match(message, "^[A-Z][A-Z0-9_]*").Value;
    public JsonNode? Details { get; } = details;
    public int? ExitCode { get; } = exitCode;
}

/// <summary>A declared collaborator of a step or an instance: a stub, an observer, a captured stream or a clock.</summary>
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

    // Records the call and selects its answer entry.
    private JsonObject Entry(object?[] arguments)
    {
        var call = new JsonArray(arguments.Select(Bridge.Recorded).ToArray());
        int index;
        lock (Bridge.Sync)
        {
            index = count++;
            Received.Add(call);
            Bridge.Sequence.Add(Id);
            Bridge.Touch();
        }
        var table = (answers ?? []).OfType<JsonObject>().ToList();
        bool Matches(JsonObject candidate) => candidate.ContainsKey("match") && JsonNode.DeepEquals(candidate["match"], call);
        bool At(JsonObject candidate) => candidate["call"] is JsonValue position && position.GetValue<int>() == index;
        return table.FirstOrDefault(candidate => At(candidate) && Matches(candidate))
            ?? table.FirstOrDefault(candidate => At(candidate) && !candidate.ContainsKey("match"))
            ?? table.FirstOrDefault(candidate => !candidate.ContainsKey("call") && Matches(candidate))
            ?? table.LastOrDefault(candidate => !candidate.ContainsKey("call") && !candidate.ContainsKey("match"))
            ?? throw new StubRefusal($"STUB_UNANSWERED: {Id} {call.ToJsonString()}");
    }

    // After its hold: the entry advances its clocks, opens its gates, then answers
    // its value, its refusal, or what the native callable it names answers.
    private object? Produce(JsonObject entry, object?[] arguments)
    {
        if (entry["advance"] is JsonObject advance) Bridge.AdvanceClocks(advance);
        if (entry["release"] is JsonArray release) foreach (var gate in release) Bridge.OpenGate(gate!.GetValue<string>());
        if (entry["invoke"] is JsonValue index) return Bridge.InvokeArgument(Id, entry, arguments[index.GetValue<int>()]);
        if (entry["refusal"] is JsonValue refusal) throw new StubRefusal(refusal.GetValue<string>());
        if (entry["refusal"] is JsonObject declared)
            throw new StubRefusal(declared["message"]!.GetValue<string>(), declared["details"]?.DeepClone(), declared["exitCode"]?.GetValue<int>());
        return entry["value"]?.DeepClone();
    }

    // A refusal faults a returned task, or throws; a held call answers once its gate opens.
    public override object? Answer(object?[] arguments, Type returnType)
    {
        JsonObject entry;
        try { entry = Entry(arguments); }
        catch (StubRefusal error) { return Bridge.Returned(null, error, returnType); }
        var hold = entry["hold"]?.GetValue<string>();
        if (hold is not null && Bridge.IsAsync(returnType))
            return Bridge.Later(returnType, async () => { await Bridge.HoldAsync(hold); return Produce(entry, arguments); });
        object? value;
        try
        {
            if (hold is not null) Bridge.Hold(hold);
            value = Produce(entry, arguments);
        }
        catch (Exception error) { return Bridge.Returned(null, error, returnType); }
        return Bridge.Returned(value, null, returnType);
    }
}

/// <summary>A declared observer: records each emission and answers nothing.</summary>
public sealed class ObserverSpec(string id) : Collaborator("observer", id)
{
    public override object? Answer(object?[] arguments, Type returnType)
    {
        var emission = arguments.Length == 1 ? Bridge.Recorded(arguments[0]) : new JsonArray(arguments.Select(Bridge.Recorded).ToArray());
        lock (Bridge.Sync)
        {
            Received.Add(emission);
            Bridge.Sequence.Add(Id);
            Bridge.Touch();
        }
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

/// <summary>A declared clock: each reading answers the next instant (the last repeats), or at plus step per earlier reading, plus what stubs advanced it by.</summary>
public sealed class ClockSpec(string id, JsonArray? instants, JsonNode? at, double step, string? reads) : Collaborator("clock", id)
{
    private int readings;
    private double advanced;

    public string Form { get; } = reads ?? ((instants?[0] ?? at) is JsonValue first && first.TryGetValue<double>(out _) ? "milliseconds" : "text");

    public void Advance(double milliseconds) { lock (Bridge.Sync) advanced += milliseconds; }

    public double Milliseconds()
    {
        lock (Bridge.Sync)
        {
            var reading = readings++;
            var basis = instants is not null ? Bridge.InstantMilliseconds(instants[Math.Min(reading, instants.Count - 1)]) : Bridge.InstantMilliseconds(at) + reading * step;
            return basis + advanced;
        }
    }

    // A numeric reading in the declared unit.
    public double Number() => Form switch
    {
        "seconds" => Milliseconds() / 1000,
        "nanoseconds" => Milliseconds() * 1e6,
        "timestamp" => Milliseconds() * Stopwatch.Frequency / 1000,
        _ => Milliseconds()
    };

    public DateTimeOffset Instant() => DateTimeOffset.UnixEpoch.AddMilliseconds(Milliseconds());

    public string Text() => Instant().UtcDateTime.ToString("yyyy-MM-dd'T'HH:mm:ss.fff'Z'", CultureInfo.InvariantCulture);

    public override object? Answer(object?[] arguments, Type returnType) => throw new InvalidOperationException("a clock is read through its native form");
}

/// <summary>A map of declared stubs by key: it becomes a dictionary of the parameter's value delegate type.</summary>
public sealed class StubMap(Dictionary<string, Collaborator> stubs)
{
    public Dictionary<string, Collaborator> Stubs { get; } = stubs;
}

/// <summary>A typed value declared as data: it becomes the native value of the parameter's own type, member by member.</summary>
public sealed class TypedSpec(JsonNode? value)
{
    public JsonNode? Value { get; } = value;
}

/// <summary>The members an options bag gives an interface parameter, reached by the interface's own member names.</summary>
public sealed class ObjectMembers() : Collaborator("object", "object")
{
    public override object? Answer(object?[] arguments, Type returnType) => throw new StubRefusal("STUB_UNANSWERED: object");
}

/// <summary>An options bag of member arguments: it becomes an instance of the parameter's type.</summary>
public sealed class ObjectSpec(Dictionary<string, object?> members)
{
    public Dictionary<string, object?> Members { get; } = members;
}

/// <summary>A clock object: its wall reading is the instant, its monotonic timestamp the reading in microseconds.</summary>
public sealed class DeclaredTimeProvider(ClockSpec clock) : TimeProvider
{
    public override DateTimeOffset GetUtcNow() => clock.Instant();
    public override long TimestampFrequency => 1_000_000;
    public override long GetTimestamp() => (long)Math.Round(clock.Milliseconds() * 1000);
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

/// <summary>The gates of the step being answered.</summary>
sealed class GateState(IEnumerable<string> order)
{
    public readonly Queue<string> Order = new(order);
    public readonly HashSet<string> Open = new(StringComparer.Ordinal);
    public readonly Dictionary<string, TaskCompletionSource> Waiters = new(StringComparer.Ordinal);
    public readonly List<string> Held = [];
    public long Last = Stopwatch.GetTimestamp();
    public bool Abandoned;

    public TaskCompletionSource Waiter(string name)
    {
        if (!Waiters.TryGetValue(name, out var waiter)) Waiters[name] = waiter = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
        return waiter;
    }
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
    // The native results steps kept, by instance, then by name.
    private static readonly Dictionary<string, Dictionary<string, object?>> Kept = new(StringComparer.Ordinal);
    // Every stub call, observer emission and gate opening, in order, since the last answer.
    public static readonly List<string> Sequence = [];
    // Guards the records collaborators make from any thread.
    public static readonly object Sync = new();
    // The step being answered: its request, its operation, its own collaborators, its gates, and a
    // fault a collaborator raised inside the provider (reported instead of its outcome).
    private static JsonObject? currentRequest;
    // The vectors' created instances, for an argument from instance.
    private static Dictionary<string, object?> createdInstances = new(StringComparer.Ordinal);
    private static JsonObject? currentOperation;
    private static List<Collaborator> currentCollaborators = [];
    private static GateState? gates;
    private static Fault? stepFault;
    // Cancellation sources waiting for a gate to open, by gate.
    private static readonly Dictionary<string, List<Action>> OnGateOpen = new(StringComparer.Ordinal);

    // A gated step opens the next declared gate once it has been idle this long; a hold waits
    // at most its bound, and an abandoned call is given this long to unwind.
    private static readonly TimeSpan Quiet = TimeSpan.FromMilliseconds(100);
    private static readonly TimeSpan Poll = TimeSpan.FromMilliseconds(5);
    private static readonly TimeSpan HoldBound = TimeSpan.FromSeconds(30);
    private static readonly TimeSpan AbandonBound = TimeSpan.FromSeconds(5);

    public static JsonObject Answer(JsonObject request, Dictionary<string, JsonObject> operations, Dictionary<string, object?> instances)
    {
        var requestId = request["requestId"]!.GetValue<long>();
        if (request["release"] is JsonValue release)
        {
            instances.Remove(release.GetValue<string>());
            InstanceCollaborators.Remove(release.GetValue<string>());
            Kept.Remove(release.GetValue<string>());
            return new JsonObject { ["requestId"] = requestId, ["released"] = true };
        }
        var collaborators = new List<Collaborator>();
        createdInstances = instances;
        try { CompileVariants(request); }
        catch (Fault fault) { return Report(requestId, "fault", fault.FaultCode, fault.Message); }
        lock (Sync)
        {
            currentRequest = request;
            currentOperation = request["operation"] is JsonValue named && operations.TryGetValue(named.GetValue<string>(), out var bound) ? bound : null;
            currentCollaborators = collaborators;
            stepFault = null;
        }
        List<Collaborator> Every() => [.. InstanceCollaborators.GetValueOrDefault(request["instance"]?.GetValue<string>() ?? "") ?? [], .. collaborators];
        JsonObject Faulted(Fault fault)
        {
            lock (Sync) Sequence.Clear();
            return Report(requestId, "fault", fault.FaultCode, fault.Message);
        }
        object? value;
        try
        {
            object? Run()
            {
                var result = Invoke(request, operations, instances, collaborators);
                if (request["keep"] is JsonValue keep)
                {
                    var instance = request["instance"]!.GetValue<string>();
                    if (!Kept.TryGetValue(instance, out var kept)) Kept[instance] = kept = new Dictionary<string, object?>(StringComparer.Ordinal);
                    kept[keep.GetValue<string>()] = result;
                }
                return result;
            }
            value = request["gates"] is JsonArray order ? Gated(order, Run) : Run();
            if (stepFault is { } inside) return Faulted(inside);
            value = Decoded(currentOperation!, value);
        }
        catch (Exception error)
        {
            if (stepFault is { } inside) return Faulted(inside);
            if (error is Fault fault) return Faulted(fault);
            var refusal = Unwrap(error);
            if (refusal is Fault unwrapped) return Faulted(unwrapped);
            return Drained(Refused(requestId, refusal), Every());
        }
        try
        {
            var node = request["keep"] is not null ? KeptForm(value)
                : value is null ? null : JsonSerializer.SerializeToNode(value, value.GetType(), Serializer);
            return Drained(new JsonObject { ["requestId"] = requestId, ["value"] = node }, Every());
        }
        catch (Exception error) when (error is NotSupportedException or JsonException or InvalidOperationException)
        {
            lock (Sync) Sequence.Clear();
            return Report(requestId, "fault", "VALUE_NOT_JSON", error.Message);
        }
    }

    // The sources compiled so far, by absolute source path: the assembly each compiled to.
    private static readonly Dictionary<string, string> Compiled = new(StringComparer.Ordinal);

    // The csharp variants of a vector's directories (files named csharp.<file>.cs) are compiled into an
    // assembly beside the source, once; a string of the request's configuration or input that names
    // one crosses as that assembly's path.
    private static void CompileVariants(JsonObject request)
    {
        if (request["directories"] is not JsonObject directories) return;
        foreach (var directory in directories.Select(entry => entry.Value!.GetValue<string>()).Where(Directory.Exists))
            foreach (var source in Directory.EnumerateFiles(directory, "csharp.*.cs", SearchOption.AllDirectories).Where(file => !Compiled.ContainsKey(file)))
            {
                // Beside the bridge, not in the vector's directory: a loaded assembly holds its file until the process ends.
                var assemblyPath = Path.Combine(Path.GetTempPath(), $"sda-conformance-variant-{Environment.ProcessId}-{Compiled.Count}-{Path.GetFileNameWithoutExtension(source)}.dll");
                var name = Path.GetFileNameWithoutExtension(source).Replace('.', '_');
                var references = AppDomain.CurrentDomain.GetAssemblies().Where(assembly => !assembly.IsDynamic && assembly.Location.Length > 0)
                    .Select(assembly => Microsoft.CodeAnalysis.MetadataReference.CreateFromFile(assembly.Location)).ToList();
                var compilation = Microsoft.CodeAnalysis.CSharp.CSharpCompilation.Create(name,
                    [Microsoft.CodeAnalysis.CSharp.CSharpSyntaxTree.ParseText(File.ReadAllText(source), path: source)], references,
                    new Microsoft.CodeAnalysis.CSharp.CSharpCompilationOptions(Microsoft.CodeAnalysis.OutputKind.DynamicallyLinkedLibrary,
                        nullableContextOptions: Microsoft.CodeAnalysis.NullableContextOptions.Enable));
                Microsoft.CodeAnalysis.Emit.EmitResult emitted;
                using (var output = File.Create(assemblyPath)) emitted = compilation.Emit(output);
                if (!emitted.Success)
                    throw new Fault("VARIANT_NOT_COMPILED", $"{source}: {string.Join("; ", emitted.Diagnostics.Where(item => item.Severity == Microsoft.CodeAnalysis.DiagnosticSeverity.Error).Select(item => item.GetMessage()))}");
                Compiled[source] = assemblyPath;
            }
        // A JSON document of a directory (a provider authority) that names a compiled source crosses as its assembly, too.
        foreach (var directory in directories.Select(entry => entry.Value!.GetValue<string>()).Where(Directory.Exists))
            foreach (var document in Directory.EnumerateFiles(directory, "*.json", SearchOption.AllDirectories))
            {
                var text = File.ReadAllText(document);
                var rewritten = text;
                foreach (var (source, assembly) in Compiled)
                {
                    static string Encoded(string value) => JsonSerializer.Serialize(value)[1..^1];
                    rewritten = rewritten.Replace(Encoded(source), Encoded(assembly), StringComparison.Ordinal);
                }
                if (!ReferenceEquals(rewritten, text) && rewritten != text) File.WriteAllText(document, rewritten);
            }
        JsonNode? Replacement(JsonNode? node)
        {
            if (node is JsonValue value && value.TryGetValue<string>(out var text) && Compiled.TryGetValue(text, out var assembly)) return JsonValue.Create(assembly);
            Walk(node);
            return null;
        }
        void Walk(JsonNode? node)
        {
            if (node is JsonObject members)
                foreach (var member in members.ToList())
                    if (Replacement(member.Value) is { } replaced) members[member.Key] = replaced;
            if (node is JsonArray items)
                for (var index = 0; index < items.Count; index++)
                    if (Replacement(items[index]) is { } replaced) items[index] = replaced;
        }
        Walk(request["configuration"]);
        Walk(request["input"]);
    }

    // A kept result answers its JSON form, or {"$native": true} when it has none.
    private static JsonNode? KeptForm(object? value)
    {
        if (value is null) return null;
        if (value is Delegate or DispatchProxy) return new JsonObject { ["$native"] = true };
        try { return JsonSerializer.SerializeToNode(value, value.GetType(), Serializer); }
        catch (Exception) { return new JsonObject { ["$native"] = true }; }
    }

    public static JsonObject Report(long requestId, string kind, string code, string message) =>
        new() { ["requestId"] = requestId, [kind] = new JsonObject { ["code"] = code, ["message"] = message } };

    // A refusal: its code and message, and the details and exit code it carries.
    private static JsonObject Refused(long requestId, Exception refusal)
    {
        var answer = Report(requestId, "refusal", CodeOf(refusal), refusal.Message);
        var report = answer["refusal"]!.AsObject();
        var type = refusal.GetType();
        var details = (type.GetProperty("Details") ?? type.GetProperty("details"))?.GetValue(refusal);
        if (details is not null) report["details"] = Recorded(details);
        var exitCode = (type.GetProperty("ExitCode") ?? type.GetProperty("exitCode"))?.GetValue(refusal);
        if (exitCode is int code) report["exitCode"] = code;
        return answer;
    }

    // What the step's collaborators received while it was answered: calls of its
    // stubs, emissions of its observers, the order of both, and the text of its
    // out streams; nothing for a kind the step does not have.
    private static JsonObject Drained(JsonObject answer, List<Collaborator> collaborators)
    {
        lock (Sync)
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
    }

    private static Exception Unwrap(Exception error)
    {
        while (error is TargetInvocationException or AggregateException && error.InnerException is { } inner) error = inner;
        return error;
    }

    // ---- gates ----

    public static void Touch() { if (gates is { } state) state.Last = Stopwatch.GetTimestamp(); }

    // A collaborator's fault inside the provider: the step answers it, and the
    // collaborator refuses so the provider unwinds.
    public static StubRefusal FaultInside(string code, string message)
    {
        lock (Sync) stepFault ??= new Fault(code, message);
        return new StubRefusal($"{code}: {message}");
    }

    public static void OpenGate(string name)
    {
        List<Action>? fire;
        lock (Sync)
        {
            OnGateOpen.Remove(name, out fire);
            if (gates is { } state && state.Open.Add(name))
            {
                Sequence.Add($"release:{name}");
                Touch();
                if (state.Waiters.Remove(name, out var waiter)) waiter.TrySetResult();
            }
        }
        foreach (var action in fire ?? []) action();
    }

    private static (GateState? State, TaskCompletionSource? Waiter) HoldOn(string name)
    {
        lock (Sync)
        {
            if (gates is not { } state) throw FaultInside("GATE_NOT_DECLARED", $"a call holds at '{name}' in a step that declares no gates");
            if (state.Open.Contains(name)) return (state, null);
            state.Held.Add(name);
            Touch();
            return (state, state.Waiter(name));
        }
    }

    private static void Unheld(GateState state, string name, bool opened)
    {
        lock (Sync)
        {
            state.Held.Remove(name);
            state.Last = Stopwatch.GetTimestamp();
            if (!opened) stepFault ??= new Fault("GATE_NEVER_RELEASED", $"'{name}' did not open within {HoldBound.TotalSeconds} s");
        }
        if (!opened || state.Abandoned) throw new StubRefusal($"GATE_NEVER_RELEASED: '{name}'");
    }

    public static void Hold(string name)
    {
        var (state, waiter) = HoldOn(name);
        if (waiter is null) return;
        Unheld(state!, name, waiter.Task.Wait(HoldBound));
    }

    public static async Task HoldAsync(string name)
    {
        var (state, waiter) = HoldOn(name);
        if (waiter is null) return;
        var opened = await Task.WhenAny(waiter.Task, Task.Delay(HoldBound)) == waiter.Task;
        Unheld(state!, name, opened);
    }

    // A gated step: the call runs on its own thread while this one opens the declared
    // gates in order, each once the step is idle (the call has not settled, a call is
    // held, and nothing happened for the quiet interval). Idle with the order exhausted
    // and a call still held, the step faults GATE_NEVER_RELEASED.
    private static object? Gated(JsonArray order, Func<object?> run)
    {
        var state = new GateState(order.Select(node => node!.GetValue<string>()));
        lock (Sync) gates = state;
        object? result = null;
        Exception? failure = null;
        var call = new Thread(() =>
        {
            try { result = run(); }
            catch (Exception error) { failure = error; }
        }, 16 * 1024 * 1024) { IsBackground = true };
        call.Start();
        var abandoned = false;
        while (!call.Join(Poll))
        {
            lock (Sync)
            {
                if (state.Held.Count == 0 || Stopwatch.GetElapsedTime(state.Last) < Quiet) continue;
                while (state.Order.Count > 0 && state.Open.Contains(state.Order.Peek())) state.Order.Dequeue();
                if (state.Order.Count > 0) { OpenGate(state.Order.Dequeue()); continue; }
                stepFault ??= new Fault("GATE_NEVER_RELEASED", $"held at {string.Join(", ", state.Held.Distinct().Select(name => $"'{name}'"))}");
                state.Abandoned = true;
                foreach (var waiter in state.Waiters.Values) waiter.TrySetResult();
                state.Waiters.Clear();
            }
            abandoned = !call.Join(AbandonBound);
            break;
        }
        lock (Sync) gates = null;
        if (abandoned) return null;
        if (failure is not null) ExceptionDispatchInfo.Capture(failure).Throw();
        return result;
    }

    // ---- clocks ----

    public static double Duration(JsonNode? duration)
    {
        if (duration is null) return 0;
        if (duration is JsonValue number && number.TryGetValue<double>(out var milliseconds)) return milliseconds;
        double total = 0;
        foreach (Match part in Regex.Matches(duration.GetValue<string>(), "(\\d+(?:\\.\\d+)?)([HMS])"))
            total += double.Parse(part.Groups[1].Value, CultureInfo.InvariantCulture) * (part.Groups[2].Value switch { "H" => 3_600_000, "M" => 60_000, _ => 1000 });
        return total;
    }

    public static double InstantMilliseconds(JsonNode? instant) =>
        instant is JsonValue number && number.TryGetValue<double>(out var milliseconds) ? milliseconds
            : (DateTimeOffset.Parse(instant!.GetValue<string>(), CultureInfo.InvariantCulture) - DateTimeOffset.UnixEpoch).TotalMilliseconds;

    private static ClockSpec ClockOf(JsonObject declared, JsonObject request, List<Collaborator> collaborators)
    {
        var instants = declared["instants"] is JsonObject selected
            ? Select(request[selected["from"]!.GetValue<string>()], selected["path"]?.GetValue<string>()) as JsonArray
            : declared["instants"]?.DeepClone() as JsonArray;
        if (declared["instants"] is not null && (instants is null || instants.Count == 0)) throw new Fault("CLOCK_NOT_DECLARED", "its instants select no list");
        var clock = new ClockSpec(declared["id"]?.GetValue<string>() ?? "clock", instants, declared["at"]?.DeepClone(), Duration(declared["step"]), declared["reads"]?.GetValue<string>());
        collaborators.Add(clock);
        return clock;
    }

    public static void AdvanceClocks(JsonObject advance)
    {
        List<Collaborator> every;
        lock (Sync) every = [.. InstanceCollaborators.GetValueOrDefault(currentRequest?["instance"]?.GetValue<string>() ?? "") ?? [], .. currentCollaborators];
        foreach (var (id, by) in advance)
        {
            if (every.OfType<ClockSpec>().FirstOrDefault(clock => clock.Id == id) is not { } clock)
                throw FaultInside("CLOCK_NOT_DECLARED", $"a stub advances the undeclared clock '{id}'");
            clock.Advance(Duration(by));
        }
    }

    // A clock in the native form the parameter takes; a parameter that does not decide
    // takes Func<double> for a numeric reading, Func<DateTimeOffset> for an instant and
    // Func<string> for text.
    private static object? ClockFor(ClockSpec clock, Type parameterType)
    {
        if (parameterType != typeof(object) && parameterType.IsAssignableFrom(typeof(DeclaredTimeProvider))) return new DeclaredTimeProvider(clock);
        if (parameterType == typeof(Func<long>)) return (Func<long>)(() => (long)Math.Round(clock.Number()));
        if (parameterType == typeof(Func<double>)) return (Func<double>)clock.Number;
        if (parameterType == typeof(Func<DateTimeOffset>)) return (Func<DateTimeOffset>)clock.Instant;
        if (parameterType == typeof(Func<DateTime>)) return (Func<DateTime>)(() => clock.Instant().UtcDateTime);
        if (parameterType == typeof(Func<string>)) return (Func<string>)clock.Text;
        object fallback = clock.Form switch
        {
            "instant" => (Func<DateTimeOffset>)clock.Instant,
            "text" => (Func<string>)clock.Text,
            _ => (Func<double>)clock.Number
        };
        return parameterType.IsInstanceOfType(fallback) ? fallback : null;
    }

    // ---- cancellation ----

    // A cancellation token: already cancelled, never cancelled, or cancelled when a gate opens.
    private static CancellationToken CancellationOf(JsonNode declared)
    {
        if (declared is JsonValue state && state.GetValue<string>() == "cancelled") return new CancellationToken(true);
        var source = new CancellationTokenSource();
        if (declared is JsonObject gated && gated["gate"]?.GetValue<string>() is { } gate)
        {
            lock (Sync)
            {
                if (!OnGateOpen.TryGetValue(gate, out var actions)) OnGateOpen[gate] = actions = [];
                actions.Add(source.Cancel);
            }
        }
        return source.Token;
    }

    // ---- act-stubs ----

    // An answer that calls back into a native callable the stub received (or a member of it).
    public static object? InvokeArgument(string id, JsonObject entry, object? owner)
    {
        JsonObject request;
        JsonObject operation;
        List<Collaborator> collaborators;
        lock (Sync) { request = currentRequest!; operation = currentOperation!; collaborators = currentCollaborators; }
        var declared = entry["member"]?.GetValue<string>();
        var member = declared is null ? "Invoke"
            : owner is not null && Methods(owner.GetType(), declared).Any() ? declared : char.ToUpperInvariant(declared[0]) + declared[1..];
        if (owner is null || !Methods(owner.GetType(), member).Any())
            throw FaultInside("ARGUMENT_NOT_CALLABLE", $"{id} invokes argument {entry["invoke"]}{(declared is null ? "" : "." + declared)}, which is not callable");
        var arguments = ArgumentsOf(entry["arguments"]?.AsArray() ?? [], request, null, operation, collaborators);
        try { return Call(owner.GetType(), owner, member, arguments, operation["providerProfileId"]!.GetValue<string>(), pure: false); }
        catch (Fault fault) { throw FaultInside(fault.FaultCode, fault.Message); }
        catch (Exception error) when (Unwrap(error) != error) { ExceptionDispatchInfo.Capture(Unwrap(error)).Throw(); throw; }
    }

    // ---- resolution and invocation ----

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
        var factory = operation["factory"]?.GetValue<bool>() == true;
        object? Created()
        {
            if (instances.TryGetValue(instance, out var created)) return created;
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
            return created;
        }
        // A step's member call: the member the binding declares for the name, on its target.
        if (request["invoke"] is JsonValue invoked)
        {
            var name = invoked.GetValue<string>();
            var declared = operation["members"]?[name] as JsonObject;
            if (factory) Created();
            // A member naming another export calls it with the member's arguments: the vector's
            // own action, not the provider's, so the purity rule does not hold it.
            if (declared?["providerExport"] is JsonValue otherExport)
            {
                var module = declared["providerModule"]?.GetValue<string>() ?? operation["providerModule"]!.GetValue<string>();
                var otherType = ResolveType(module) ?? throw new Fault("PROVIDER_NOT_RESOLVED", $"{operationId}: type {module}");
                var exportArguments = ArgumentsOf(declared["arguments"]?.AsArray() ?? [], request, null, operation, collaborators);
                var exportName = otherExport.GetValue<string>();
                if (!Methods(otherType, exportName).Any() && StaticValue(otherType, exportName) is { } constant)
                    return exportArguments.Count == 0 ? constant() : throw new Fault("MEMBER_NOT_CALLABLE", $"{operationId}: {exportName}");
                return Call(otherType, StaticTarget(otherType, exportName) ? null : Activator.CreateInstance(otherType), exportName, exportArguments, operationId, pure: false);
            }
            var memberTarget = declared?["target"] is JsonObject targetSpec ? Native(ArgumentsOf(new JsonArray(targetSpec.DeepClone()), request, null, operation, collaborators)[0], operationId)
                : factory ? Created()
                : throw new Fault("MEMBER_NO_TARGET", $"{operationId}: {name} names no target and the operation creates no instance");
            var member = declared?["member"]?.GetValue<string>() ?? name;
            var memberArguments = declared is null
                ? ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators)
                : ArgumentsOf(declared["arguments"]?.AsArray() ?? [], request, null, operation, collaborators);
            // A dotted member reads each segment but the last (a property, a field or a method that takes nothing) and calls the last.
            var segments = member.Split('.');
            foreach (var segment in segments[..^1])
            {
                if (memberTarget is null) throw new Fault("MEMBER_NOT_CALLABLE", $"{operationId}: {segment} of null");
                memberTarget = CallOrRead(memberTarget.GetType(), memberTarget, segment, [], operationId, pure: false);
            }
            member = segments[^1];
            if (memberTarget is null) throw new Fault("MEMBER_NOT_CALLABLE", $"{operationId}: {member} of null");
            var answered = CallOrRead(memberTarget.GetType(), memberTarget, member, memberArguments, operationId, pure);
            // A declared select reads a dotted path of the native result.
            foreach (var segment in (declared?["select"]?.GetValue<string>() ?? "").Split('.', StringSplitOptions.RemoveEmptyEntries))
            {
                if (answered is null) break;
                var answeredType = answered.GetType();
                var reader = answeredType.GetProperty(segment) ?? answeredType.GetProperty(char.ToUpperInvariant(segment[0]) + segment[1..]);
                answered = reader is null ? throw new Fault("MEMBER_NOT_CALLABLE", $"{operationId}: select {segment}") : reader.GetValue(answered);
            }
            return answered;
        }
        if (factory)
        {
            var created = Created();
            var arguments = ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators);
            if (operation["invoke"]?.GetValue<string>() is { } member)
                return Call(created!.GetType(), created, member, arguments, operationId, pure);
            if (created is not Delegate callable) throw new Fault("FACTORY_RESULT_NOT_CALLABLE", operationId);
            var converted = Convert(arguments, callable.Method.GetParameters(), operationId);
            return Unchanged(pure, converted, operationId, () => Settle(callable.DynamicInvoke(converted)));
        }
        // Without factory, construct makes each step's result a constructed value.
        if (construct) return Construct(type, ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators), operationId, pure);
        // A static field, property or constant is read as the operation's value.
        if (!Methods(type, export).Any() && StaticValue(type, export) is { } read)
        {
            if (ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators).Count > 0)
                throw new Fault("MEMBER_NOT_CALLABLE", $"{operationId}: {export}");
            return read();
        }
        if (!instances.TryGetValue(instance, out var target))
        {
            target = StaticTarget(type, export) ? null : Activator.CreateInstance(type);
            instances[instance] = target;
        }
        return Call(type, target, export, ArgumentsOf(operation["arguments"]?.AsArray(), request, "input", operation, collaborators), operationId, pure);
    }

    private static Func<object?>? StaticValue(Type type, string name)
    {
        if (type.GetProperty(name, BindingFlags.Public | BindingFlags.Static) is { } property) return () => property.GetValue(null);
        if (type.GetField(name, BindingFlags.Public | BindingFlags.Static) is { } field) return () => field.GetValue(null);
        return null;
    }

    // A member that is not callable (a property or field) is read; it takes no arguments.
    private static object? CallOrRead(Type type, object? target, string member, List<object?> arguments, string operationId, bool pure)
    {
        if (Methods(type, member).Any()) return Call(type, target, member, arguments, operationId, pure);
        const BindingFlags flags = BindingFlags.Public | BindingFlags.Static | BindingFlags.Instance;
        Func<object?>? read = type.GetProperty(member, flags) is { } property ? () => property.GetValue(property.GetMethod!.IsStatic ? null : target)
            : type.GetField(member, flags) is { } field ? () => field.GetValue(field.IsStatic ? null : target) : null;
        if (read is null || arguments.Count > 0) throw new Fault("MEMBER_NOT_CALLABLE", $"{operationId}: {member}");
        return read();
    }

    // A collaborator called on rather than passed takes the form no parameter decides.
    private static object? Native(object? argument, string operationId) =>
        argument is Collaborator collaborator ? CollaboratorFor(collaborator, typeof(object), operationId, 0) : argument;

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
        if (argument is Delegate or DispatchProxy or CancellationToken or TextReader or TextWriter or Stream or TimeProvider) return argument.GetType().FullName ?? "native";
        try { return JsonSerializer.Serialize(argument, argument.GetType(), Serializer); }
        catch (Exception) { return argument.GetType().FullName ?? "native"; }
    }

    // A typed value from its declared members: the public constructor whose parameter names cover them (case-insensitive);
    // a parameter the value omits takes its default, each member converted to its parameter's type.
    private static object TypedFor(JsonNode? declared, Type type, string operationId, int index)
    {
        var members = declared as JsonObject ?? throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: typed argument {index} is not an object");
        foreach (var constructor in type.GetConstructors().OrderBy(candidate => candidate.GetParameters().Length))
        {
            var parameters = constructor.GetParameters();
            if (!members.All(member => parameters.Any(parameter => string.Equals(parameter.Name, member.Key, StringComparison.OrdinalIgnoreCase)))) continue;
            var arguments = parameters.Select(parameter =>
            {
                var given = members.FirstOrDefault(member => string.Equals(member.Key, parameter.Name, StringComparison.OrdinalIgnoreCase));
                if (given.Key is null)
                    return parameter.HasDefaultValue ? parameter.DefaultValue : parameter.ParameterType.IsValueType ? Activator.CreateInstance(parameter.ParameterType) : null;
                return given.Value is null ? null : given.Value.Deserialize(parameter.ParameterType, Serializer);
            }).ToArray();
            return constructor.Invoke(arguments);
        }
        throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: typed argument {index} to {type.Name}");
    }

    private static object? Construct(Type type, IReadOnlyList<object?> arguments, string operationId, bool pure)
    {
        // A typed value as the only argument is the construction itself.
        if (arguments is [TypedSpec sole]) return TypedFor(sole.Value, type, operationId, 0);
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
            if (argument is StubMap map) { converted[index] = StubMapFor(map, parameterType, operationId, index); continue; }
            if (argument is ObjectSpec bag) { converted[index] = ObjectFor(bag, parameterType, operationId, index); continue; }
            if (argument is TypedSpec typed) { converted[index] = TypedFor(typed.Value, parameterType, operationId, index); continue; }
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
    // dispatch proxy of its interface, a clock reader, or a reader or writer of the stream kind it takes.
    private static object CollaboratorFor(Collaborator collaborator, Type parameterType, string operationId, int index)
    {
        if (collaborator is ClockSpec clock)
            return ClockFor(clock, parameterType) ?? throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: clock {clock.Id} as argument {index} to {parameterType.Name}");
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

    // A map of stubs becomes a Dictionary<string, TValue> of the delegate type the parameter's dictionary holds.
    private static object StubMapFor(StubMap map, Type parameterType, string operationId, int index)
    {
        var shape = new[] { parameterType }.Concat(parameterType.GetInterfaces())
            .FirstOrDefault(type => type.IsGenericType && type.GetGenericArguments() is [var key, _] && key == typeof(string)
                && (type.GetGenericTypeDefinition() == typeof(IReadOnlyDictionary<,>) || type.GetGenericTypeDefinition() == typeof(IDictionary<,>) || type.GetGenericTypeDefinition() == typeof(Dictionary<,>)));
        if (shape is null) throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: stubs as argument {index} to {parameterType.Name}");
        var valueType = shape.GetGenericArguments()[1];
        var dictionaryType = typeof(Dictionary<,>).MakeGenericType(typeof(string), valueType);
        if (!parameterType.IsAssignableFrom(dictionaryType)) throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: stubs as argument {index} to {parameterType.Name}");
        var dictionary = (System.Collections.IDictionary)Activator.CreateInstance(dictionaryType, StringComparer.Ordinal)!;
        foreach (var (key, stub) in map.Stubs) dictionary[key] = CollaboratorFor(stub, valueType, operationId, index);
        return dictionary;
    }

    // An options bag becomes an instance of the parameter's type through the constructor whose
    // parameter names cover its members; the constructor's other parameters take their defaults.
    private static object ObjectFor(ObjectSpec bag, Type parameterType, string operationId, int index)
    {
        // An interface parameter: a proxy whose members are the bag's, by the interface's own member names.
        if (parameterType.IsInterface)
        {
            var members = new Dictionary<string, Collaborator>(StringComparer.OrdinalIgnoreCase);
            foreach (var (name, member) in bag.Members)
                members[name] = member as Collaborator ?? throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: object member {name} as argument {index} to {parameterType.Name}");
            var proxy = (CollaboratorProxy)DispatchProxy.Create(parameterType, typeof(CollaboratorProxy));
            proxy.Collaborator = new ObjectMembers { Members = members };
            return proxy;
        }
        foreach (var constructor in parameterType.GetConstructors().OrderBy(candidate => candidate.GetParameters().Length))
        {
            var parameters = constructor.GetParameters();
            if (!bag.Members.Keys.All(member => parameters.Any(parameter => string.Equals(parameter.Name, member, StringComparison.OrdinalIgnoreCase)))) continue;
            if (parameters.Any(parameter => !bag.Members.ContainsKey(parameter.Name!) && !parameter.HasDefaultValue)) continue;
            var arguments = parameters.Select(parameter => bag.Members.TryGetValue(parameter.Name!, out var value) ? value : Type.Missing).ToList();
            var given = Enumerable.Range(0, parameters.Length).Where(position => arguments[position] != Type.Missing).ToList();
            var converted = Convert(given.Select(position => arguments[position]).ToList(), given.Select(position => parameters[position]).ToArray(), operationId);
            var all = parameters.Select(parameter => parameter.DefaultValue).ToArray();
            for (var position = 0; position < given.Count; position++) all[given[position]] = converted[position];
            return constructor.Invoke(all);
        }
        // A type with no matching constructor but a parameterless one and writable (init) members
        // becomes an instance whose named members are set from the bag.
        if (parameterType.GetConstructor(Type.EmptyTypes) is { } parameterless)
        {
            var writable = parameterType.GetProperties(BindingFlags.Public | BindingFlags.Instance)
                .Where(property => property.SetMethod is not null)
                .ToDictionary(property => property.Name, StringComparer.OrdinalIgnoreCase);
            if (bag.Members.Keys.All(writable.ContainsKey))
            {
                var instance = parameterless.Invoke([]);
                foreach (var (name, member) in bag.Members)
                {
                    var property = writable[name];
                    object? value = member switch
                    {
                        null => null,
                        Collaborator collaborator => CollaboratorFor(collaborator, property.PropertyType, operationId, index),
                        _ when property.PropertyType.IsInstanceOfType(member) => member,
                        JsonNode node => node.Deserialize(property.PropertyType, Serializer),
                        _ => throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: object member {name} as argument {index} to {parameterType.Name}")
                    };
                    property.SetValue(instance, value);
                }
                return instance;
            }
        }
        throw new Fault("ARGUMENT_NOT_CONVERTIBLE", $"{operationId}: object as argument {index} to {parameterType.Name}");
    }

    public static bool IsAsync(Type returnType) => returnType == typeof(Task) || returnType == typeof(ValueTask)
        || returnType.IsGenericType && returnType.GetGenericTypeDefinition() is var shape && (shape == typeof(Task<>) || shape == typeof(ValueTask<>));

    // An answer produced later (after a hold), in the declared asynchronous return type.
    public static object? Later(Type returnType, Func<Task<object?>> produce)
    {
        if (returnType == typeof(Task)) return LaterVoid(produce);
        if (returnType == typeof(ValueTask)) return new ValueTask(LaterVoid(produce));
        var result = returnType.GetGenericArguments()[0];
        var task = typeof(Bridge).GetMethod(nameof(LaterTyped), BindingFlags.NonPublic | BindingFlags.Static)!.MakeGenericMethod(result).Invoke(null, [produce])!;
        return returnType.GetGenericTypeDefinition() == typeof(Task<>) ? task : Activator.CreateInstance(returnType, task);
    }

    private static async Task LaterVoid(Func<Task<object?>> produce) => await produce();

    private static async Task<T> LaterTyped<T>(Func<Task<object?>> produce) => (T)Typed(await produce(), typeof(T))!;

    // An answer in the declared return type; a refusal faults a returned task, or throws.
    public static object? Returned(object? value, Exception? refusal, Type returnType)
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
        if (refusal is not null) ExceptionDispatchInfo.Capture(refusal).Throw();
        return returnType == typeof(void) ? null : Typed(value, returnType);
    }

    private static object? Typed(object? value, Type type)
    {
        if (value is null) return type.IsValueType ? Activator.CreateInstance(type) : null;
        if (type.IsInstanceOfType(value)) return value;
        var node = value as JsonNode ?? JsonSerializer.SerializeToNode(value, value.GetType(), Serializer);
        if (node is null) return type.IsValueType ? Activator.CreateInstance(type) : null;
        if (type.IsInstanceOfType(node)) return node;
        return node.Deserialize(type, Serializer);
    }

    // The JSON a collaborator records for a value; a value without a JSON form is {"$native": true}.
    public static JsonNode? Recorded(object? argument)
    {
        if (argument is null) return null;
        if (argument is JsonNode node) return node.DeepClone();
        if (argument is Delegate or DispatchProxy or CancellationToken or TextReader or TextWriter or Stream or Type or TimeProvider) return new JsonObject { ["$native"] = true };
        try { return JsonSerializer.SerializeToNode(argument, argument.GetType(), Serializer); }
        catch (Exception) { return new JsonObject { ["$native"] = true }; }
    }

    // Each declared argument as a JSON node, bytes when it declares an encoding, an
    // absolute path, a kept value, the native result of a nested call, a cancellation
    // token, or a collaborator the call's parameter type turns into a native value.
    private static List<object?> ArgumentsOf(JsonArray? declared, JsonObject request, string? fallback, JsonObject operation, List<Collaborator> collaborators)
    {
        var values = new List<object?>();
        var specs = declared ?? (fallback is null ? [] : new JsonArray(new JsonObject { ["from"] = fallback }));
        foreach (var argument in specs)
        {
            var spec = argument!.AsObject();
            if (spec["stub"] is JsonObject stub) { values.Add(StubOf(stub, request, collaborators)); continue; }
            if (spec["declared"] is JsonObject declaredSelection)
            {
                // A collaborator the suite declares as data: the selected member is itself an argument.
                var chosen = Select(request[declaredSelection["from"]!.GetValue<string>()], declaredSelection["path"]?.GetValue<string>());
                values.AddRange(ArgumentsOf(new JsonArray(chosen?.DeepClone()), request, null, operation, collaborators));
                continue;
            }
            if (spec["typed"] is JsonObject typedSelection)
            {
                values.Add(new TypedSpec(Select(request[typedSelection["from"]!.GetValue<string>()], typedSelection["path"]?.GetValue<string>())?.DeepClone()));
                continue;
            }
            if (spec["object"] is JsonObject bag)
            {
                values.Add(new ObjectSpec(bag.ToDictionary(entry => entry.Key,
                    entry => ArgumentsOf(new JsonArray(entry.Value!.DeepClone()), request, null, operation, collaborators)[0], StringComparer.OrdinalIgnoreCase)));
                continue;
            }
            if (spec["stubs"] is JsonObject stubs)
            {
                values.Add(new StubMap(stubs.ToDictionary(entry => entry.Key, entry => (Collaborator)StubOf(entry.Value!.AsObject(), request, collaborators), StringComparer.Ordinal)));
                continue;
            }
            if (spec["observer"] is JsonObject observer) { values.Add(ObserverOf(observer, collaborators)); continue; }
            if (spec["stream"] is JsonObject stream) { values.Add(StreamOf(stream, request, collaborators)); continue; }
            if (spec["clock"] is JsonObject clock) { values.Add(ClockOf(clock, request, collaborators)); continue; }
            if (spec["cancellation"] is JsonNode cancellation) { values.Add(CancellationOf(cancellation)); continue; }
            if (spec["call"] is JsonObject targeted && targeted["target"] is JsonObject callTarget)
            {
                // A call that names a target and member calls that member of the target's value.
                var targetValue = ArgumentsOf(new JsonArray(callTarget.DeepClone()), request, null, operation, collaborators)[0];
                var targetArguments = ArgumentsOf(targeted["arguments"]?.AsArray() ?? [], request, null, operation, collaborators);
                values.Add(CallOrRead(targetValue!.GetType(), targetValue, targeted["member"]!.GetValue<string>(), targetArguments, operation["providerProfileId"]!.GetValue<string>(), pure: false));
                continue;
            }
            if (spec["call"] is JsonObject call)
            {
                var operationId = operation["providerProfileId"]!.GetValue<string>();
                var module = call["providerModule"]?.GetValue<string>() ?? operation["providerModule"]!.GetValue<string>();
                var type = ResolveType(module) ?? throw new Fault("PROVIDER_NOT_RESOLVED", $"{operationId}: type {module}");
                var export = call["providerExport"]!.GetValue<string>();
                var nested = ArgumentsOf(call["arguments"]?.AsArray() ?? [], request, null, operation, collaborators);
                // An export that is not callable (a static property or field) is read, as the operation's own export is, when it takes no arguments.
                if (nested.Count == 0 && !Methods(type, export).Any() && StaticValue(type, export) is { } constant) { values.Add(constant()); continue; }
                var target = StaticTarget(type, export) ? null : Activator.CreateInstance(type);
                values.Add(Call(type, target, export, nested, operationId, pure: false));
                continue;
            }
            if (spec["from"]?.GetValue<string>() == "directory") { values.Add(DirectoryPath(request, spec["path"]!.GetValue<string>())); continue; }
            if (spec["from"]?.GetValue<string>() == "kept")
            {
                var path = spec["path"]!.GetValue<string>().Split('.');
                if (!Kept.TryGetValue(request["instance"]!.GetValue<string>(), out var kept) || !kept.TryGetValue(path[0], out var value))
                    throw new Fault("KEPT_NOT_DECLARED", path[0]);
                foreach (var member in path.Skip(1))
                    value = value switch
                    {
                        JsonObject node => node[member],
                        JsonArray items when int.TryParse(member, out var position) => items[position],
                        null => null,
                        System.Collections.IDictionary map => map.Contains(member) ? map[member] : null,
                        _ => value.GetType().GetProperty(member)?.GetValue(value)
                    };
                values.Add(value);
                continue;
            }
            if (spec["from"]?.GetValue<string>() == "instance")
            {
                var instance = request["instance"]!.GetValue<string>();
                if (!createdInstances.TryGetValue(instance, out var created)) throw new Fault("INSTANCE_NOT_CREATED", instance);
                values.Add(created);
                continue;
            }
            JsonNode? selected;
            if (spec.TryGetPropertyValue("literal", out var literal)) selected = literal?.DeepClone();
            else selected = Select(request[spec["from"]!.GetValue<string>()], spec["path"]?.GetValue<string>());
            values.Add(spec["encoding"]?.GetValue<string>() switch
            {
                "utf-8" => Encoding.UTF8.GetBytes(selected is JsonValue text && text.TryGetValue<string>(out var s) ? s : selected?.ToJsonString() ?? "null"),
                "json-text" => Encoding.UTF8.GetBytes(selected?.ToJsonString(Serializer) ?? "null"),
                "base64" => System.Convert.FromBase64String(selected?.GetValue<string>() ?? ""),
                "hex" => System.Convert.FromHexString(selected?.GetValue<string>() ?? ""),
                "path" => Path.GetFullPath(Path.Combine(Root, selected?.GetValue<string>() ?? "")),
                _ => selected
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

    // A type of a loaded assembly by its full name, or by an assembly-qualified name, which loads its assembly.
    private static Type? ResolveType(string name) =>
        AppDomain.CurrentDomain.GetAssemblies().Select(assembly => assembly.GetType(name, throwOnError: false)).FirstOrDefault(type => type is not null)
        ?? (name.Contains(',') ? Type.GetType(name, throwOnError: false) : null);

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
