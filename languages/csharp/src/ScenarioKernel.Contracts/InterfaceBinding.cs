namespace ScenarioKernel.Contracts;

// Projected from kernel/schemas/interface-binding.schema.json. "kind" is a
// closed enum in the schema (semantic/cli/http/sdk/ui/mcp/agent/message/rpc
// /other); kept as a plain string for now rather than a C# enum, consistent
// with semanticProgress/mode/disposition elsewhere in this first pass.
public sealed record InterfaceBinding(
    string InterfaceId,
    IReadOnlyList<string> ScenarioIds,
    string? Kind = null);
