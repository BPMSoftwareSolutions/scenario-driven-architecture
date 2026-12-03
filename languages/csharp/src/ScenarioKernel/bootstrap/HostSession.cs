using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Bootstrap;

/// <summary>
/// A refusal that carries an exit code ends the resident loop with it, after its
/// failed line; any other refusal fails that envelope alone (host-session port S5).
/// </summary>
public sealed class ResidentSessionFatal : Exception
{
    public ResidentSessionFatal(string code, string message, Exception? cause = null, int exitCode = 4)
        : base(message, cause)
    {
        Code = code;
        ExitCode = exitCode;
    }

    public string Code { get; }
    public int ExitCode { get; }
}

/// <summary>
/// The kernel's view of the session the host's provider carries (host-session port
/// S2-S5): one session for one envelope's work, settled when the work ends, and the
/// provider's own resources released once when the loop ends.
/// </summary>
public interface IHostSession
{
    Task<string> OpenAsync();
    Task SettleAsync(string session);
    Task CloseAsync();
}

/// <summary>
/// The delivery's session as one generic operation on the provider the host binds
/// to <see cref="PlatformCapabilityId"/> (ADR-0020; rules S1-S7 of
/// kernel/semantic-authority/execution/host-session-port.semantic-authority.json).
/// The binding resolves through the generic resolver; each operation is sent as
/// host-session-request.v1 and its host-session-result.v1 is mapped back. The
/// kernel opens no connection, pins no source and holds no credential.
/// </summary>
public sealed class HostSession : IHostSession
{
    public const string PlatformCapabilityId = "sda-kernel-host-session-port.v1";

    private readonly Func<string, string?, JsonNode?, JsonObject?, Task<JsonNode?>> send;

    public HostSession(Func<string, string?, JsonNode?, JsonObject?, Task<JsonNode?>> send) => this.send = send;

    /// <summary>
    /// The session the host's provider authority binds to the port. With nothing
    /// bound, every operation refuses HOST_SESSION_PORT_NOT_BOUND:&lt;operation&gt;: the
    /// kernel has no built-in session and no fallback (S1).
    /// </summary>
    public static HostSession Resolve(string sdaRoot, string? providerAuthorityPath = null)
    {
        var resolved = MechanicRegistry.ResolvePlatformBinding(
            new JsonObject { ["platformCapabilityId"] = PlatformCapabilityId },
            sdaRoot, new Dictionary<string, GraphProvider>(), providerAuthorityPath: providerAuthorityPath);
        return new HostSession(async (operation, session, input, changeConfiguration) =>
        {
            if (resolved is not { } bound) throw new InvalidOperationException("HOST_SESSION_PORT_NOT_BOUND:" + operation);
            var request = new JsonObject { ["operation"] = operation };
            if (session is not null) request["session"] = session;
            if (input is not null) request["input"] = input.DeepClone();
            if (changeConfiguration is not null) request["configuration"] = changeConfiguration.DeepClone();
            var configuration = bound.Entry["configuration"] as JsonObject ?? new JsonObject();
            var context = new JsonObject { ["sdaRoot"] = sdaRoot };
            if (providerAuthorityPath is not null) context["providerAuthorityPath"] = providerAuthorityPath;
            return await bound.Mechanic((JsonObject)configuration.DeepClone(), request, context);
        });
    }

    /// <summary>One session for one envelope's work; the answer names it (S2).</summary>
    public async Task<string> OpenAsync() =>
        await send("open", null, null, null) is JsonObject { } opened && opened["session"] is JsonValue name
            && name.TryGetValue<string>(out var session) && session.Length > 0
            ? session
            : throw new InvalidOperationException("HOST_SESSION_RESULT_INVALID:open");

    /// <summary>A declared read on the session: declared-read-request.v1 in, declared-read-result.v1 out (S3).</summary>
    public async Task<JsonObject> ReadAsync(string session, JsonObject request) =>
        await send("read", session, request, null) is JsonObject { } read && read["recordsets"] is JsonArray
            ? read
            : throw new InvalidOperationException("DECLARED_READ_RESULT_INVALID:" + request["readId"]);

    /// <summary>A declared change on the session: the generic operation envelope in, the provider's result envelope out, unchanged (S4).</summary>
    public async Task<JsonObject> ChangeAsync(string session, JsonObject envelope, JsonObject? configuration = null) =>
        await send("change", session, envelope, configuration) as JsonObject
            ?? throw new InvalidOperationException("HOST_SESSION_RESULT_INVALID:change");

    /// <summary>The envelope's work on the session is over: the host reverts whatever it holds for it (S5).</summary>
    public async Task SettleAsync(string session) => await send("settle", session, null, null);

    /// <summary>The provider's own resources are released; the loop ends (S5).</summary>
    public async Task CloseAsync() => await send("close", null, null, null);
}

