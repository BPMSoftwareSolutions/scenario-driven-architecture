using Avalonia;
using Avalonia.Headless;

[assembly: AvaloniaTestApplication(typeof(ScenarioKernel.Avalonia.ConformanceTests.TestAppBuilder))]

namespace ScenarioKernel.Avalonia.ConformanceTests;

internal sealed class TestApplication : Application;

public static class TestAppBuilder
{
    public static AppBuilder BuildAvaloniaApp() =>
        AppBuilder.Configure<TestApplication>().UseHeadless(new AvaloniaHeadlessPlatformOptions());
}
