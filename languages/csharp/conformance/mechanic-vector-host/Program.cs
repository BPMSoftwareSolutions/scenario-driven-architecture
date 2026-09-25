using System.Text.Json;
using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

// Reads one conformance vector on stdin and answers with a value or a refusal
// code on stdout. The shared Node runner judges every target by the same rule.
Console.InputEncoding = System.Text.Encoding.UTF8;
Console.OutputEncoding = System.Text.Encoding.UTF8;
var payload = JsonNode.Parse(Console.In.ReadToEnd()!)!;
var expression = payload["expression"] as JsonObject ?? throw new InvalidOperationException("expression required");
var declaredScope = payload["scope"] as JsonObject ?? new JsonObject();
var scope = new Dictionary<string, JsonNode?>(StringComparer.Ordinal);
foreach (var binding in declaredScope) scope[binding.Key] = binding.Value;

try
{
    var value = new SemanticTransformationEngine().TransformInScope(expression, scope);
    Console.WriteLine(JsonSerializer.Serialize(new { value }));
}
catch (SemanticTransformationRefusalException refusal)
{
    Console.WriteLine(JsonSerializer.Serialize(new { refused = refusal.Code }));
}
