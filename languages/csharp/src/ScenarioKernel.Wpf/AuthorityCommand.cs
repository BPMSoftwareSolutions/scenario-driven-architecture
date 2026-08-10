using System.Windows.Input;

namespace ScenarioKernel.Wpf;

/// <summary>Generic command mechanic parameterized by one admitted authority definition.</summary>
public sealed class AuthorityCommand(
    Func<CancellationToken, Task> execute,
    Func<bool> canExecute) : ICommand
{
    public event EventHandler? CanExecuteChanged;

    public bool CanExecute(object? parameter) => canExecute();

    public async void Execute(object? parameter) => await execute(CancellationToken.None);

    public void Refresh() => CanExecuteChanged?.Invoke(this, EventArgs.Empty);
}
