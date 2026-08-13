using System.Collections;
using System.Collections.Specialized;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;
using ScenarioKernel.Wpf;

namespace ScenarioKernel.Avalonia;

/// <summary>Generic native Avalonia realization for semantic collection presentation intents.</summary>
public sealed class AuthorityCollectionSurface : UserControl
{
    public static readonly StyledProperty<IEnumerable?> RowsProperty =
        AvaloniaProperty.Register<AuthorityCollectionSurface, IEnumerable?>(nameof(Rows));
    public static readonly StyledProperty<string> IntentProperty =
        AvaloniaProperty.Register<AuthorityCollectionSurface, string>(nameof(Intent), "cards");
    public static readonly StyledProperty<string> FieldSpecProperty =
        AvaloniaProperty.Register<AuthorityCollectionSurface, string>(nameof(FieldSpec), string.Empty);

    private INotifyCollectionChanged? _observable;

    public IEnumerable? Rows { get => GetValue(RowsProperty); set => SetValue(RowsProperty, value); }
    public string Intent { get => GetValue(IntentProperty); set => SetValue(IntentProperty, value); }
    public string FieldSpec { get => GetValue(FieldSpecProperty); set => SetValue(FieldSpecProperty, value); }

    /// <summary>Rows observed on the most recent render, read directly by the in-process native proof collector.</summary>
    public IReadOnlyList<AuthorityRow> ObservedRows { get; private set; } = Array.Empty<AuthorityRow>();

    static AuthorityCollectionSurface()
    {
        RowsProperty.Changed.AddClassHandler<AuthorityCollectionSurface>((surface, args) => surface.RowsChanged(args));
        IntentProperty.Changed.AddClassHandler<AuthorityCollectionSurface>((surface, _) => surface.Render());
        FieldSpecProperty.Changed.AddClassHandler<AuthorityCollectionSurface>((surface, _) => surface.Render());
    }

    private void RowsChanged(AvaloniaPropertyChangedEventArgs args)
    {
        if (_observable is not null) _observable.CollectionChanged -= CollectionChanged;
        _observable = args.NewValue as INotifyCollectionChanged;
        if (_observable is not null) _observable.CollectionChanged += CollectionChanged;
        Render();
    }
    private void CollectionChanged(object? sender, NotifyCollectionChangedEventArgs args) => Render();

    private void Render()
    {
        var rows = (Rows ?? Array.Empty<object>()).OfType<AuthorityRow>().ToArray();
        ObservedRows = rows;
        var fields = FieldSpec.Split(';', StringSplitOptions.RemoveEmptyEntries).Select(value => value.Split('|', 2))
            .Select(parts => (Id: parts[0], Label: parts.Length > 1 ? parts[1] : parts[0])).ToArray();
        if (Intent == "metrics") { Content = Metrics(rows, fields); return; }
        if (Intent == "tabular") { Content = Tabular(rows, fields); return; }
        var stack = new StackPanel(); var index = 1;
        foreach (var row in rows)
        {
            var card = new StackPanel { Orientation = Intent == "lineage" ? Orientation.Horizontal : Orientation.Vertical };
            if (Intent == "steps") card.Children.Add(Badge((index++).ToString()));
            for (var fieldIndex = 0; fieldIndex < fields.Length; fieldIndex++)
            {
                var field = fields[fieldIndex]; var value = row.Values.GetValueOrDefault(field.Id, string.Empty);
                var copy = new StackPanel { MinWidth = fieldIndex == 0 ? 190 : 120 };
                if (fieldIndex > 0) copy.Children.Add(new TextBlock { Text = field.Label, FontSize = 10, Foreground = Brush("#6C768B") });
                copy.Children.Add(new TextBlock { Text = value, FontWeight = fieldIndex == 0 ? FontWeight.SemiBold : FontWeight.Normal, TextWrapping = TextWrapping.Wrap });
                card.Children.Add(copy);
                if (Intent == "lineage" && fieldIndex < fields.Length - 1) card.Children.Add(new TextBlock { Text = "→", Foreground = Brush("#2563EB"), FontWeight = FontWeight.Bold, Margin = new Thickness(8, 6, 8, 0) });
            }
            stack.Children.Add(new Border { Padding = new Thickness(12), Margin = new Thickness(0, 0, 0, 9), CornerRadius = new CornerRadius(10), BorderThickness = Intent == "navigation" ? new Thickness(0) : new Thickness(1), BorderBrush = Brush("#E4E9F1"), Background = Intent == "navigation" && stack.Children.Count == 0 ? Brush("#EEF4FF") : Brushes.White, Child = card });
        }
        Content = stack;
    }

