using System.Collections;
using System.Collections.Specialized;
using System.Text.Json;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Controls;
using System.Windows.Media;

namespace ScenarioKernel.Wpf;

/// <summary>Generic native WPF realization for semantic collection presentation intents.</summary>
public sealed class AuthorityCollectionSurface : UserControl
{
    public static readonly DependencyProperty RowsProperty = DependencyProperty.Register(
        nameof(Rows), typeof(IEnumerable), typeof(AuthorityCollectionSurface), new PropertyMetadata(null, RowsChanged));
    public static readonly DependencyProperty IntentProperty = DependencyProperty.Register(
        nameof(Intent), typeof(string), typeof(AuthorityCollectionSurface), new PropertyMetadata("cards", Changed));
    public static readonly DependencyProperty FieldSpecProperty = DependencyProperty.Register(
        nameof(FieldSpec), typeof(string), typeof(AuthorityCollectionSurface), new PropertyMetadata(string.Empty, Changed));

    private INotifyCollectionChanged? _observable;
    public IEnumerable? Rows { get => (IEnumerable?)GetValue(RowsProperty); set => SetValue(RowsProperty, value); }
    public string Intent { get => (string)GetValue(IntentProperty); set => SetValue(IntentProperty, value); }
    public string FieldSpec { get => (string)GetValue(FieldSpecProperty); set => SetValue(FieldSpecProperty, value); }

    private static void Changed(DependencyObject value, DependencyPropertyChangedEventArgs args) => ((AuthorityCollectionSurface)value).Render();
    private static void RowsChanged(DependencyObject value, DependencyPropertyChangedEventArgs args)
    {
        var surface = (AuthorityCollectionSurface)value;
        if (surface._observable is not null) surface._observable.CollectionChanged -= surface.CollectionChanged;
        surface._observable = args.NewValue as INotifyCollectionChanged;
        if (surface._observable is not null) surface._observable.CollectionChanged += surface.CollectionChanged;
        surface.Render();
    }
    private void CollectionChanged(object? sender, NotifyCollectionChangedEventArgs args) => Render();

    private void Render()
    {
        var rows = (Rows ?? Array.Empty<object>()).OfType<AuthorityRow>().ToArray();
        AutomationProperties.SetItemStatus(this, JsonSerializer.Serialize(rows.Select(row => row.Values)));
        var fields = FieldSpec.Split(';', StringSplitOptions.RemoveEmptyEntries).Select(value => value.Split('|', 2)).Select(parts => (Id: parts[0], Label: parts.Length > 1 ? parts[1] : parts[0])).ToArray();
        if (Intent == "metrics") { Content = Metrics(rows, fields); return; }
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
                copy.Children.Add(new TextBlock { Text = value, FontWeight = fieldIndex == 0 ? FontWeights.SemiBold : FontWeights.Normal, TextWrapping = TextWrapping.Wrap });
                card.Children.Add(copy);
                if (Intent == "lineage" && fieldIndex < fields.Length - 1) card.Children.Add(new TextBlock { Text = "→", Foreground = Brush("#2563EB"), FontWeight = FontWeights.Bold, Margin = new Thickness(8, 6, 8, 0) });
            }
            stack.Children.Add(new Border { Padding = new Thickness(12), Margin = new Thickness(0, 0, 0, 9), CornerRadius = new CornerRadius(10), BorderThickness = Intent == "navigation" ? new Thickness(0) : new Thickness(1), BorderBrush = Brush("#E4E9F1"), Background = Intent == "navigation" && stack.Children.Count == 0 ? Brush("#EEF4FF") : Brushes.White, Child = card });
        }
        Content = stack;
    }

    private static UIElement Metrics(IReadOnlyList<AuthorityRow> rows, IReadOnlyList<(string Id, string Label)> fields)
    {
        var statusId = fields.FirstOrDefault(field => field.Id == "status").Id ?? (fields.Count > 0 ? fields[0].Id : "status");
        var counts = rows.GroupBy(row => row.Values.GetValueOrDefault(statusId, "unknown").ToLowerInvariant()).ToDictionary(group => group.Key, group => group.Count());
        var supported = counts.GetValueOrDefault("supported"); var partial = counts.GetValueOrDefault("partial"); var gaps = counts.GetValueOrDefault("unsupported") + counts.GetValueOrDefault("gap");
        var coverage = rows.Count == 0 ? 0 : (int)Math.Round((supported + partial * .5) / rows.Count * 100);
        var panel = new WrapPanel();
        panel.Children.Add(Metric(supported.ToString(), "Supported", "#EDF9F2", "#14804A")); panel.Children.Add(Metric(partial.ToString(), "Partial", "#FFF8E6", "#9A6700"));
        panel.Children.Add(Metric(gaps.ToString(), "Gaps", "#FFF0EE", "#B42318")); panel.Children.Add(Metric($"{coverage}%", "Evidence coverage", "#EEF4FF", "#1746B5")); return panel;
    }
    private static UIElement Metric(string value, string label, string background, string foreground) => new Border { Width = 128, Padding = new Thickness(11), Margin = new Thickness(0, 0, 9, 9), CornerRadius = new CornerRadius(10), Background = Brush(background), Child = new StackPanel { Children = { new TextBlock { Text = value, FontSize = 22, FontWeight = FontWeights.Bold, Foreground = Brush(foreground) }, new TextBlock { Text = label, FontSize = 11, Foreground = Brush(foreground) } } } };
    private static UIElement Badge(string value) => new Border { Width = 24, Height = 24, CornerRadius = new CornerRadius(12), Background = Brush("#2563EB"), Child = new TextBlock { Text = value, Foreground = Brushes.White, FontWeight = FontWeights.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } };
    private static SolidColorBrush Brush(string value) => new((Color)ColorConverter.ConvertFromString(value));
}
