using Avalonia.Controls;
using Avalonia.Headless.XUnit;

namespace ScenarioKernel.Avalonia.ConformanceTests;

public sealed class AuthorityDocumentSurfaceTests
{
    [AvaloniaFact]
    public void Renders_section_and_list_blocks_without_error()
    {
        var surface = new AuthorityDocumentSurface
        {
            Html = """{"blocks":[{"kind":"section","title":"Summary","content":[{"kind":"list","items":[{"text":"one"},{"text":"two"}]}]}]}"""
        };

        Assert.IsType<ScrollViewer>(surface.Content);
    }

    [AvaloniaFact]
    public void Empty_document_renders_without_throwing()
    {
        var surface = new AuthorityDocumentSurface { Html = string.Empty };

        Assert.IsType<ScrollViewer>(surface.Content);
    }
}
