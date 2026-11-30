const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

// The C# `KernelEntry.ScenarioOutput` law: the delivery envelope carries the
// declared scenario output as `outcome.result`; when that result is the graph
// scheduler's record, the declared output is its terminal `outcome` member,
// and otherwise the carrier result itself is the declared output.
export function scenarioOutput(outcome) {
  if (!object(outcome)) return outcome ?? null;
  const result = outcome.result;
  if (result === null || result === undefined || typeof result !== "object" || Array.isArray(result)) return result ?? null;
  return result.cellTestimony !== undefined || result.edgeTestimony !== undefined
    ? result.outcome ?? null
    : result;
}
