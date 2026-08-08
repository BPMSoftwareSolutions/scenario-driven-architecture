import type { ContractReference } from "./semantic-primitives.js";

// Projected from kernel/schemas/scenario-input.schema.json. This is input
// AUTHORITY — the contract a scenario admits — not the runtime input
// payload. Runtime data belongs on ScenarioExecution.
export interface ScenarioInput {
  inputId: string;
  contract: ContractReference;
  semanticType?: string;
}
