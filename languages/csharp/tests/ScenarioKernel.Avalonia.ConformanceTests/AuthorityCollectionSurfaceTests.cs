using System.Collections.ObjectModel;
using Avalonia.Controls;
using Avalonia.Headless.XUnit;
using ScenarioKernel.Wpf;

namespace ScenarioKernel.Avalonia.ConformanceTests;

public sealed class AuthorityCollectionSurfaceTests
{
    [AvaloniaFact]
    public void Cards_intent_renders_one_card_per_row_without_consumer_code()
    {
        var rows = new ObservableCollection<AuthorityRow>
        {
            new(new Dictionary<string, string> { ["name"] = "Alpha", ["status"] = "supported" }),
            new(new Dictionary<string, string> { ["name"] = "Beta", ["status"] = "gap" })
        };
        var surface = new AuthorityCollectionSurface { Rows = rows, Intent = "cards", FieldSpec = "name|Name;status|Status" };

        Assert.Equal(2, surface.ObservedRows.Count);
        Assert.Equal("Alpha", surface.ObservedRows[0].Values["name"]);
        Assert.IsType<StackPanel>(surface.Content);
    }

    [AvaloniaFact]
    public void Metrics_intent_summarizes_status_counts()
    {
        var rows = new ObservableCollection<AuthorityRow>
        {
            new(new Dictionary<string, string> { ["status"] = "supported" }),
            new(new Dictionary<string, string> { ["status"] = "supported" }),
            new(new Dictionary<string, string> { ["status"] = "gap" })
        };
        var surface = new AuthorityCollectionSurface { Rows = rows, Intent = "metrics", FieldSpec = "status|Status" };

        Assert.Equal(3, surface.ObservedRows.Count);
        Assert.IsType<WrapPanel>(surface.Content);
    }

    [AvaloniaFact]
    public void Render_follows_observable_collection_changes()
    {
        var rows = new ObservableCollection<AuthorityRow>();
        var surface = new AuthorityCollectionSurface { Rows = rows, Intent = "cards", FieldSpec = "name|Name" };
        Assert.Empty(surface.ObservedRows);

        rows.Add(new AuthorityRow(new Dictionary<string, string> { ["name"] = "Gamma" }));

        Assert.Single(surface.ObservedRows);
        Assert.Equal("Gamma", surface.ObservedRows[0].Values["name"]);
    }
}
