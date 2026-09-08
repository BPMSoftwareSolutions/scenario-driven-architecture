using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

// Reads one conformance vector on stdin and answers with a value or a refusal
// code on stdout. The shared Node runner judges every target by the same rule.
Console.InputEncoding = System.Text.Encoding.UTF8;
Console.OutputEncoding = System.Text.Encoding.UTF8;
var payload = JsonNode.Parse(Console.In.ReadToEnd()!)!;
var expression = payload["expression"] as JsonObject ?? throw new InvalidOperationException("expression required");
var scope = payload["scope"] as JsonObject ?? new JsonObject();

try
{
    var value = new SemanticTransformationEngine().Transform(expression, scope["input"], scope["root"]);
    Console.WriteLine(JsonSerializer.Serialize(new { value }));
}
catch (SemanticTransformationRefusalException refusal)
{
    Console.WriteLine(JsonSerializer.Serialize(new { refused = refusal.Code }));
}
