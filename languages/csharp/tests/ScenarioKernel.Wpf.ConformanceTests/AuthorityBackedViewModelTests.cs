using ScenarioKernel.Wpf;

namespace ScenarioKernel.Wpf.ConformanceTests;

public sealed class AuthorityBackedViewModelTests
{
    [Fact]
    public async Task Authority_commands_drive_observable_state_without_consumer_code()
    {
        var workspace = ResolveWorkspace();
        var projected = Path.Combine(workspace, "projected");
        var viewModel = new TestViewModel(
            Path.Combine(projected, "application-binding.csharp.json"),
            Path.Combine(projected, "csharp", "ui", "ui-authority.csharp.json"));

        Assert.Contains("load-generic-fixture", viewModel.Commands.Keys);
        Assert.Contains("execute-generic-capability", viewModel.Commands.Keys);
        Assert.Contains("query-terminal-outcome", viewModel.Commands.Keys);
        Assert.Equal("generic-consumer-ui", viewModel.Application.ApplicationId);
        Assert.IsType<ExecuteCapabilityOperation>(viewModel.Application.Interaction.Operations
            .Single(operation => operation.OperationId == "execute-generic-capability-operation"));
        Assert.All(viewModel.Application.Interaction.Validation, rule => Assert.True(rule.Rule is "required" or "json"));

        await viewModel.InvokeCommandAsync("execute-generic-capability");
        Assert.Equal("Failed", viewModel.Status);
        Assert.Equal("Canonical input is required.", viewModel.Error);

        await viewModel.InvokeCommandAsync("load-generic-fixture");
        Assert.Contains("\"value\": \"initial\"", viewModel.Inputs["canonical-input"]);
        Assert.Equal("Loaded generic-happy-path", viewModel.Status);

        await viewModel.InvokeCommandAsync("execute-generic-capability");
        Assert.Equal("terminated", viewModel.Status);
        Assert.Contains("scenario-b-outcome", viewModel.ResultJson);
        Assert.Equal(string.Empty, viewModel.Error);

        await viewModel.InvokeCommandAsync("query-terminal-outcome");
        Assert.Equal("Query completed", viewModel.Status);
        Assert.Equal("\"scenario-b-outcome\"", viewModel.QueryResultJson);
        Assert.False(viewModel.IsBusy);
    }

    [Fact]
    public async Task Unknown_commands_are_rejected_at_the_platform_boundary()
    {
        var workspace = ResolveWorkspace();
        var projected = Path.Combine(workspace, "projected");
        var viewModel = new TestViewModel(
            Path.Combine(projected, "application-binding.csharp.json"),
            Path.Combine(projected, "csharp", "ui", "ui-authority.csharp.json"));

        var error = await Assert.ThrowsAsync<InvalidOperationException>(
            () => viewModel.InvokeCommandAsync("consumer-authored-command"));
        Assert.Contains("Unknown UI action", error.Message);
    }

    private sealed class TestViewModel(string bindingPath, string uiAuthorityPath)
        : AuthorityBackedViewModel(bindingPath, uiAuthorityPath);

    private static string ResolveWorkspace()
    {
        var configured = Environment.GetEnvironmentVariable("SDA_WPF_CONFORMANCE_WORKSPACE");
        if (!string.IsNullOrWhiteSpace(configured)) return Path.GetFullPath(configured);

        for (var directory = new DirectoryInfo(AppContext.BaseDirectory); directory is not null; directory = directory.Parent)
        {
            var candidate = Path.Combine(directory.FullName, "examples", "generic-capability");
            if (File.Exists(Path.Combine(candidate, "consumer-workspace.authority.json"))) return candidate;
        }
        throw new InvalidOperationException("The generic WPF conformance workspace could not be located.");
    }
}
