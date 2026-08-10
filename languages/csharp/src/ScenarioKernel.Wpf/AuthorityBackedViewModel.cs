using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Windows.Input;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Wpf;

/// <summary>
/// Generic admitted WPF runtime. Consumer projections provide only authority paths;
/// all command, state, binding, cancellation, query, and collection mechanics live here.
/// </summary>
public class AuthorityBackedViewModel : INotifyPropertyChanged
{
    private static readonly JsonSerializerOptions IndentedJson = new() { WriteIndented = true };
    private readonly string _bindingPath;
    private readonly JsonObject _uiAuthority;
    private readonly Dictionary<string, AuthorityCommand> _commands = new(StringComparer.Ordinal);
    private readonly Dictionary<string, ObservableCollection<AuthorityRow>> _collections = new(StringComparer.Ordinal);
    private CancellationTokenSource? _activeExecution;
    private JsonNode? _outcome;
    private string _status = "Ready";
    private string _resultJson = string.Empty;
    private string _queryResultJson = string.Empty;
    private string _error = string.Empty;
    private bool _isBusy;

    protected AuthorityBackedViewModel(string bindingPath, string uiAuthorityPath)
    {
        _bindingPath = ResolvePath(bindingPath);
        _uiAuthority = ReadObject(ResolvePath(uiAuthorityPath));
        Inputs = new ObservableValueMap();
        InitializeElements();
        InitializeCommands();
    }

    public ObservableValueMap Inputs { get; }

    public IReadOnlyDictionary<string, ICommand> Commands =>
        _commands.ToDictionary(pair => pair.Key, pair => (ICommand)pair.Value, StringComparer.Ordinal);

    public IReadOnlyDictionary<string, ObservableCollection<AuthorityRow>> Collections => _collections;

    public string Status
    {
        get => _status;
        private set => Set(ref _status, value, nameof(Status));
    }

    public string ResultJson
    {
        get => _resultJson;
        private set => Set(ref _resultJson, value, nameof(ResultJson));
    }

    public string QueryResultJson
    {
        get => _queryResultJson;
        private set => Set(ref _queryResultJson, value, nameof(QueryResultJson));
    }

    public string Error
    {
        get => _error;
        private set => Set(ref _error, value, nameof(Error));
    }

    public bool IsBusy
    {
        get => _isBusy;
        private set
        {
            if (!Set(ref _isBusy, value, nameof(IsBusy))) return;
            foreach (var command in _commands.Values) command.Refresh();
        }
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    /// <summary>
    /// Invokes one authority-declared action through the same dispatch path used by WPF bindings.
    /// This seam supports conformance tests and UI automation without introducing consumer behavior.
    /// </summary>
    public Task InvokeCommandAsync(string actionId, CancellationToken cancellationToken = default)
    {
        var action = Actions().SingleOrDefault(candidate => candidate["actionId"]?.GetValue<string>() == actionId)
            ?? throw new InvalidOperationException($"Unknown UI action '{actionId}'.");
        if (!ActionAvailable(action))
            throw new InvalidOperationException($"UI action '{actionId}' is not currently available.");
        return ExecuteDefinitionAsync(Operation(action), cancellationToken);
    }

    private static string ResolvePath(string value) =>
        Path.IsPathRooted(value) ? value : Path.Combine(AppContext.BaseDirectory, value);

    private static JsonObject ReadObject(string path) =>
        JsonNode.Parse(File.ReadAllText(path)) as JsonObject
        ?? throw new InvalidOperationException($"Authority document '{path}' is not an object.");

    private void InitializeElements()
    {
        foreach (var state in StateBindings())
        {
            if (state["source"]?.GetValue<string>() == "user-input")
            {
                var stateId = state["stateId"]!.GetValue<string>();
                Inputs[stateId] = state["initialValue"]?.GetValue<string>() ?? string.Empty;
            }
        }
        foreach (var collection in CollectionDefinitions())
            _collections[collection["collectionId"]!.GetValue<string>()] = [];
    }

    private void InitializeCommands()
    {
        foreach (var action in Actions())
        {
            var actionId = action["actionId"]!.GetValue<string>();
            var operation = Operation(action);
            _commands[actionId] = new AuthorityCommand(
                cancellationToken => ExecuteDefinitionAsync(operation, cancellationToken),
                () => ActionAvailable(action));
        }
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(nameof(Commands)));
    }

