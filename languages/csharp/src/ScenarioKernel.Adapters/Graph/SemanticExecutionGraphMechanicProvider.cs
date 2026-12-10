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
            catch (SemanticTransformationRefusalException refusal) when (refusal.Declared && !ReferenceEquals(expression, context.Configuration))
            {
                // The port's own refuse fails the port's cell with the refusal's code
                // (conformance/suites/value-graph-cell-outcome.v1.json). A mechanic cell
                // is configured with the node itself and evaluates without its enclosing
                // bindings, so its refuse still answers its input below.
                throw;
            }
            catch (Exception)
            {
                // A nested AST cell may reference a lexical binding owned by an ancestor.
                return new GraphProviderOutcome(transformationInput?.DeepClone(), "VALUE");
            }
            if (outcome is null)
            {
                // The Node reference normalizes an absent binding or path to
                // null, never undefined, so a null outcome is a declared value.
                // Only a literal or let whose operand is absent entirely is the
                // reference's lexical-binding refusal.
                var operandAbsent = operation == "literal"
                    ? !expressionObject.ContainsKey("value")
                    : operation == "let" && !expressionObject.ContainsKey("value");
                if (operandAbsent)
                    throw new InvalidOperationException("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
                return new GraphProviderOutcome(null, "VALUE");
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
        // Only the declared identity authority passes the carrier through; any other mechanic is undeclared.
        if (context.AuthorityId == "mechanic:identity.v1") return new GraphProviderOutcome(input?.DeepClone(), "VALUE");
        throw new InvalidOperationException($"UNDECLARED_EXECUTION_MECHANIC: '{context.CellId}'");
    }
}
