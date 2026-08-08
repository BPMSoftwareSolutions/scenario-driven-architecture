import type { ScenarioInput } from "./scenario-input.js";
import type { ScenarioEvent } from "./scenario-event.js";
import type { ScenarioOutcome } from "./scenario-outcome.js";
import type { GherkinBinding } from "./gherkin-binding.js";

// Projected from kernel/schemas/scenario.schema.json.
// Scenario = Input + Event + Outcome, exactly one of each.
export interface Scenario {
  scenarioId: string;
  input: ScenarioInput;
  event: ScenarioEvent;
  outcome: ScenarioOutcome;
  name?: string;
  description?: string;
  gherkin?: GherkinBinding;
}
