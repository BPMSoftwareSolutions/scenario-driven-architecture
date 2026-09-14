using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>Provider boundary for sda-semantic-execution-graph-compilation-port.v1.</summary>
public static class SemanticExecutionGraphCompilationProvider
{
    private static readonly SemanticExecutionGraphCompiler Compiler = new();

    public static JsonObject CompileSemanticExecutionGraph(object? configuration, JsonObject input) => Compiler.Compile(input);
}