    private JsonObject Interaction => _uiAuthority["interactionAuthority"]!.AsObject();

    private IEnumerable<JsonObject> StateBindings() =>
        Interaction["stateBindings"]!.AsArray().Select(node => node!.AsObject());

    private IEnumerable<JsonObject> Actions() =>
        Interaction["actions"]!.AsArray().Select(node => node!.AsObject());

    private IEnumerable<JsonObject> CollectionDefinitions() =>
        Interaction["collections"]!.AsArray().Select(node => node!.AsObject());

    private JsonObject Operation(JsonObject action)
    {
        var operationId = action["operationId"]!.GetValue<string>();
        return Interaction["operations"]!.AsArray()
            .Select(node => node!.AsObject())
            .Single(operation => operation["operationId"]!.GetValue<string>() == operationId);
    }

    private bool ActionAvailable(JsonObject action)
    {
        var availability = action["availability"]!.AsObject();
        var stateId = availability["stateId"]!.GetValue<string>();
        var state = StateBindings().Single(binding => binding["stateId"]!.GetValue<string>() == stateId);
        object actual = state["source"]!.GetValue<string>() switch
        {
            "execution-busy" => IsBusy,
            "user-input" => Inputs[stateId],
            _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: availability state '{stateId}' is unsupported.")
        };
        var expectedNode = availability["value"]!;
        object expected = expectedNode.GetValueKind() switch
        {
            JsonValueKind.True => true,
            JsonValueKind.False => false,
            JsonValueKind.Number => expectedNode.GetValue<double>(),
            _ => expectedNode.GetValue<string>()
        };
        var equals = Equals(actual, expected);
        return availability["operator"]!.GetValue<string>() == "equals" ? equals : !equals;
    }

    private async Task ExecuteDefinitionAsync(JsonObject definition, CancellationToken requestedCancellation)
    {
        var kind = definition["kind"]!.GetValue<string>();
        if (kind == "cancel")
        {
            Status = "Cancelling";
            _activeExecution?.Cancel();
            return;
        }

        using var cancellation = CancellationTokenSource.CreateLinkedTokenSource(requestedCancellation);
        _activeExecution = cancellation;
        IsBusy = true;
        Error = string.Empty;
        try
        {
            if (kind == "load-fixture") LoadFixture(definition);
            else if (kind == "execute-capability") await ExecuteCapabilityAsync(definition, cancellation.Token);
            else if (kind == "execute-query") await ExecuteQueryAsync(definition, cancellation.Token);
            else throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: UI operation kind '{kind}' is unsupported.");
        }
        catch (OperationCanceledException)
        {
            Status = "Cancelled";
        }
        catch (Exception exception)
        {
            Error = exception.Message;
            Status = "Failed";
        }
        finally
        {
            _activeExecution = null;
            IsBusy = false;
        }
    }

    private void LoadFixture(JsonObject definition)
    {
        var binding = ReadObject(_bindingPath);
        var directory = Path.GetDirectoryName(_bindingPath)!;
        var fixturesPath = Path.GetFullPath(Path.Combine(directory, binding["fixtures"]!.GetValue<string>()));
        var fixtures = ReadObject(fixturesPath)["fixtures"]!.AsArray();
        var fixtureId = definition["fixtureId"]!.GetValue<string>();
        var fixture = fixtures.Select(node => node!.AsObject())
            .SingleOrDefault(candidate => candidate["fixtureId"]?.GetValue<string>() == fixtureId)
            ?? throw new InvalidOperationException($"Unknown fixture '{fixtureId}'.");
        Inputs[definition["targetStateId"]!.GetValue<string>()] = fixture["input"]!.ToJsonString(IndentedJson);
        Status = $"Loaded {fixtureId}";
    }

