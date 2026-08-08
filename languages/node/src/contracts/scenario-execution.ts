import type { ScenarioEvent } from "./scenario-event.js";

// Projected from kernel/schemas/scenario-execution.schema.json. This is
// runtime TESTIMONY, not definition authority — the one place actual input
// and outcome payload data belongs. The schema leaves "input"/"outcome"
// open ({}), so they're intentionally untyped here too (`unknown`, not
// `any` — callers must narrow before use), not something this project
// should narrow on its own.
export type Disposition = "completed" | "terminated" | "rejected" | "failed";

export interface ScenarioExecution {
  executionId: string;
  scenarioId: string;
  rootExecutionId: string;
  input: unknown;
  event: ScenarioEvent;
  parentExecutionId?: string | null;
  outcome?: unknown;
  disposition?: Disposition;
}
