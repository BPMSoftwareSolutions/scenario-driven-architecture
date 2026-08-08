import type { ContractReference } from "./semantic-primitives.js";

// Projected from kernel/schemas/scenario-outcome.schema.json. This is
// outcome AUTHORITY — the contract a scenario produces — not the runtime
// execution output. Runtime data belongs on ScenarioExecution.
//
// `terminal` is optional here, not defaulted, matching the schema exactly
// (declared with "default": false but not in "required" — a JSON instance
// may omit it entirely). Code reading it should do
// `scenario.outcome.terminal ?? false` to get the schema's default.
export interface ScenarioOutcome {
  outcomeId: string;
  contract: ContractReference;
  semanticType?: string;
  terminal?: boolean;
}
