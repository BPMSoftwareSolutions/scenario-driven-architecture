// GENERATED PURE PROJECTION SEAM. Do not hand-edit.
using Avalonia;

namespace Sda.ProjectedConsumer;

internal static class AvaloniaProgram
{
    [STAThread]
    public static void Main(string[] args) => BuildAvaloniaApp().StartWithClassicDesktopLifetime(args);

    public static AppBuilder BuildAvaloniaApp() => AppBuilder.Configure<App>().UsePlatformDetect().LogToTrace();
}
