using Avalonia.Automation;
using Avalonia.Automation.Peers;
using Avalonia.Controls;
using Avalonia.Headless.XUnit;
using Avalonia.Interactivity;

namespace ScenarioKernel.Avalonia.ConformanceTests;

public sealed class V3PlanEmbodimentTests
{
    [AvaloniaFact]
    public void SuccessorPlanConstructsNativeControlsAndDispatchesDeclaredEvent()
    {
        var dispatched = new List<string>();
        var embodiment = V3PlanEmbodiment.Materialize(
            File.ReadAllText(Plan("minimal.avalonia-v3.ui-embodiment-plan.v1.json")),
            new Dictionary<string, object?>
            {
                ["read-model.result"] = "Result",
                ["read-model.resolution-status"] = "Ready"
            },
            dispatched.Add);
        var root = Assert.IsType<StackPanel>(Assert.Single(embodiment.Roots));
        Assert.Collection(root.Children,
            child => Assert.IsType<Button>(child),
            child => Assert.IsType<TextBlock>(child),
            child => Assert.IsType<TextBlock>(child));
        var action = Assert.IsType<Button>(root.Children[0]);
        var feedback = Assert.IsType<TextBlock>(root.Children[1]);
        Assert.Equal("Resolve", action.Content);
        Assert.Equal("Ready", feedback.Text);
        Assert.Equal(AutomationLiveSetting.Polite, AutomationProperties.GetLiveSetting(feedback));
        action.RaiseEvent(new RoutedEventArgs(Button.ClickEvent));
        Assert.Equal(["event.resolve"], dispatched);
        Assert.Equal(["GROUPING", "ORDER"], embodiment.Projection.Adaptations.Select(value => value.OperationKind));
    }

    [AvaloniaFact]
    public void AuthorityDeletionLeavesOnlyTheDeclaredInformationControl()
    {
        var embodiment = V3PlanEmbodiment.Materialize(
            File.ReadAllText(Plan("deletion.avalonia-v3.ui-embodiment-plan.v1.json")),
            new Dictionary<string, object?> { ["read-model.result"] = "Result" });
        var root = Assert.IsType<StackPanel>(Assert.Single(embodiment.Roots));
        Assert.IsType<TextBlock>(Assert.Single(root.Children));
        Assert.Equal(["information.result"], embodiment.Projection.Elements.Select(value => value.SemanticElementRef));
    }

    private static string Plan(string file) => Path.Combine(RepositoryRoot(), "capabilities", "sda-platform", "plan-ui-embodiment", "fixtures", file);
    private static string RepositoryRoot()
    {
        var current = new DirectoryInfo(AppContext.BaseDirectory);
        while (current is not null && !File.Exists(Path.Combine(current.FullName, "package.json"))) current = current.Parent;
        return current?.FullName ?? throw new DirectoryNotFoundException("Repository root was not found.");
    }
}
