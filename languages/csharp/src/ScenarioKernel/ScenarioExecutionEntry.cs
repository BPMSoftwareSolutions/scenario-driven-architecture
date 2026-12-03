using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.RegularExpressions;
using ScenarioKernel.Contracts;

namespace ScenarioKernel;

/// <summary>
/// The scenario kernel at a JSON boundary.
///
/// <see cref="ExecuteAsync"/> runs the canonical execution vector over a
/// scenario declared as JSON and answers the ScenarioExecution as JSON;
/// <see cref="ExecuteGeneratedAsync"/> does the same through the projected
/// kernel. The three adapter-variable ports are delegates over JSON values, so
/// any host (or a declared stub) can serve them:
/// <list type="bullet">
/// <item>admit(contract, value) answers the admitted value. A refusal whose
/// leading code is CONTRACT_ADMISSION_REJECTED is the contract's rejection; any
/// other refusal is not an admission outcome and propagates.</item>
/// <item>resolve(event) answers the execution authority: an object whose
/// executionAuthorityId names it. The executor receives exactly that answer.</item>
/// <item>execute(authority, admittedInput) answers the candidate outcome.</item>
/// </list>
/// A contract reference crosses as {contractId, schemaId?, version?, digest?}
/// and an event as {eventId, executionAuthorityId, executionAuthorityVersion?,
/// executionAuthorityDigest?}: the members the scenario declares, nothing else.
/// </summary>
public static class ScenarioExecutionEntry
{
    public const string AdmissionRejected = "CONTRACT_ADMISSION_REJECTED";

    private static readonly JsonSerializerOptions Json = new(JsonSerializerDefaults.Web);
    private static readonly Regex LeadingCode = new("^[A-Z][A-Z0-9_]*", RegexOptions.CultureInvariant);

    public static async ValueTask<JsonObject> ExecuteAsync(
        JsonNode? scenario,
        JsonNode? options,
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> admit,
        Func<JsonNode?, ValueTask<JsonNode?>> resolve,
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> execute,
        Action<object>? observe = null,
        Func<DateTimeOffset>? wallClock = null)
    {
        var declared = ReadScenario(scenario);
        var ports = new Ports(admit, resolve, execute, observe);
        var kernel = new ScenarioKernel(ports, ports, ports, new DispositionResolver(), ports, wallClock);
        var execution = await kernel.ExecuteAsync(
            declared,
            Text(options, "executionId"),
            Text(options, "rootExecutionId"),
            options?["input"]?.DeepClone(),
            options?["parentExecutionId"]?.GetValue<string>());
        return ExecutionJson(execution);
    }

    public static async ValueTask<JsonObject> ExecuteGeneratedAsync(
        JsonNode? scenario,
        JsonNode? options,
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> admit,
        Func<JsonNode?, ValueTask<JsonNode?>> resolve,
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> execute,
        Action<object>? observe = null,
        Func<DateTimeOffset>? wallClock = null)
    {
        var declared = ReadScenario(scenario);
        var ports = new GeneratedPorts(admit, resolve, execute, observe);
        var kernel = new Generated.ScenarioKernel(ports, ports, ports, new Generated.DispositionResolver(), ports, wallClock);
        var execution = await kernel.ExecuteAsync(
            declared,
            new Generated.ExecuteOptions(
                Text(options, "executionId"),
                Text(options, "rootExecutionId"),
                options?["input"]?.DeepClone(),
                options?["parentExecutionId"]?.GetValue<string>()));
        return ExecutionJson(execution);
    }

    private static Scenario ReadScenario(JsonNode? scenario) =>
        scenario.Deserialize<Scenario>(Json) ?? throw new InvalidOperationException("SCENARIO_NOT_DECLARED");

    private static string Text(JsonNode? source, string member) =>
        source?[member]?.GetValue<string>() ?? throw new InvalidOperationException($"SCENARIO_EXECUTION_OPTION_MISSING: {member}");

    private static bool IsRejection(Exception error)
    {
        var code = error.GetType().GetProperty("Code")?.GetValue(error) as string;
        if (string.IsNullOrEmpty(code)) code = LeadingCode.Match(error.Message).Value;
        return string.Equals(code, AdmissionRejected, StringComparison.Ordinal);
    }

    private static JsonNode? Node(object? value) => value switch
    {
        null => null,
        JsonNode node => node.DeepClone(),
        _ => JsonSerializer.SerializeToNode(value, value.GetType(), Json)
    };

