namespace ScenarioKernel.Wpf;

public sealed class UiActionDispatcher
{
    private readonly IReadOnlyDictionary<string, UiAction> _actions;
    private readonly IReadOnlyDictionary<string, UiOperation> _operations;
    private readonly IReadOnlyDictionary<string, UiStateBinding> _stateBindings;

    public UiActionDispatcher(InteractionAuthority interaction, UiStateStore state, UiOperationExecutor executor)
    {
        Interaction = interaction;
        State = state;
        Executor = executor;
        _actions = interaction.Actions.ToDictionary(value => value.ActionId, StringComparer.Ordinal);
        _operations = interaction.Operations.ToDictionary(value => value.OperationId, StringComparer.Ordinal);
        _stateBindings = interaction.StateBindings.ToDictionary(value => value.StateId, StringComparer.Ordinal);
    }

    public InteractionAuthority Interaction { get; }
    public UiStateStore State { get; }
    public UiOperationExecutor Executor { get; }

    public bool IsAvailable(UiAction action) => action.IsAvailable(State, _stateBindings);

    public Task Dispatch(string actionId, CancellationToken cancellationToken = default)
    {
        if (!_actions.TryGetValue(actionId, out var action)) throw new InvalidOperationException($"Unknown UI action '{actionId}'.");
        if (!IsAvailable(action)) throw new InvalidOperationException($"UI action '{actionId}' is not currently available.");
        return Executor.Execute(_operations[action.OperationId], cancellationToken);
    }
}
