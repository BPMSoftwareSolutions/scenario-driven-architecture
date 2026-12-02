import { evaluateExpression } from "./semantic-transformation-evaluator.mjs";

// The declared value and projection mechanics: what a port or a transition
// projection returns is the binding's own configuration, or the binding's
// declared transformation of the value it receives. Each is a generic entry
// over a binding's configuration and names no capability; the same entries
// java (DeclarativeMechanics) and python
// (declarative_mechanics) carry.

// The binding's declared outcome, whatever the input (a declarative value port).
export function declaredOutcome(configuration) {
  return structuredClone(configuration?.outcome ?? null);
}

// The binding's declared output, whatever the outcome (a declarative state projection).
export function declaredOutput(configuration) {
  return structuredClone(configuration?.output ?? null);
}

// The binding's declared transformation of the value it receives, with the
// invocation's root input as root (an authority transformation port or an
// authority state projection).
export function authorityTransformation(configuration, input, context) {
  const expression = configuration?.expression;
  if (expression === null || typeof expression !== "object" || Array.isArray(expression))
    throw new Error("Transformation expression is invalid");
  return evaluateExpression(expression, { input, root: context?.rootInput ?? null });
}
