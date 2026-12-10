import { evaluateExpression } from "./semantic-transformation-evaluator.mjs";

// Scheduler-shaped (`(input, context)`) provider for the pure semantic-value
// mechanics. A collection operation is evaluated whole in its cell's first
// occurrence, so that occurrence answers STOP: its outcome is the complete
// collection result, and the declared recurrence is never re-entered to carry
// the same result once per item.
const COLLECTION_OPERATORS = new Set(["map", "flat-map", "filter", "find", "some", "every"]);

export function createMechanicProvider() {
  return function evaluateMechanic(input, context) {
    const configuration = context?.configuration;
    const expression = configuration?.binding?.configuration?.expression ?? configuration;
    // The port's cell binds the port's whole expression; a mechanic cell of its decomposition is configured with one node.
    const port = expression !== configuration;
    if (expression !== null && typeof expression === "object" && typeof expression.op === "string") {
      const transformationInput = context?.decompositionInput ?? input;
      const root = context?.rootInput ?? transformationInput;
      let outcomeValue;
      try {
        outcomeValue = evaluateExpression(expression, { input: transformationInput, root });
      } catch (error) {
        // A declared refuse refuses the port's cell, which evaluates the whole expression, and the scheduler fails it.
        // A mechanic cell evaluates its node apart from its enclosing bindings and branch selections, so a refuse it
        // reaches is not its refusal (conformance/execution-graph/value-graph-cell-outcomes.v1.json).
        if (error?.declared === true && port) throw error;
        // A nested AST cell may reference a lexical binding owned by an ancestor.
        return { outcomeValue: input, outcomeVariant: "VALUE" };
      }
      if (outcomeValue === undefined) {
        const pathScope = expression.op === "path" ? (expression.from ?? "input") : null;
        if (pathScope === "input" || pathScope === "root") return { outcomeValue: false, outcomeVariant: "FALSE" };
        throw new Error("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
      }
      if (COLLECTION_OPERATORS.has(expression.op)) return { outcomeValue, outcomeVariant: "STOP" };
      return { outcomeValue };
    }
    if (context?.authorityId === "mechanic:identity.v1") return { outcomeValue: input, outcomeVariant: "VALUE" };
    throw new Error(`UNDECLARED_EXECUTION_MECHANIC: '${String(context?.cellId)}'`);
  };
}
