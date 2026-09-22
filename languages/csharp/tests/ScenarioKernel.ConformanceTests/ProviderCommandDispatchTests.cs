using ScenarioKernel.Bootstrap;
using ScenarioKernel.Install;

namespace ScenarioKernel.ConformanceTests;

/// <summary>
/// The carrier dispatches <c>provider add</c> and <c>provider update</c> as
/// resolver-0 positionals behind the delivery's options, exactly as the Node
/// entry does.
/// </summary>
public sealed class ProviderCommandDispatchTests
{
    [Theory]
    [InlineData(0, "add", "provider", "add")]
    [InlineData(0, "update", "provider", "update")]
    [InlineData(2, "add", "--config", "kernel-host.json", "provider", "add", "--help")]
    [InlineData(2, "update", "--sda-root", "C:\\sda", "provider", "update", "--input", "spec.json")]
    public void ProviderPositionalsDispatchBehindDeliveryOptions(int index, string verb, params string[] args)
    {
        var found = KernelEntry.FindProviderCommand(args);
        Assert.NotNull(found);
        Assert.Equal(index, found!.Value.Index);
        Assert.Equal(verb, found.Value.Verb);
    }

    [Theory]
    [InlineData("provider", "list")]
    [InlineData("provider", "addendum")]
    [InlineData("--input", "provider", "add")]
    public void NonProviderPositionalsDoNotDispatch(params string[] args) =>
        Assert.Null(KernelEntry.FindProviderCommand(args));

    [Fact]
    public async Task ProviderHelpSurfacesRenderWithoutAnEstate()
    {
        var addOutput = new StringWriter();
        var updateOutput = new StringWriter();
        Assert.Equal(0, await ProviderAddCommand.RunAsync(["--help"], addOutput, new StringWriter()));
        Assert.Equal(0, await ProviderUpdateCommand.RunAsync(["--help"], updateOutput, new StringWriter()));
        Assert.Contains("SideFX provider add", addOutput.ToString());
        Assert.Contains("SideFX provider update", updateOutput.ToString());
        Assert.Contains("supersedes.bindingId", updateOutput.ToString());
    }

    [Fact]
    public async Task ProviderUsageErrorsExitTwo()
    {
        var errors = new StringWriter();
        Assert.Equal(2, await ProviderUpdateCommand.RunAsync(["--not-an-option"], new StringWriter(), errors));
        Assert.Contains("USAGE_ERROR", errors.ToString());
        var addErrors = new StringWriter();
        Assert.Equal(2, await ProviderAddCommand.RunAsync(["--not-an-option"], new StringWriter(), addErrors));
        Assert.Contains("USAGE_ERROR", addErrors.ToString());
    }
}
