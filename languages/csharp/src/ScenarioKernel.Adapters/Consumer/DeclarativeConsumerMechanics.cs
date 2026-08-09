using System.Text.Json;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// Generic downstream delivery and projection mechanics. All behavior is
/// parameterized by canonical authority; no consumer domain routing lives here.
/// </summary>
public sealed class DeclarativeConsumerMechanics
{
    public JsonElement ProjectTransition(JsonElement bindingAuthority, object? outcome)
    {
        _ = outcome;
        if (!bindingAuthority.TryGetProperty("output", out var output))
            throw new InvalidOperationException(
                "MISSING_SDA_PLATFORM_CAPABILITY: transition binding has no output authority.");
        return output.Clone();
    }

    public JsonElement ProjectRuntime(JsonElement canonicalAuthority) => canonicalAuthority.Clone();

    public async ValueTask<string> DeliverInterfaceAsync(
        string encodedInput,
        Func<JsonElement, CancellationToken, ValueTask<object?>> invoker,
        CancellationToken cancellationToken = default)
    {
        using var input = JsonDocument.Parse(encodedInput);
        var outcome = await invoker(input.RootElement.Clone(), cancellationToken);
        return JsonSerializer.Serialize(outcome);
    }

    public void DeliverArtifact(object? outcome, TextWriter destination)
    {
        destination.WriteLine(JsonSerializer.Serialize(outcome));
    }
}
