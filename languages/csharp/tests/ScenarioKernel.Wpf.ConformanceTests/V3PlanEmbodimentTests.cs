using System.Runtime.ExceptionServices;
using System.Threading;
using System.Windows;
using System.Windows.Automation;
using System.Windows.Automation.Peers;
using System.Windows.Controls;
using ScenarioKernel.UiEmbodiment;

namespace ScenarioKernel.Wpf.ConformanceTests;

public sealed class V3PlanEmbodimentTests
{
    [Fact]
    public void SuccessorPlanConstructsNativeControlsAndDispatchesDeclaredEvent()
    {
        RunSta(() =>
        {
            var dispatched = new List<string>();
            var embodiment = V3PlanEmbodiment.Materialize(
                File.ReadAllText(Plan("minimal.wpf-v3.ui-embodiment-plan.v1.json")),
                new Dictionary<string, object?>
                {
                    ["read-model.result"] = "Result",
                    ["read-model.resolution-status"] = "Ready"
                },
                dispatched.Add);
            var root = Assert.IsType<StackPanel>(Assert.Single(embodiment.Roots));
            Assert.Collection(root.Children.Cast<UIElement>(),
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
        });
    }

    [Fact]
    public void AuthorityDeletionLeavesOnlyTheDeclaredInformationControl()
    {
        RunSta(() =>
        {
            var embodiment = V3PlanEmbodiment.Materialize(
                File.ReadAllText(Plan("deletion.wpf-v3.ui-embodiment-plan.v1.json")),
                new Dictionary<string, object?> { ["read-model.result"] = "Result" });
            var root = Assert.IsType<StackPanel>(Assert.Single(embodiment.Roots));
            Assert.IsType<TextBlock>(Assert.Single(root.Children.Cast<UIElement>()));
            Assert.Equal(["information.result"], embodiment.Projection.Elements.Select(value => value.SemanticElementRef));
        });
    }

    [Fact]
    public void StalePlanIsRejectedBeforeNativeConstruction()
    {
        var plan = File.ReadAllText(Plan("minimal.wpf-v3.ui-embodiment-plan.v1.json"))
            .Replace("sda-wpf-v3-embodiment-provider.v1", "mutated-provider", StringComparison.Ordinal);
        var error = Assert.Throws<InvalidOperationException>(() => UiEmbodimentPlan.Apply(plan));
        Assert.Equal("UI_EMBODIMENT_PLAN_DIGEST_MISMATCH", error.Message);
    }

    private static string Plan(string file) => Path.Combine(RepositoryRoot(), "capabilities", "sda-platform", "plan-ui-embodiment", "fixtures", file);
    private static string RepositoryRoot()
    {
        var current = new DirectoryInfo(AppContext.BaseDirectory);
        while (current is not null && !File.Exists(Path.Combine(current.FullName, "package.json"))) current = current.Parent;
        return current?.FullName ?? throw new DirectoryNotFoundException("Repository root was not found.");
    }
    private static void RunSta(Action action)
    {
        Exception? failure = null;
        var thread = new Thread(() =>
        {
            try { action(); }
            catch (Exception exception) { failure = exception; }
        });
        thread.SetApartmentState(ApartmentState.STA);
        thread.Start();
        thread.Join();
        if (failure is not null) ExceptionDispatchInfo.Capture(failure).Throw();
    }
}
