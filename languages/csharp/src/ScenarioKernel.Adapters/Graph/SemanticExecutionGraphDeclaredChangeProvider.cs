using System.Text.Json.Nodes;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// The generic declared-change dispatch as a graph mechanic: the write
/// counterpart of the declared-read factory. A declared change is one generic
/// provider operation (host-session port S4): the cell's binding declares the
/// operation's name and where its input is, and the host's provider receives
/// exactly {operation, input} (the host's change executor, supplied as
/// <see cref="KernelHostBindings.ExecuteDeclaredChange"/>). The provider's result
/// envelope is the cell's outcome unchanged. The kernel interprets no change
/// kind, receipt, transaction or grant, and names no writer, capability,
/// scenario, contract or table.
/// </summary>
public static class SemanticExecutionGraphDeclaredChangeProvider
{
    public static GraphProvider CreateDeclaredChangeProvider(JsonObject? host = null) =>
        CreateDeclaredChangeProvider(null, host);

    public static GraphProvider CreateDeclaredChangeProvider(DeclaredChangeExecution? execute, JsonObject? host = null) =>
        (input, context, cancellationToken) => WriteAsync(input, context, execute, cancellationToken);

    private static async ValueTask<GraphProviderOutcome> WriteAsync(
        JsonNode? input, GraphExecutionContext context, DeclaredChangeExecution? execute, CancellationToken cancellationToken)
    {
        var bindingConfiguration = context.Configuration?["binding"]?["configuration"] as JsonObject;
        var configuration = bindingConfiguration ?? context.Configuration ?? new JsonObject();
        var operation = configuration["operation"]?.GetValue<string>();
        if (string.IsNullOrEmpty(operation))
            operation = DeclaredString(input, configuration["operationPath"]?.GetValue<string>());
        if (string.IsNullOrEmpty(operation)) throw new InvalidOperationException("DECLARED_CHANGE_OPERATION_MISSING");
        JsonNode? operationInput;
        if (configuration.ContainsKey("input")) operationInput = configuration["input"]?.DeepClone();
        else if (configuration["inputPath"]?.GetValue<string>() is { Length: > 0 } inputPath)
            operationInput = ValueAt(input, inputPath)?.DeepClone();
        else operationInput = input?.DeepClone();
        if (execute is null) throw new InvalidOperationException("DECLARED_CHANGE_EXECUTOR_MISSING");
        var envelope = new JsonObject { ["operation"] = operation, ["input"] = operationInput };
        var result = await execute(envelope, cancellationToken).ConfigureAwait(false);
        if (result is null) throw new InvalidOperationException("DECLARED_CHANGE_RESULT_INVALID");
        return new GraphProviderOutcome(result);
    }

    private static string? DeclaredString(JsonNode? source, string? dottedPath)
    {
        if (string.IsNullOrEmpty(dottedPath)) return null;
        var value = ValueAt(source, dottedPath);
        return value is JsonValue scalar && scalar.TryGetValue<string>(out var text) && text.Length > 0 ? text : null;
    }

    private static JsonNode? ValueAt(JsonNode? source, string dottedPath) =>
        dottedPath.Split('.', StringSplitOptions.RemoveEmptyEntries)
            .Aggregate(source, (current, segment) => current?[segment]);
}
