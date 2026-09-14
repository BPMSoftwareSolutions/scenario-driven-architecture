using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Scheduler-shaped provider for the pure semantic-value mechanics. Exposed as
/// a factory so the collection recurrence's occurrence state cannot leak
/// between invocations.
/// </summary>
public static class SemanticExecutionGraphMechanicProvider
{
    private static readonly HashSet<string> CollectionOperators = new(StringComparer.Ordinal)
    {
        "map", "flat-map", "filter", "find", "some", "every"
    };

    public static GraphProvider CreateMechanicProvider(JsonObject? host = null)
    {
        var occurrenceByCell = new Dictionary<string, int>(StringComparer.Ordinal);
        return (input, context, cancellationToken) =>
            ValueTask.FromResult(Evaluate(input, context, occurrenceByCell));
    }

    private static GraphProviderOutcome Evaluate(
        JsonNode? input,
        GraphExecutionContext context,
        Dictionary<string, int> occurrenceByCell)
    {
        var expression = context.Configuration;
        if (context.Configuration?["binding"]?["configuration"]?["expression"] is JsonObject nestedExpression)
            expression = nestedExpression;
        if (expression is JsonObject expressionObject
            && expressionObject["op"] is JsonValue operationValue
            && operationValue.TryGetValue<string>(out var operation))
        {
            var transformationInput = context.DecompositionInput ?? input;
            var root = context.RootInput ?? transformationInput;
            JsonNode? outcome;
            try
            {
                outcome = new SemanticTransformationEngine().Transform(expressionObject, transformationInput, root);
            }
            catch (Exception)
            {
                // A nested AST cell may reference a lexical binding owned by an ancestor.
                return new GraphProviderOutcome(transformationInput?.DeepClone(), "VALUE");
            }
            if (outcome is null)
            {
                var pathScope = operation == "path" ? expressionObject["from"]?.GetValue<string>() ?? "input" : null;
                if (pathScope is "input" or "root") return new GraphProviderOutcome(JsonValue.Create(false), "FALSE");
                throw new InvalidOperationException("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
            }
            if (CollectionOperators.Contains(operation))
            {
                var occurrence = occurrenceByCell.GetValueOrDefault(context.CellId);
                occurrenceByCell[context.CellId] = occurrence + 1;
                var source = expressionObject["from"] is JsonObject from
                    ? new SemanticTransformationEngine().Transform(from, transformationInput, root) as JsonArray : null;
                return new GraphProviderOutcome(outcome, occurrence < (source?.Count ?? 0) ? "CONTINUE" : "STOP");
            }
            return new GraphProviderOutcome(outcome);
        }
        // Identity and any other non-expression mechanic passes the carrier through.
        return new GraphProviderOutcome(input?.DeepClone(), "VALUE");
    }
}
