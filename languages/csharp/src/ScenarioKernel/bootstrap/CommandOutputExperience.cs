using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Bootstrap;

/// <summary>Loads the shared output policy; hosts supply facts and bind its plan.</summary>
public static class CommandOutputExperience
{
    private static readonly Lazy<SemanticTransformationProgram> Program = new(() =>
    {
        byte[] Read(string name)
        {
            using var stream = typeof(CommandOutputExperience).Assembly.GetManifestResourceStream(name)!;
            using var bytes = new MemoryStream(); stream.CopyTo(bytes); return bytes.ToArray();
        }
        return SemanticTransformationProgram.Load(Read("Sej.Output.Authority"), Read("Sej.Acceptance.Profile"),
            JsonNode.Parse(Read("Sej.Output.Bundle"))!.AsObject());
    });

    public static JsonObject Resolve(JsonObject facts) => Program.Value.Execute("resolve", facts)!.AsObject();
    public static string Presentation(JsonObject facts) => Program.Value.Execute("presentation", facts)!.GetValue<string>();
}
