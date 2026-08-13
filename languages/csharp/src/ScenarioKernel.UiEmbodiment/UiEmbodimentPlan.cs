using System.Text.Json;
using System.Security.Cryptography;

namespace ScenarioKernel.UiEmbodiment;

public sealed record UiPlanContent(string Kind, string Value);
public sealed record UiPlanEvent(string BindingRef, string SemanticEventRef, string Trigger, string MechanicId);
public sealed record UiPlanAccessibility(string ObligationRef, string ObligationKind, string MechanicId);
public sealed record UiPlanElement(
    string SemanticElementRef,
    string SemanticKind,
    string SemanticRole,
    UiPlanContent? Content,
    IReadOnlyList<string> StateRefs,
    IReadOnlyList<UiPlanEvent> EventBindings,
    IReadOnlyList<UiPlanAccessibility> AccessibilityObligations);
public sealed record UiPlanNode(
    string NodeRef,
    string MechanicId,
    JsonElement Configuration,
    IReadOnlyList<string> ChildNodeRefs,
    IReadOnlyList<string> SemanticElementRefs);
public sealed record UiPlanAdaptation(
    string SourceRef,
    string SemanticAdaptationRef,
    string ContextRef,
    string OperationKind,
    IReadOnlyList<string> NodeRefs,
    IReadOnlyList<string> InvariantRefs,
    string MechanicId);
public sealed record UiEmbodimentProjection(
    string PlanDigest,
    string ProviderId,
    string ProviderDigest,
    IReadOnlyList<string> RootNodeRefs,
    IReadOnlyList<UiPlanElement> Elements,
    IReadOnlyList<UiPlanNode> Nodes,
    IReadOnlyList<UiPlanAdaptation> Adaptations);

public static class UiEmbodimentPlan
{
    private static readonly HashSet<string> InstructionKinds =
    [
        "REALIZE_SEMANTIC_ELEMENT", "COMPOSE_NODE", "BIND_EVENT", "APPLY_ADAPTATION",
        "APPLY_ACCESSIBILITY", "APPLY_PROFILE_REFERENCE", "APPLY_TOKEN_REFERENCE"
    ];

    public static UiEmbodimentProjection Apply(string json)
    {
        using var document = JsonDocument.Parse(json);
        var root = document.RootElement;
        Require(root.GetProperty("planType").GetString() == "ui-embodiment-plan.v1", "UI_EMBODIMENT_PLAN_TYPE_UNSUPPORTED");
        Require(Digest(root) == Text(root, "canonicalDigest"), "UI_EMBODIMENT_PLAN_DIGEST_MISMATCH");
        var instructions = root.GetProperty("instructions").EnumerateArray().Select(value => value.Clone()).ToArray();
        Require(instructions.All(value => InstructionKinds.Contains(Text(value, "instructionKind"))), "UI_EMBODIMENT_INSTRUCTION_UNSUPPORTED");
        Require(instructions.Select(value => Text(value, "instructionId")).Distinct(StringComparer.Ordinal).Count() == instructions.Length,
            "UI_EMBODIMENT_INSTRUCTION_DUPLICATE");

        var events = OfKind(instructions, "BIND_EVENT");
        var accessibility = OfKind(instructions, "APPLY_ACCESSIBILITY");
        var elements = OfKind(instructions, "REALIZE_SEMANTIC_ELEMENT")
            .Select(instruction => new UiPlanElement(
                Text(instruction, "sourceRef"),
                Text(instruction, "semanticKind"),
                Text(instruction, "semanticRole"),
                Content(instruction),
                Strings(instruction, "stateRefs"),
                events.Where(value => Text(value, "semanticElementRef") == Text(instruction, "sourceRef"))
                    .Select(value => new UiPlanEvent(Text(value, "sourceRef"), Text(value, "semanticEventRef"), Text(value, "trigger"), Text(value, "mechanicId")))
                    .OrderBy(value => value.BindingRef, StringComparer.Ordinal).ToArray(),
                accessibility.Where(value => Text(value, "semanticElementRef") == Text(instruction, "sourceRef"))
                    .Select(value => new UiPlanAccessibility(Text(value, "sourceRef"), Text(value, "obligationKind"), Text(value, "mechanicId")))
                    .OrderBy(value => value.ObligationRef, StringComparer.Ordinal).ToArray()))
            .OrderBy(value => value.SemanticElementRef, StringComparer.Ordinal).ToArray();
        var nodes = OfKind(instructions, "COMPOSE_NODE")
            .Select(instruction => new UiPlanNode(
                Text(instruction, "sourceRef"), Text(instruction, "mechanicId"), instruction.GetProperty("configuration").Clone(),
                Strings(instruction, "childNodeRefs"), Strings(instruction, "semanticElementRefs")))
            .OrderBy(value => value.NodeRef, StringComparer.Ordinal).ToArray();
        var adaptations = OfKind(instructions, "APPLY_ADAPTATION")
            .Select(instruction => new UiPlanAdaptation(
                Text(instruction, "sourceRef"), Text(instruction, "semanticAdaptationRef"), Text(instruction, "contextRef"),
                Text(instruction, "operationKind"), Strings(instruction, "nodeRefs"), Strings(instruction, "invariantRefs"), Text(instruction, "mechanicId")))
            .OrderBy(value => $"{value.SourceRef}:{value.OperationKind}", StringComparer.Ordinal).ToArray();
        var roots = Strings(root, "rootNodeRefs");
        var nodeRefs = nodes.Select(value => value.NodeRef).ToHashSet(StringComparer.Ordinal);
        var elementRefs = elements.Select(value => value.SemanticElementRef).ToHashSet(StringComparer.Ordinal);
        Require(roots.All(nodeRefs.Contains), "UI_EMBODIMENT_ROOT_UNRESOLVED");
        Require(nodes.SelectMany(value => value.ChildNodeRefs).All(nodeRefs.Contains), "UI_EMBODIMENT_CHILD_NODE_UNRESOLVED");
        Require(nodes.SelectMany(value => value.SemanticElementRefs).All(elementRefs.Contains), "UI_EMBODIMENT_ELEMENT_UNRESOLVED");
        Require(events.Concat(accessibility).All(value => elementRefs.Contains(Text(value, "semanticElementRef"))), "UI_EMBODIMENT_ELEMENT_UNRESOLVED");
        Require(adaptations.SelectMany(value => value.NodeRefs).All(nodeRefs.Contains), "UI_EMBODIMENT_ADAPTATION_NODE_UNRESOLVED");
        return new UiEmbodimentProjection(
            Text(root, "canonicalDigest"), Text(root, "providerId"), Text(root, "providerDigest"), roots,
            elements, nodes, adaptations);
    }

