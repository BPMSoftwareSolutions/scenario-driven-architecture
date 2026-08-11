using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Wpf;

public sealed class UiOperationExecutor
{
    private static readonly JsonSerializerOptions IndentedJson = new() { WriteIndented = true };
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

    private static JsonObject ReadObject(string path) => JsonNode.Parse(File.ReadAllText(path)) as JsonObject
        ?? throw new InvalidOperationException($"Document '{path}' is not an object.");
    private static JsonNode? ParseParameter(string value)
    {
        var trimmed = value.Trim();
        return (trimmed.StartsWith('[') && trimmed.EndsWith(']')) || (trimmed.StartsWith('{') && trimmed.EndsWith('}'))
            ? JsonNode.Parse(trimmed) : JsonValue.Create(value);
    }
}