    private static Control Tabular(IReadOnlyList<AuthorityRow> rows, IReadOnlyList<(string Id, string Label)> fields)
    {
        var grid = new Grid();
        for (var column = 0; column < fields.Count; column++) grid.ColumnDefinitions.Add(new ColumnDefinition { Width = GridLength.Star });
        grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
        for (var column = 0; column < fields.Count; column++)
        {
            var header = new TextBlock { Text = fields[column].Label, FontWeight = FontWeight.SemiBold, Padding = new Thickness(10, 8), Background = Brush("#EEF1F6") };
            Grid.SetRow(header, 0); Grid.SetColumn(header, column); grid.Children.Add(header);
        }
        var rowIndex = 1;
        foreach (var row in rows)
        {
            grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
            for (var column = 0; column < fields.Count; column++)
            {
                var cell = new TextBlock { Text = row.Values.GetValueOrDefault(fields[column].Id, string.Empty), Padding = new Thickness(10, 7), TextWrapping = TextWrapping.Wrap };
                Grid.SetRow(cell, rowIndex); Grid.SetColumn(cell, column); grid.Children.Add(cell);
            }
            rowIndex++;
        }
        return new Border { BorderBrush = Brush("#DDE3EC"), BorderThickness = new Thickness(1), CornerRadius = new CornerRadius(6), Child = grid };
    }

    private static Control Metrics(IReadOnlyList<AuthorityRow> rows, IReadOnlyList<(string Id, string Label)> fields)
    {
        var statusId = fields.FirstOrDefault(field => field.Id == "status").Id ?? (fields.Count > 0 ? fields[0].Id : "status");
        var counts = rows.GroupBy(row => row.Values.GetValueOrDefault(statusId, "unknown").ToLowerInvariant()).ToDictionary(group => group.Key, group => group.Count());
        var supported = counts.GetValueOrDefault("supported"); var partial = counts.GetValueOrDefault("partial"); var gaps = counts.GetValueOrDefault("unsupported") + counts.GetValueOrDefault("gap");
        var coverage = rows.Count == 0 ? 0 : (int)Math.Round((supported + partial * .5) / rows.Count * 100);
        var panel = new WrapPanel();
        panel.Children.Add(Metric(supported.ToString(), "Supported", "#EDF9F2", "#14804A")); panel.Children.Add(Metric(partial.ToString(), "Partial", "#FFF8E6", "#9A6700"));
        panel.Children.Add(Metric(gaps.ToString(), "Gaps", "#FFF0EE", "#B42318")); panel.Children.Add(Metric($"{coverage}%", "Evidence coverage", "#EEF4FF", "#1746B5")); return panel;
    }
    private static Control Metric(string value, string label, string background, string foreground) => new Border { Width = 128, Padding = new Thickness(11), Margin = new Thickness(0, 0, 9, 9), CornerRadius = new CornerRadius(10), Background = Brush(background), Child = new StackPanel { Children = { new TextBlock { Text = value, FontSize = 22, FontWeight = FontWeight.Bold, Foreground = Brush(foreground) }, new TextBlock { Text = label, FontSize = 11, Foreground = Brush(foreground) } } } };
    private static Control Badge(string value) => new Border { Width = 24, Height = 24, CornerRadius = new CornerRadius(12), Background = Brush("#2563EB"), Child = new TextBlock { Text = value, Foreground = Brushes.White, FontWeight = FontWeight.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } };
    private static IBrush Brush(string value) => new SolidColorBrush(Color.Parse(value));
}
