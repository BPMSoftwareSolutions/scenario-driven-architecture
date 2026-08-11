using System.Windows;
using System.Text.Json.Nodes;
using System.Windows.Controls;
using System.Windows.Documents;
using System.Windows.Media;

namespace ScenarioKernel.Wpf;

/// <summary>Generic native surface for an authority-backed HTML document.</summary>
public sealed class AuthorityDocumentSurface : UserControl
{
    public static readonly DependencyProperty HtmlProperty = DependencyProperty.Register(
        nameof(Html), typeof(string), typeof(AuthorityDocumentSurface),
        new PropertyMetadata(string.Empty, OnHtmlChanged));

    public string Html
    {
        get => (string)GetValue(HtmlProperty);
        set => SetValue(HtmlProperty, value);
    }

    private static void OnHtmlChanged(DependencyObject sender, DependencyPropertyChangedEventArgs args)
    {
        if (sender is AuthorityDocumentSurface surface) surface.Render(args.NewValue as string);
    }

    private void Render(string? json)
    {
        var document = new FlowDocument { PageWidth = 816, PagePadding = new Thickness(64), Background = Brushes.White,
            Foreground = new SolidColorBrush(Color.FromRgb(38, 38, 38)), FontFamily = new FontFamily("Arial"), FontSize = 14, LineHeight = 17 };
        if (!string.IsNullOrWhiteSpace(json) && JsonNode.Parse(json) is JsonObject model && model["blocks"] is JsonArray blocks)
            foreach (var block in blocks.OfType<JsonObject>()) Append(document.Blocks, block);
        Content = new FlowDocumentScrollViewer { Document = document, IsToolBarVisible = false, VerticalScrollBarVisibility = ScrollBarVisibility.Auto,
            HorizontalScrollBarVisibility = ScrollBarVisibility.Disabled, Background = new SolidColorBrush(Color.FromRgb(216, 216, 216)) };
    }

    private static void Append(BlockCollection target, JsonObject block)
    {
        var kind = block["kind"]?.GetValue<string>() ?? "paragraph";
        if (kind == "identity") {
            var section = new Section { TextAlignment = TextAlignment.Center, Margin = new Thickness(0, 0, 0, 12) };
            section.Blocks.Add(Text(block["primary"]?.ToString(), 30, FontWeights.Bold, "#1F4E79"));
            section.Blocks.Add(Text(block["secondary"]?.ToString(), 17, FontWeights.Bold, "#1F4E79"));
            section.Blocks.Add(Text(block["metadata"]?.ToString(), 12, FontWeights.Normal, "#4A4A4A")); target.Add(section); return;
        }
        if (kind == "section") {
            var section = new Section { Margin = new Thickness(0, 4, 0, 8) };
            var heading = Text(block["title"]?.ToString(), 16, FontWeights.Bold, "#1F4E79"); heading.BorderBrush = new SolidColorBrush(Color.FromRgb(31, 78, 121)); heading.BorderThickness = new Thickness(0, 0, 0, 1); heading.Padding = new Thickness(0, 0, 0, 4); section.Blocks.Add(heading);
            if (block["content"] is JsonArray content) foreach (var child in content.OfType<JsonObject>()) Append(section.Blocks, child); target.Add(section); return;
        }
        if (kind == "list" && block["items"] is JsonArray items) {
            var list = new List { MarkerStyle = TextMarkerStyle.Disc, Margin = new Thickness(18, 3, 0, 4) };
            foreach (var item in items) list.ListItems.Add(new ListItem(Text(item?["text"]?.ToString(), 12, FontWeights.Normal, "#262626"))); target.Add(list); return;
        }
        target.Add(Text(block["text"]?.ToString(), 12, kind == "emphasis" ? FontWeights.Bold : FontWeights.Normal, "#262626"));
    }

    private static Paragraph Text(string? value, double size, FontWeight weight, string color) => new(new Run(value ?? "")) {
        FontSize = size, FontWeight = weight, Foreground = (Brush)new BrushConverter().ConvertFromString(color)!, Margin = new Thickness(0, 2, 0, 3)
    };
}
