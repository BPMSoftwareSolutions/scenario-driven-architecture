using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Graph;

namespace ScenarioKernel.Adapters.Consumer;

/// <summary>
/// The native C# body for the declared process-arguments reading mechanic. The
/// value observed is the host process's own command line, through the kernel's
/// process boundary: no repository path is read and no capability, scenario,
/// contract or target is named. The estate Port binding and the mechanic
/// registry pair the body with the platform capability identity the port
/// declares; the declared outcome member carries the argument list.
/// </summary>
public static class ProcessArgumentsProvider
{
    public static GraphProvider CreateProcessArgumentsProvider() =>
        (input, context, cancellationToken) => ValueTask.FromResult(new GraphProviderOutcome(Read()));

    public static JsonNode? ReadProcessArguments(JsonObject configuration, JsonNode? input, JsonObject? context) => Read();

    private static JsonObject Read()
    {
        var arguments = new JsonArray();
        foreach (var argument in Environment.GetCommandLineArgs()) arguments.Add(argument);
        return new JsonObject { ["arguments"] = arguments };
    }
}
