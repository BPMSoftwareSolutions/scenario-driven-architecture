using System.IO;
using System.Net.Http;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Wpf;

public sealed class UiOperationExecutor
{
    private static readonly JsonSerializerOptions IndentedJson = new() { WriteIndented = true };
    private static readonly HttpClient Http = new();
    private CancellationTokenSource? _activeExecution;

    public UiOperationExecutor(string bindingPath, UiStateStore state, InteractionAuthority interaction, UiCollectionProjector collectionProjector)
    {
        BindingPath = bindingPath;
        State = state;
        Interaction = interaction;
        CollectionProjector = collectionProjector;
    }

    public string BindingPath { get; }
    public UiStateStore State { get; }
    public InteractionAuthority Interaction { get; }
    public UiCollectionProjector CollectionProjector { get; }

    public async Task Execute(UiOperation operation, CancellationToken requestedCancellation = default)
    {
        if (operation is CancelOperation)
        {
            State.Status = "Cancelling";
            _activeExecution?.Cancel();
            return;
        }
        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(requestedCancellation);
        _activeExecution = cancellation;
        State.Busy = true;
        State.Error = string.Empty;
        try
        {
            switch (operation)
            {
                case LoadFixtureOperation load: LoadFixture(load); break;
                case ExecuteCapabilityOperation capability: await ExecuteCapability(capability, cancellation.Token); break;
                case ExecuteQueryOperation query: await ExecuteQuery(query, cancellation.Token); break;
                case ResolveInputOperation resolution: await ResolveInput(resolution, cancellation.Token); break;
                default: throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: UI operation kind '{operation.Kind}'.");
            }
        }
        catch (OperationCanceledException) { State.Status = "Cancelled"; }
        catch (Exception exception) { State.Error = exception.Message; State.Status = "Failed"; }
        finally { _activeExecution = null; State.Busy = false; }
    }

    private void LoadFixture(LoadFixtureOperation operation)
    {
        var binding = ReadObject(BindingPath);
        var directory = Path.GetDirectoryName(BindingPath)!;
        var fixturesPath = Path.GetFullPath(Path.Combine(directory, binding["fixtures"]!.GetValue<string>()));
        var fixtures = ReadObject(fixturesPath)["fixtures"]!.AsArray();
        var fixture = fixtures.Select(node => node!.AsObject())
            .SingleOrDefault(candidate => candidate["fixtureId"]?.GetValue<string>() == operation.FixtureId)
            ?? throw new InvalidOperationException($"Unknown fixture '{operation.FixtureId}'.");
        State.UpdateInput(operation.TargetStateId, fixture["input"]!.ToJsonString(IndentedJson));
        State.Status = $"Loaded {operation.FixtureId}";
    }

    private async Task ExecuteCapability(ExecuteCapabilityOperation operation, CancellationToken cancellationToken)
    {
        foreach (var validation in Interaction.Validation.Where(value => value.StateId == operation.InputStateId))
            if (!validation.Evaluate(State.Inputs[operation.InputStateId])) throw new InvalidOperationException(validation.Message);
        var input = JsonNode.Parse(State.Inputs[operation.InputStateId])
            ?? throw new InvalidOperationException($"Input state '{operation.InputStateId}' is empty.");
        State.Status = "Executing";
        var result = await AdmittedConsumerPlatform.ExecuteAsync(BindingPath, input, cancellationToken);
        State.Outcome = result.Outcome?.DeepClone();
        State.Result = result.ToJsonObject();
        State.ResultJson = State.Result.ToJsonString(IndentedJson);
        State.QueryResult = null;
        State.QueryResultJson = string.Empty;
        foreach (var binding in operation.TargetBindings)
        {
            var value = UiStateStore.AtPath(State.Outcome, binding.Path);
            State.UpdateInput(binding.StateId, value is JsonValue scalar && scalar.TryGetValue<string>(out var stringValue)
                ? stringValue : value?.ToJsonString(IndentedJson) ?? string.Empty);
        }
        State.Status = result.Outcome is null ? result.Disposition : "Completed";
        CollectionProjector.Project(State.Outcome);
    }

    private async Task ExecuteQuery(ExecuteQueryOperation operation, CancellationToken cancellationToken)
    {
        if (State.Outcome is null) throw new InvalidOperationException("A capability outcome is required before a query can execute.");
        var parameters = new JsonObject();
        foreach (var binding in operation.ParameterBindings) parameters[binding.Parameter] = ParseParameter(State.Inputs[binding.StateId]);
        State.Status = "Querying";
        var result = await AdmittedConsumerPlatform.QueryAsync(BindingPath, State.Outcome.DeepClone(), operation.QueryId, parameters, cancellationToken);
        State.QueryResult = result?.DeepClone();
        State.QueryResultJson = result?.ToJsonString(IndentedJson) ?? "null";
        State.Status = "Query completed";
    }

    private async Task ResolveInput(ResolveInputOperation operation, CancellationToken cancellationToken)
    {
        State.Status = "Importing";
        var operationJson = new JsonObject
        {
            ["authorityRef"] = operation.AuthorityRef,
            ["authorityDigest"] = operation.AuthorityDigest,
            ["recipeId"] = operation.RecipeId,
            ["sourceBindings"] = new JsonArray(operation.SourceBindings.Select(binding => (JsonNode)new JsonObject
                { ["role"] = binding.Role, ["stateId"] = binding.StateId }).ToArray()),
            ["targetBindings"] = new JsonArray(operation.TargetBindings.Select(binding => (JsonNode)new JsonObject
                { ["role"] = binding.Role, ["stateId"] = binding.StateId }).ToArray())
        };
        var sources = new JsonObject();
        foreach (var binding in operation.SourceBindings) sources[binding.StateId] = State.Inputs[binding.StateId];
        var payload = new JsonObject { ["operation"] = operationJson, ["sources"] = sources };
        var origin = Environment.GetEnvironmentVariable("SDA_UI_PLATFORM_ORIGIN") ?? "http://127.0.0.1:43137";
        using var content = new StringContent(payload.ToJsonString(), Encoding.UTF8, "application/json");
        using var response = await Http.PostAsync(new Uri(new Uri(origin), "/__sda/api/resolve-input"), content, cancellationToken);
        var responseText = await response.Content.ReadAsStringAsync(cancellationToken);
        var resolution = JsonNode.Parse(responseText) as JsonObject ?? throw new InvalidOperationException("Input resolution returned an invalid response.");
        if (!response.IsSuccessStatusCode) throw new InvalidOperationException(resolution["error"]?.GetValue<string>() ?? responseText);
        var outputs = resolution["outputs"] as JsonObject ?? throw new InvalidOperationException("Input resolution returned no outputs.");
        foreach (var binding in operation.TargetBindings)
        {
            var value = outputs[binding.Role];
            State.UpdateInput(binding.StateId, value is JsonValue scalar && scalar.TryGetValue<string>(out var stringValue)
                ? stringValue : value?.ToJsonString(IndentedJson) ?? string.Empty);
        }
        State.Status = "Sources admitted";
    }

    private static JsonObject ReadObject(string path) => JsonNode.Parse(File.ReadAllText(path)) as JsonObject
        ?? throw new InvalidOperationException($"Document '{path}' is not an object.");
    private static JsonNode? ParseParameter(string value)
    {
        var trimmed = value.Trim();
        return (trimmed.StartsWith('[') && trimmed.EndsWith(']')) || (trimmed.StartsWith('{') && trimmed.EndsWith('}'))
            ? JsonNode.Parse(trimmed) : JsonValue.Create(value);
    }
}