    private async Task ExecuteCapabilityAsync(JsonObject definition, CancellationToken cancellationToken)
    {
        var inputStateId = definition["inputStateId"]!.GetValue<string>();
        Validate(inputStateId);
        var input = JsonNode.Parse(Inputs[inputStateId])
            ?? throw new InvalidOperationException($"Input state '{inputStateId}' is empty.");
        Status = "Executing";
        var result = await AdmittedConsumerPlatform.ExecuteAsync(_bindingPath, input, cancellationToken);
        _outcome = result.Outcome?.DeepClone();
        ResultJson = result.ToJsonObject().ToJsonString(IndentedJson);
        QueryResultJson = string.Empty;
        Status = result.Disposition;
        RefreshCollections();
    }

    private async Task ExecuteQueryAsync(JsonObject definition, CancellationToken cancellationToken)
    {
        if (_outcome is null) throw new InvalidOperationException("A capability outcome is required before a query can execute.");
        var parameters = new JsonObject();
        foreach (var bindingNode in definition["parameterBindings"]?.AsArray() ?? [])
        {
            var binding = bindingNode!.AsObject();
            parameters[binding["parameter"]!.GetValue<string>()] = ParseParameter(Inputs[binding["stateId"]!.GetValue<string>()]);
        }
        Status = "Querying";
        var result = await AdmittedConsumerPlatform.QueryAsync(
            _bindingPath,
            _outcome.DeepClone(),
            definition["queryId"]!.GetValue<string>(),
            parameters,
            cancellationToken);
        QueryResultJson = result?.ToJsonString(IndentedJson) ?? "null";
        Status = "Query completed";
    }

    private static JsonNode? ParseParameter(string value)
    {
        var trimmed = value.Trim();
        if ((trimmed.StartsWith('[') && trimmed.EndsWith(']')) ||
            (trimmed.StartsWith('{') && trimmed.EndsWith('}')))
        {
            return JsonNode.Parse(trimmed);
        }
        return JsonValue.Create(value);
    }

    private void Validate(string stateId)
    {
        foreach (var validation in Interaction["validation"]!.AsArray()
                     .Select(node => node!.AsObject())
                     .Where(candidate => candidate["stateId"]!.GetValue<string>() == stateId))
        {
            var value = Inputs[stateId];
            var rule = validation["rule"]!.GetValue<string>();
            var valid = rule switch
            {
                "required" => !string.IsNullOrWhiteSpace(value),
                "json" => IsJson(value),
                _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: validation rule '{rule}' is unsupported.")
            };
            if (!valid) throw new InvalidOperationException(validation["message"]!.GetValue<string>());
        }
    }

    private static bool IsJson(string value)
    {
        try
        {
            return JsonNode.Parse(value) is not null;
        }
        catch (JsonException)
        {
            return false;
        }
    }

    private void RefreshCollections()
    {
        foreach (var definition in CollectionDefinitions())
        {
            var collection = _collections[definition["collectionId"]!.GetValue<string>()];
            collection.Clear();
            var stateId = definition["stateId"]!.GetValue<string>();
            var state = StateBindings().Single(binding => binding["stateId"]!.GetValue<string>() == stateId);
            if (AtPath(_outcome, state["path"]!.GetValue<string>()) is not JsonArray rows) continue;
            foreach (var row in rows)
            {
                var values = new Dictionary<string, string>(StringComparer.Ordinal);
                foreach (var columnNode in definition["fields"]!.AsArray())
                {
                    var column = columnNode!.AsObject();
                    values[column["fieldId"]!.GetValue<string>()] = Display(AtPath(row, column["path"]!.GetValue<string>()));
                }
                collection.Add(new AuthorityRow(values));
            }
        }
    }

    private static JsonNode? AtPath(JsonNode? source, string path) =>
        path.Split('.', StringSplitOptions.RemoveEmptyEntries)
            .Aggregate(source, (current, segment) =>
                current is JsonArray array && int.TryParse(segment, out var index) ? array[index] : current?[segment]);

    private static string Display(JsonNode? value) => value switch
    {
        null => string.Empty,
        JsonValue scalar => scalar.ToString(),
        _ => value.ToJsonString()
    };

    private bool Set<T>(ref T field, T value, string property)
    {
        if (EqualityComparer<T>.Default.Equals(field, value)) return false;
        field = value;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(property));
        return true;
    }
}