    private static JsonElement[] OfKind(IEnumerable<JsonElement> values, string kind) =>
        values.Where(value => Text(value, "instructionKind") == kind).ToArray();
    private static string Text(JsonElement value, string property) =>
        value.GetProperty(property).GetString() ?? throw new InvalidOperationException($"UI_EMBODIMENT_{property.ToUpperInvariant()}_MISSING");
    private static string[] Strings(JsonElement value, string property) =>
        value.GetProperty(property).EnumerateArray().Select(item => item.GetString()!).ToArray();
    private static UiPlanContent? Content(JsonElement instruction)
    {
        var content = instruction.GetProperty("content");
        return content.ValueKind == JsonValueKind.Null ? null : new UiPlanContent(Text(content, "kind"), Text(content, "value"));
    }
    private static string Digest(JsonElement root)
    {
        using var stream = new MemoryStream();
        using (var writer = new Utf8JsonWriter(stream)) WriteCanonical(root, writer, true);
        return "sha256:" + Convert.ToHexString(SHA256.HashData(stream.ToArray())).ToLowerInvariant();
    }
    private static void WriteCanonical(JsonElement value, Utf8JsonWriter writer, bool root)
    {
        switch (value.ValueKind)
        {
            case JsonValueKind.Object:
                writer.WriteStartObject();
                foreach (var property in value.EnumerateObject()
                    .Where(property => !root || property.Name != "canonicalDigest")
                    .OrderBy(property => property.Name, StringComparer.Ordinal))
                {
                    writer.WritePropertyName(property.Name);
                    WriteCanonical(property.Value, writer, false);
                }
                writer.WriteEndObject();
                break;
            case JsonValueKind.Array:
                writer.WriteStartArray();
                foreach (var item in value.EnumerateArray()) WriteCanonical(item, writer, false);
                writer.WriteEndArray();
                break;
            case JsonValueKind.String: writer.WriteStringValue(value.GetString()); break;
            case JsonValueKind.Number: writer.WriteRawValue(value.GetRawText()); break;
            case JsonValueKind.True: writer.WriteBooleanValue(true); break;
            case JsonValueKind.False: writer.WriteBooleanValue(false); break;
            case JsonValueKind.Null: writer.WriteNullValue(); break;
            default: throw new InvalidOperationException("UI_EMBODIMENT_PLAN_VALUE_UNSUPPORTED");
        }
    }
    private static void Require(bool condition, string code)
    {
        if (!condition) throw new InvalidOperationException(code);
    }
}
