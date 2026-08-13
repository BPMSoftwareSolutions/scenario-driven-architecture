using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using ScenarioKernel.UiEmbodiment;

namespace ScenarioKernel.Wpf;

public sealed record WpfUiEmbodiment(
    UiEmbodimentProjection Projection,
    IReadOnlyList<FrameworkElement> Roots);

public static class V3PlanEmbodiment
{
    public static WpfUiEmbodiment Materialize(
        string planJson,
        IReadOnlyDictionary<string, object?>? readModel = null,
        Action<string>? dispatch = null)
    {
        var projection = UiEmbodimentPlan.Apply(planJson);
        readModel ??= new Dictionary<string, object?>();
        dispatch ??= _ => { };
        var elements = projection.Elements.ToDictionary(value => value.SemanticElementRef, StringComparer.Ordinal);
        var nodes = projection.Nodes.ToDictionary(value => value.NodeRef, StringComparer.Ordinal);

        FrameworkElement Element(string elementRef)
        {
            var element = elements[elementRef];
            var content = element.Content is null ? null : element.Content.Kind == "LITERAL"
                ? element.Content.Value
                : readModel.GetValueOrDefault(element.Content.Value)?.ToString();
            FrameworkElement control = element.SemanticKind switch
            {
                "ACTION" => new Button { Content = content },
                "INPUT" => new TextBox { Text = content ?? string.Empty },
                "NAVIGATION" => new Button { Content = content },
                "REGION" => new Border { Child = new TextBlock { Text = content ?? string.Empty } },
                _ => new TextBlock { Text = content ?? string.Empty }
            };
            AutomationProperties.SetAutomationId(control, $"sda-v3:{element.SemanticElementRef}");
            if (element.AccessibilityObligations.Any(value => value.ObligationKind == "NAME") && !string.IsNullOrWhiteSpace(content))
                AutomationProperties.SetName(control, content);
            if (element.AccessibilityObligations.Any(value => value.ObligationKind == "LIVE_FEEDBACK"))
                AutomationProperties.SetLiveSetting(control, AutomationLiveSetting.Polite);
            foreach (var binding in element.EventBindings)
            {
                if (control is Button button && binding.Trigger is "ACTIVATE" or "NAVIGATE" or "DISMISS")
                    button.Click += (_, _) => dispatch(binding.SemanticEventRef);
                if (control is TextBox textBox && binding.Trigger == "CHANGE")
                    textBox.TextChanged += (_, _) => dispatch(binding.SemanticEventRef);
            }
            return control;
        }

        FrameworkElement Node(string nodeRef)
        {
            var node = nodes[nodeRef];
            var panel = new StackPanel
            {
                Orientation = node.Configuration.TryGetProperty("axis", out var axis) && axis.GetString() == "INLINE"
                    ? Orientation.Horizontal
                    : Orientation.Vertical
            };
            AutomationProperties.SetAutomationId(panel, $"sda-v3-node:{node.NodeRef}");
            foreach (var elementRef in node.SemanticElementRefs) panel.Children.Add(Element(elementRef));
            foreach (var childNodeRef in node.ChildNodeRefs) panel.Children.Add(Node(childNodeRef));
            return panel;
        }

        return new WpfUiEmbodiment(projection, projection.RootNodeRefs.Select(Node).ToArray());
    }
}
