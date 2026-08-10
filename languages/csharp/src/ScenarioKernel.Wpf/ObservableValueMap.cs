using System.ComponentModel;

namespace ScenarioKernel.Wpf;

/// <summary>Domain-neutral observable state addressed only by authority identifiers.</summary>
public sealed class ObservableValueMap : INotifyPropertyChanged
{
    private readonly Dictionary<string, string> _values = new(StringComparer.Ordinal);

    public string this[string key]
    {
        get => _values.GetValueOrDefault(key, string.Empty);
        set
        {
            if (string.Equals(this[key], value, StringComparison.Ordinal)) return;
            _values[key] = value;
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs("Item[]"));
            PropertyChanged?.Invoke(this, new PropertyChangedEventArgs($"Item[{key}]"));
        }
    }

    public event PropertyChangedEventHandler? PropertyChanged;
}