    private static JsonObject ContractJson(ContractReference contract) => Present(new JsonObject
    {
        ["contractId"] = contract.ContractId,
        ["schemaId"] = contract.SchemaId,
        ["version"] = contract.Version,
        ["digest"] = contract.Digest
    });

    private static JsonObject EventJson(ScenarioEvent scenarioEvent) => Present(new JsonObject
    {
        ["eventId"] = scenarioEvent.EventId,
        ["executionAuthorityId"] = scenarioEvent.ExecutionAuthorityId,
        ["executionAuthorityVersion"] = scenarioEvent.ExecutionAuthorityVersion,
        ["executionAuthorityDigest"] = scenarioEvent.ExecutionAuthorityDigest
    });

    private static JsonObject Present(JsonObject members)
    {
        foreach (var name in members.Where(member => member.Value is null).Select(member => member.Key).ToList())
            members.Remove(name);
        return members;
    }

    private static JsonObject ExecutionJson(ScenarioExecution execution) => new()
    {
        ["executionId"] = execution.ExecutionId,
        ["scenarioId"] = execution.ScenarioId,
        ["rootExecutionId"] = execution.RootExecutionId,
        ["parentExecutionId"] = execution.ParentExecutionId,
        ["input"] = Node(execution.Input),
        ["event"] = EventJson(execution.Event),
        ["outcome"] = Node(execution.Outcome),
        ["disposition"] = execution.Disposition
    };

    private static string AuthorityId(JsonNode? authority) =>
        authority is JsonObject source && source["executionAuthorityId"] is JsonValue identity && identity.TryGetValue<string>(out var text)
            ? text
            : string.Empty;

    private sealed class Ports(
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> admit,
        Func<JsonNode?, ValueTask<JsonNode?>> resolve,
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> execute,
        Action<object>? observe)
        : Execution.IContractValidator, Execution.IExecutionAuthorityResolver, Execution.ISemanticExecutor, Execution.IExecutionObserver
    {
        public async ValueTask<object?> AdmitAsync(ContractReference contract, object? value, CancellationToken cancellationToken = default)
        {
            try
            {
                return await admit(ContractJson(contract), Node(value));
            }
            catch (Exception error) when (IsRejection(error))
            {
                throw new Execution.ContractAdmissionException(error.Message, error);
            }
        }

        public async ValueTask<Execution.ExecutionAuthority> ResolveAsync(ScenarioEvent scenarioEvent, CancellationToken cancellationToken = default)
        {
            var authority = await resolve(EventJson(scenarioEvent));
            return new Execution.ExecutionAuthority(AuthorityId(authority), authority!);
        }

        public async ValueTask<object?> ExecuteAsync(Execution.ExecutionAuthority authority, object? admittedInput, CancellationToken cancellationToken = default) =>
            await execute(Node(authority.Handler), Node(admittedInput));

        public void Observe(Execution.ExecutionStepObservation observation) => observe?.Invoke(observation);
    }

    private sealed class GeneratedPorts(
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> admit,
        Func<JsonNode?, ValueTask<JsonNode?>> resolve,
        Func<JsonNode?, JsonNode?, ValueTask<JsonNode?>> execute,
        Action<object>? observe)
        : Generated.IContractValidator, Generated.IExecutionAuthorityResolver, Generated.ISemanticExecutor, Generated.IExecutionObserver
    {
        public async ValueTask<object?> AdmitAsync(ContractReference contract, object? value, CancellationToken cancellationToken = default)
        {
            try
            {
                return await admit(ContractJson(contract), Node(value));
            }
            catch (Exception error) when (IsRejection(error))
            {
                throw new Generated.ContractAdmissionException(error.Message, error);
            }
        }

        public async ValueTask<Generated.ExecutionAuthority> ResolveAsync(ScenarioEvent scenarioEvent, CancellationToken cancellationToken = default)
        {
            var authority = await resolve(EventJson(scenarioEvent));
            return new Generated.ExecutionAuthority(AuthorityId(authority), authority!);
        }

        public async ValueTask<object?> ExecuteAsync(Generated.ExecutionAuthority authority, object? admittedInput, CancellationToken cancellationToken = default) =>
            await execute(Node(authority.Handler), Node(admittedInput));

        public void Observe(Generated.ExecutionStepObservation observation) => observe?.Invoke(observation);
    }
}