/// <summary>
/// A declared change is one generic provider operation (S4): the provider the
/// cell's binding names receives exactly {operation, input} under the binding's own
/// configuration, and its result envelope is the call's result unchanged. The
/// kernel interprets no change kind, receipt, transaction or grant; a provider's
/// failure is the call's refusal.
/// </summary>
public static class DeclaredChangeDispatch
{
    public static async Task<JsonObject> DispatchAsync(
        Func<JsonObject, JsonObject, Task<JsonObject>> provider, JsonObject? configuration, string operation, JsonNode? input)
    {
        var envelope = new JsonObject { ["operation"] = operation, ["input"] = input?.DeepClone() };
        var result = await provider((JsonObject)(configuration ?? new JsonObject()).DeepClone(), envelope)
            ?? throw new InvalidOperationException("DECLARED_CHANGE_RESULT_INVALID");
        return (JsonObject)result.DeepClone();
    }
}

/// <summary>
/// The resident loop's session over a host session (S5): each envelope's work is
/// opened and settled around the delivery's executor, and the provider is closed
/// once when the loop ends.
/// </summary>
public static class HostResidentSession
{
    /// <summary>The loop over a host session: framing, admission and refusal envelopes are the loop's (S6).</summary>
    public static async Task<int> ServeAsync(
        TextReader input, TextWriter output, int timeoutMs,
        Func<JsonObject, string, Task<JsonObject>> executor, IHostSession host)
    {
        var session = new Session(host);
        try
        {
            return await ResidentDelivery.RunAsync(new ResidentDeliveryRequest
            {
                BootConfiguration = RuntimeConfiguration.ReadKernelBootConfiguration(),
                Input = input,
                Output = output,
                Error = TextWriter.Null,
                TimeoutMs = timeoutMs,
                Session = session,
                SessionFactory = () => session,
                Executor = async (envelope, lease, _, _) =>
                {
                    try { return await executor(envelope, lease.Handle!); }
                    catch (Exception error) when (error is not ResidentSessionFatal
                        && error.GetType().GetProperty("ExitCode")?.GetValue(error) is int exitCode)
                    {
                        // A refusal that carries an exit code is fatal: the loop ends with it (S5).
                        var failure = KernelEntry.FailureOf(error);
                        throw new ResidentSessionFatal(failure.Code, error.Message, error, exitCode);
                    }
                }
            });
        }
        finally { await host.CloseAsync(); }
    }

    /// <summary>The loop's receipt at the JSON boundary: its exit, everything it wrote, and each written line parsed.</summary>
    public static async Task<JsonObject> ReceiptAsync(
        string? stdin, int? timeoutMs, Func<JsonObject, string, Task<JsonObject>> executor,
        Func<Task<string>> open, Func<string, Task> settle, Func<Task> close)
    {
        var host = new CallsHost(open, settle, close);
        var output = new StringWriter();
        var exit = await ServeAsync(new StringReader(stdin ?? string.Empty), output, timeoutMs ?? 600000, executor, host);
        var text = output.ToString().Replace("\r\n", "\n");
        var lines = new JsonArray();
        foreach (var line in text.Split('\n', StringSplitOptions.RemoveEmptyEntries)) lines.Add(JsonNode.Parse(line));
        return new JsonObject { ["exit"] = exit, ["stdout"] = text, ["lines"] = lines };
    }

    private sealed class CallsHost(Func<Task<string>> open, Func<string, Task> settle, Func<Task> close) : IHostSession
    {
        public Task<string> OpenAsync() => open();
        public Task SettleAsync(string session) => settle(session);
        public Task CloseAsync() => close();
    }

    private sealed class Session(IHostSession host) : IResidentSession
    {
        public async Task<ResidentEnvelopeLease> BeginEnvelopeAsync(CancellationToken cancellationToken)
        {
            var handle = await host.OpenAsync();
            return new ResidentEnvelopeLease
            {
                Handle = handle,
                SetupMs = 0,
                CompleteAsync = _ => host.SettleAsync(handle)
            };
        }

        public ValueTask DisposeAsync() => ValueTask.CompletedTask;
    }
}

/// <summary>
/// The declared-change executor a delivery's graph cells use (S4): each change is
/// sent on a host session as the generic {operation, input} envelope, and the
/// provider's result envelope comes back unchanged. A change outside a resident
/// envelope opens its own session and settles it; with nothing bound it refuses
/// HOST_SESSION_PORT_NOT_BOUND:&lt;operation&gt;. The kernel interprets no change.
/// </summary>
public static class HostChanges
{
    public static DeclaredChangeExecution Create(string sdaRoot, string? providerAuthorityPath, string? session = null)
    {
        var host = new Lazy<HostSession>(() => HostSession.Resolve(sdaRoot, providerAuthorityPath));
        return async (configuration, envelope, cancellationToken) =>
        {
            var operation = envelope["operation"]?.GetValue<string>() ?? throw new InvalidOperationException("DECLARED_CHANGE_OPERATION_MISSING");
            var opened = session ?? await host.Value.OpenAsync();
            try
            {
                return await DeclaredChangeDispatch.DispatchAsync(
                    async (changeConfiguration, sent) => await host.Value.ChangeAsync(opened, sent, changeConfiguration), configuration, operation, envelope["input"]);
            }
            finally { if (session is null) await host.Value.SettleAsync(opened); }
        };
    }
}
