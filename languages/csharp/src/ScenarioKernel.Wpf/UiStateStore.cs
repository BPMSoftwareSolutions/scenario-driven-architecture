using System.ComponentModel;
using System.Text.Json.Nodes;

namespace ScenarioKernel.Wpf;

public sealed class UiStateStore : INotifyPropertyChanged
{
    private string _status = "Ready";
    private string _resultJson = string.Empty;
    private string _queryResultJson = string.Empty;
    private string _error = string.Empty;
    private bool _busy;
    private JsonNode? _result;
    private JsonNode? _queryResult;
    private JsonNode? _outcome;

    public UiStateStore(IEnumerable<UiStateBinding> bindings)
    {
        Inputs = new ObservableValueMap();
        Validation = new Dictionary<string, UiValidationRule>(StringComparer.Ordinal);
        foreach (var binding in bindings.Where(value => value.Source == "user-input")) Inputs[binding.StateId] = Convert.ToString(binding.InitialValue) ?? string.Empty;
    }

    public ObservableValueMap Inputs { get; }
    public bool Busy { get => _busy; set => Set(ref _busy, value, nameof(Busy)); }
    public string Status { get => _status; set => Set(ref _status, value, nameof(Status)); }
    public string Error { get => _error; set => Set(ref _error, value, nameof(Error)); }
    public string ResultJson { get => _resultJson; set => Set(ref _resultJson, value, nameof(ResultJson)); }
    public string QueryResultJson { get => _queryResultJson; set => Set(ref _queryResultJson, value, nameof(QueryResultJson)); }
    public JsonNode? Result { get => _result; set { _result = value; PropertyChanged?.Invoke(this, new(nameof(Result))); } }
    public JsonNode? QueryResult { get => _queryResult; set { _queryResult = value; PropertyChanged?.Invoke(this, new(nameof(QueryResult))); } }
    public JsonNode? Outcome { get => _outcome; set { _outcome = value; PropertyChanged?.Invoke(this, new(nameof(Outcome))); } }
    public IDictionary<string, UiValidationRule> Validation { get; }

    public object? Resolve(UiStateBinding binding) => binding.Source switch
    {
        "user-input" => Inputs[binding.StateId], "execution-busy" => Busy, "execution-status" => Status,
        "execution-error" => Error, "execution-result" => Result, "query-result" => QueryResult,
        "outcome" => AtPath(Outcome, binding.Path),
        _ => throw new InvalidOperationException($"MISSING_SDA_PLATFORM_CAPABILITY: state source '{binding.Source}'.")
    };

    public void UpdateInput(string stateId, string value)
    {
        Inputs[stateId] = value;
        foreach (var key in Validation.Where(pair => pair.Value.StateId == stateId).Select(pair => pair.Key).ToArray()) Validation.Remove(key);
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    internal static JsonNode? AtPath(JsonNode? source, string path) =>
        path.Split('.', StringSplitOptions.RemoveEmptyEntries).Aggregate(source, (current, segment) =>
            current is JsonArray array && int.TryParse(segment, out var index) ? index >= 0 && index < array.Count ? array[index] : null : current?[segment]);

    private void Set<T>(ref T field, T value, string property)
    {
        if (EqualityComparer<T>.Default.Equals(field, value)) return;
        field = value;
        PropertyChanged?.Invoke(this, new(property));
    }
}
