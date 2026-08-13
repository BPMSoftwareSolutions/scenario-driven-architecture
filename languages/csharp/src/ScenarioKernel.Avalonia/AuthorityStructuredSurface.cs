using System.Text.Json.Nodes;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Layout;
using Avalonia.Media;

namespace ScenarioKernel.Avalonia;

/// <summary>Generic native Avalonia realization for structured semantic feedback.</summary>
public sealed class AuthorityStructuredSurface : UserControl
{
    public static readonly StyledProperty<string> JsonProperty =
        AvaloniaProperty.Register<AuthorityStructuredSurface, string>(nameof(Json), string.Empty);
    public static readonly StyledProperty<string> IntentProperty =
        AvaloniaProperty.Register<AuthorityStructuredSurface, string>(nameof(Intent), "plain");

    public string Json { get => GetValue(JsonProperty); set => SetValue(JsonProperty, value); }
    public string Intent { get => GetValue(IntentProperty); set => SetValue(IntentProperty, value); }

    static AuthorityStructuredSurface()
    {
        JsonProperty.Changed.AddClassHandler<AuthorityStructuredSurface>((surface, _) => surface.Render());
        IntentProperty.Changed.AddClassHandler<AuthorityStructuredSurface>((surface, _) => surface.Render());
    }

    public AuthorityStructuredSurface() => Render();

    private void Render()
    {
        JsonNode? value;
        try { value = string.IsNullOrWhiteSpace(Json) ? null : JsonNode.Parse(Json); }
        catch { value = JsonValue.Create(Json); }
        if (value is null) { Content = Empty(); return; }
        if (Intent == "proof" && value["executions"] is JsonArray executions) { Content = Proof(executions); return; }
        if (value is JsonObject map)
        {
            var grid = new Grid();
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(150) });
            grid.ColumnDefinitions.Add(new ColumnDefinition { Width = new GridLength(1, GridUnitType.Star) });
            var row = 0;
            foreach (var pair in map.Where(pair => pair.Value is JsonValue))
            {
                grid.RowDefinitions.Add(new RowDefinition { Height = GridLength.Auto });
                var key = new TextBlock { Text = Titleize(pair.Key), FontSize = 10, FontWeight = FontWeight.Bold, Foreground = Brush("#6C768B"), Margin = new Thickness(0, 4, 12, 8) };
                var item = new TextBlock { Text = pair.Value?.ToString() ?? string.Empty, FontWeight = FontWeight.SemiBold, TextWrapping = TextWrapping.Wrap, Margin = new Thickness(0, 4, 0, 8) };
                Grid.SetRow(key, row); Grid.SetColumn(key, 0); Grid.SetRow(item, row); Grid.SetColumn(item, 1); grid.Children.Add(key); grid.Children.Add(item); row++;
            }
            if (row > 0) { Content = grid; return; }
        }
        Content = new TextBox { Text = value.ToJsonString(new() { WriteIndented = true }), IsReadOnly = true, AcceptsReturn = true, TextWrapping = TextWrapping.Wrap, MinHeight = 110 };
    }

    private static Control Proof(JsonArray executions)
    {
        var panel = new WrapPanel(); var index = 1;
        foreach (var execution in executions.OfType<JsonObject>())
        {
            var badge = new Border { Width = 24, Height = 24, CornerRadius = new CornerRadius(12), Background = Brush("#2563EB"), Child = new TextBlock { Text = (index++).ToString(), Foreground = Brushes.White, FontWeight = FontWeight.Bold, HorizontalAlignment = HorizontalAlignment.Center, VerticalAlignment = VerticalAlignment.Center } };
            var copy = new StackPanel();
            copy.Children.Add(new TextBlock { Text = Titleize(execution["scenarioId"]?.ToString() ?? "Observed step"), FontWeight = FontWeight.SemiBold, TextWrapping = TextWrapping.Wrap });
            copy.Children.Add(new TextBlock { Text = execution["disposition"]?.ToString() ?? "observed", Foreground = Brush("#6C768B"), FontSize = 11 });
            var line = new StackPanel { Orientation = Orientation.Horizontal }; line.Children.Add(badge); line.Children.Add(new Border { Width = 9 }); line.Children.Add(copy);
            panel.Children.Add(new Border { Width = 225, MinHeight = 62, Padding = new Thickness(11), Margin = new Thickness(0, 0, 10, 10), CornerRadius = new CornerRadius(10), BorderThickness = new Thickness(1), BorderBrush = Brush("#E4E9F1"), Background = Brush("#F9FBFD"), Child = line });
        }
        return panel;
    }

    private static Control Empty() => new TextBlock { Text = "Available after capability execution.", Foreground = Brush("#6C768B"), FontSize = 12 };
    private static SolidColorBrush Brush(string value) => new(Color.Parse(value));
    private static string Titleize(string value) => System.Text.RegularExpressions.Regex.Replace(value.Replace('-', ' ').Replace('_', ' '), "([a-z0-9])([A-Z])", "$1 $2");
}
