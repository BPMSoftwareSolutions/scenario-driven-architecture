using System.Collections.ObjectModel;
using System.ComponentModel;
using System.Windows.Input;
using System.Net.Http;
using System.Runtime.CompilerServices;
using System.Text.Json.Nodes;
using ScenarioKernel.ProjectedConsumer;

namespace ScenarioKernelWpf;

public sealed class MainViewModel : INotifyPropertyChanged
{
    private readonly ProjectedConsumerClient _client;
    private readonly ObservationSourceClient _observationSourceClient;
    private readonly NestedCapabilityExecutor _nestedCapabilityExecutor;

    public ObservableCollection<string> Observations { get; } = new();
    public ICommand LoadLiveObservationsCommand { get; }
    public ICommand RunProjectedConsumerCommand { get; }
    private string _observationSourceUri = "https://localhost/observations";
    public string ObservationSourceUri
    {
        get => _observationSourceUri;
        set
        {
            if (_observationSourceUri == value) return;
            _observationSourceUri = value;
            OnPropertyChanged();
        }
    }

    private string _status = "Ready";
    public string Status
    {
        get => _status;
        private set
        {
            if (_status == value) return;
            _status = value;
            OnPropertyChanged();
        }
    }

    public event PropertyChangedEventHandler? PropertyChanged;

    public MainViewModel()
    {
        _client = ProjectedConsumerClient.CreateDefault();
        _observationSourceClient = new ObservationSourceClient(new HttpClient());
        _nestedCapabilityExecutor = new NestedCapabilityExecutor(_client);
        LoadLiveObservationsCommand = new AsyncRelayCommand(LoadLiveObservationsAsync);
        RunProjectedConsumerCommand = new AsyncRelayCommand(RunDefaultScenarioAsync);
    }

    public async Task LoadLiveObservationsAsync(CancellationToken cancellationToken = default)
    {
        Status = "Loading live observations";
        if (!Uri.TryCreate(ObservationSourceUri, UriKind.Absolute, out var source))
        {
            Status = "Observation source URI is invalid";
            return;
        }

        var value = await _observationSourceClient.ReadAsync(source, cancellationToken);
        Observations.Clear();
        if (value is JsonArray array)
        {
            foreach (var item in array)
            {
                Observations.Add(item?.ToJsonString() ?? "null");
            }
        }
        else if (value is not null)
        {
            Observations.Add(value.ToJsonString());
        }
        Status = "Live observations loaded";
    }

    public async Task RunDefaultScenarioAsync(CancellationToken cancellationToken = default)
    {
        Status = "Running projected consumer";
        var result = await _nestedCapabilityExecutor.ExecuteAsync(JsonNode.Parse("{}") ?? new JsonObject(), cancellationToken);
        Observations.Add(result.Disposition);
        Status = "Projected consumer completed";
    }

    private void OnPropertyChanged([CallerMemberName] string? propertyName = null) =>
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(propertyName));
}
