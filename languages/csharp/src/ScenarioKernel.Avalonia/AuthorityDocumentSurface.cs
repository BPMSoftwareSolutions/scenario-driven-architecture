using System.Text.Json.Nodes;
using Avalonia;
using Avalonia.Controls;
using Avalonia.Controls.Primitives;
using Avalonia.Layout;
using Avalonia.Media;

namespace ScenarioKernel.Avalonia;

/// <summary>Generic native surface for an authority-backed HTML document.</summary>
public sealed class AuthorityDocumentSurface : UserControl
{
    public static readonly StyledProperty<string> HtmlProperty =
        AvaloniaProperty.Register<AuthorityDocumentSurface, string>(nameof(Html), string.Empty);

    public string Html { get => GetValue(HtmlProperty); set => SetValue(HtmlProperty, value); }

    static AuthorityDocumentSurface() =>
        HtmlProperty.Changed.AddClassHandler<AuthorityDocumentSurface>((surface, args) => surface.Render(args.NewValue as string));

    public AuthorityDocumentSurface() => Render(Html);

    private void Render(string? json)
    {
        var document = new StackPanel { Margin = new Thickness(64, 48) };
        if (!string.IsNullOrWhiteSpace(json) && JsonNode.Parse(json) is JsonObject model && model["blocks"] is JsonArray blocks)
            foreach (var block in blocks.OfType<JsonObject>()) Append(document.Children, block);
        Content = new ScrollViewer
        {
            Content = new Border { Background = Brushes.White, Child = document },
            VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled,
            Background = new SolidColorBrush(Color.FromRgb(216, 216, 216))
        };
    }

    private static void Append(Controls target, JsonObject block)
    {
        var kind = block["kind"]?.GetValue<string>() ?? "paragraph";
        if (kind == "identity")
        {
            var section = new StackPanel { HorizontalAlignment = HorizontalAlignment.Center, Margin = new Thickness(0, 0, 0, 12) };
            section.Children.Add(Text(block["primary"]?.ToString(), 30, FontWeight.Bold, "#1F4E79"));
            section.Children.Add(Text(block["secondary"]?.ToString(), 17, FontWeight.Bold, "#1F4E79"));
            section.Children.Add(Text(block["metadata"]?.ToString(), 12, FontWeight.Normal, "#4A4A4A"));
            target.Add(section); return;
        }
        if (kind == "section")
        {
            var section = new StackPanel { Margin = new Thickness(0, 4, 0, 8) };
            var heading = Text(block["title"]?.ToString(), 16, FontWeight.Bold, "#1F4E79");
            var headingHolder = new Border { BorderBrush = new SolidColorBrush(Color.FromRgb(31, 78, 121)), BorderThickness = new Thickness(0, 0, 0, 1), Padding = new Thickness(0, 0, 0, 4), Child = heading };
            section.Children.Add(headingHolder);
            if (block["content"] is JsonArray content) foreach (var child in content.OfType<JsonObject>()) Append(section.Children, child);
            target.Add(section); return;
        }
        if (kind == "list" && block["items"] is JsonArray items)
        {
            var list = new StackPanel { Margin = new Thickness(18, 3, 0, 4) };
            foreach (var item in items) list.Children.Add(Bulleted(Text(item?["text"]?.ToString(), 12, FontWeight.Normal, "#262626")));
            target.Add(list); return;
        }
        target.Add(Text(block["text"]?.ToString(), 12, kind == "emphasis" ? FontWeight.Bold : FontWeight.Normal, "#262626"));
    }

    private static Control Bulleted(TextBlock text) => new StackPanel
    {
        Orientation = Orientation.Horizontal,
        Children = { new TextBlock { Text = "•", Margin = new Thickness(0, 2, 6, 0) }, text }
    };

    private static TextBlock Text(string? value, double size, FontWeight weight, string color) => new()
    {
        Text = value ?? "", FontSize = size, FontWeight = weight, Foreground = new SolidColorBrush(Color.Parse(color)),
        Margin = new Thickness(0, 2, 0, 3), TextWrapping = TextWrapping.Wrap
    };
}
