import { evaluateExpression } from "./semantic-transformation-evaluator.mjs";

// Scheduler-shaped (`(input, context)`) provider for the pure semantic-value
// mechanics. It is a factory rather than a singleton so the collection
// recurrence's per-run occurrence state cannot leak between invocations.
const COLLECTION_OPERATORS = new Set(["map", "flat-map", "filter", "find", "some", "every"]);

export function createMechanicProvider() {
  const occurrenceByCell = new Map();
  return function evaluateMechanic(input, context) {
    const configuration = context?.configuration;
    const expression = configuration?.binding?.configuration?.expression ?? configuration;
    if (expression !== null && typeof expression === "object" && typeof expression.op === "string") {
      const transformationInput = context?.decompositionInput ?? input;
      const root = context?.rootInput ?? transformationInput;
      let outcomeValue;
      try {
        outcomeValue = evaluateExpression(expression, { input: transformationInput, root });
      } catch (error) {
        // A declared refuse fails the port's cell (the one binding the expression);
        // a mechanic cell evaluates a node without its bindings and passes through
        // (conformance/suites/value-graph-cell-outcome.v1.json).
        if (error?.declared === true && expression !== configuration) throw error;
        // A nested AST cell may reference a lexical binding owned by an ancestor.
        return { outcomeValue: input, outcomeVariant: "VALUE" };
      }
      if (outcomeValue === undefined) {
        const pathScope = expression.op === "path" ? (expression.from ?? "input") : null;
        if (pathScope === "input" || pathScope === "root") return { outcomeValue: false, outcomeVariant: "FALSE" };
        throw new Error("LEXICAL_BINDING_NOT_AVAILABLE_AT_CELL_ALTITUDE");
      }
      if (COLLECTION_OPERATORS.has(expression.op)) {
        const occurrence = occurrenceByCell.get(context.cellId) ?? 0;
        occurrenceByCell.set(context.cellId, occurrence + 1);
        const source = expression.from ? evaluateExpression(expression.from, { input: transformationInput, root }) : [];
        const iterations = Array.isArray(source) ? source.length : 0;
        return { outcomeValue, outcomeVariant: occurrence < iterations ? "CONTINUE" : "STOP" };
      }
      return { outcomeValue };
    }
    if (context?.authorityId === "mechanic:identity.v1") return { outcomeValue: input, outcomeVariant: "VALUE" };
    throw new Error(`UNDECLARED_EXECUTION_MECHANIC: '${String(context?.cellId)}'`);
  };
}
