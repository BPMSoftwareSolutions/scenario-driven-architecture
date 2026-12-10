using System.Text.Json.Nodes;
using ScenarioKernel.Adapters.Consumer;

namespace ScenarioKernel.Adapters.Graph;

/// <summary>
/// Scheduler-shaped provider for the pure semantic-value mechanics. A
/// collection operation (map, flat-map, filter, find, some, every) is evaluated
/// whole in its cell's first occurrence, so that occurrence answers STOP: its
/// outcome is the complete collection result, and the declared recurrence is
/// never re-entered to carry the same result once per item.
/// </summary>
public static class SemanticExecutionGraphMechanicProvider
{
    private static readonly HashSet<string> CollectionOperators = new(StringComparer.Ordinal)
    {
        "map", "flat-map", "filter", "find", "some", "every"
    };

    public static GraphProvider CreateMechanicProvider(JsonObject? host = null) =>
        (input, context, cancellationToken) => ValueTask.FromResult(Evaluate(input, context));

    private static GraphProviderOutcome Evaluate(JsonNode? input, GraphExecutionContext context)
    {
        var expression = context.Configuration;
        if (context.Configuration?["binding"]?["configuration"]?["expression"] is JsonObject nestedExpression)
            expression = nestedExpression;
        // The port's cell binds the port's whole expression; a mechanic cell of its decomposition is configured with one node.
        var port = !ReferenceEquals(expression, context.Configuration);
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
            catch (SemanticTransformationRefusalException refusal) when (refusal.Declared && port)
            {
                // A declared refuse refuses the port's cell, which evaluates the whole expression, and the scheduler
                // fails it. A mechanic cell evaluates its node apart from its enclosing bindings and branch selections,
                // so a refuse it reaches is not its refusal (conformance/execution-graph/value-graph-cell-outcomes.v1.json).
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
                return new GraphProviderOutcome(outcome, "STOP");
            return new GraphProviderOutcome(outcome);
        }
        // Identity and any other non-expression mechanic passes the carrier through.
        return new GraphProviderOutcome(input?.DeepClone(), "VALUE");
    }
}
