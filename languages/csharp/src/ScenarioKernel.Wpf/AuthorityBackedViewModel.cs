using System.Collections.ObjectModel;
using System.ComponentModel;
using System.IO;
using System.Windows.Input;

namespace ScenarioKernel.Wpf;

/// <summary>Disposable WPF embodiment over an admitted semantic application graph.</summary>
public class AuthorityBackedViewModel : INotifyPropertyChanged
{
    private readonly Dictionary<string, AuthorityCommand> _commands = new(StringComparer.Ordinal);
    private readonly Dictionary<string, AuthorityCommand> _operationCommands = new(StringComparer.Ordinal);
    private readonly UiStateStore _state;
    private readonly UiActionDispatcher _dispatcher;

    protected AuthorityBackedViewModel(string bindingPath, string uiAuthorityPath)
    {
        Application = ConsumerUiApplication.AdmitAuthority(ResolvePath(uiAuthorityPath));
        _state = new UiStateStore(Application.Interaction.StateBindings);
        var collections = new UiCollectionProjector(Application.Interaction.Collections, Application.Interaction.StateBindings);
        var executor = new UiOperationExecutor(ResolvePath(bindingPath), _state, Application.Interaction, collections);
        _dispatcher = new UiActionDispatcher(Application.Interaction, _state, executor);
        foreach (var action in Application.Interaction.Actions)
            _commands[action.ActionId] = new AuthorityCommand(token => _dispatcher.Dispatch(action.ActionId, token), () => _dispatcher.IsAvailable(action));
        foreach (var input in Application.Interaction.Inputs.Where(value => !string.IsNullOrWhiteSpace(value.CommitOperationId)))
        {
            var operation = Application.Interaction.Operations.SingleOrDefault(value => value.OperationId == input.CommitOperationId)
                ?? throw new InvalidOperationException($"Unknown input commit operation '{input.CommitOperationId}'.");
            _operationCommands[input.CommitOperationId] = new AuthorityCommand(token => executor.Execute(operation, token), () => !_state.Busy);
        }
        Collections = collections.Collections;
        _state.PropertyChanged += StatePropertyChanged;
    }

    public ConsumerUiApplication Application { get; }
    public ObservableValueMap Inputs => _state.Inputs;
    public IReadOnlyDictionary<string, ICommand> Commands => _commands.ToDictionary(pair => pair.Key, pair => (ICommand)pair.Value, StringComparer.Ordinal);
    public IReadOnlyDictionary<string, ICommand> OperationCommands => _operationCommands.ToDictionary(pair => pair.Key, pair => (ICommand)pair.Value, StringComparer.Ordinal);
    public IReadOnlyDictionary<string, ObservableCollection<AuthorityRow>> Collections { get; }
    public ObservableValueMap StateValues { get; } = new();
    public string Status => _state.Status;
    public string ResultJson => _state.ResultJson;
    public string QueryResultJson => _state.QueryResultJson;
    public string Error => _state.Error;
    public bool IsBusy => _state.Busy;

    public event PropertyChangedEventHandler? PropertyChanged;

    public Task InvokeCommandAsync(string actionId, CancellationToken cancellationToken = default) => _dispatcher.Dispatch(actionId, cancellationToken);

    private void StatePropertyChanged(object? sender, PropertyChangedEventArgs args)
    {
        var projectedName = args.PropertyName == nameof(UiStateStore.Busy) ? nameof(IsBusy) : args.PropertyName;
        foreach (var binding in Application.Interaction.StateBindings.Where(value => value.Source != "user-input"))
            StateValues[binding.StateId] = _state.Resolve(binding)?.ToString() ?? string.Empty;
        PropertyChanged?.Invoke(this, new PropertyChangedEventArgs(projectedName));
        if (args.PropertyName == nameof(UiStateStore.Busy))
        {
            foreach (var command in _commands.Values) command.Refresh();
            foreach (var command in _operationCommands.Values) command.Refresh();
        }
    }

    private static string ResolvePath(string value) => Path.IsPathRooted(value) ? value : Path.Combine(AppContext.BaseDirectory, value);
}
