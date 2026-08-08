import type { UserStory } from "./user-story.js";
import type { InterfaceBinding } from "./interface-binding.js";
import type { Scenario } from "./scenario.js";
import type { ScenarioTransition } from "./scenario-transition.js";

// Projected from kernel/schemas/capability.schema.json.

export interface CapabilityBackground {
  reference: string;
}

export type CapabilityMode = "feature" | "capability" | "system";

// The schema's "scenarios" array is oneOf[Scenario, {scenarioId}] — a
// reference-or-inline union. Modeled here as one plain type with an
// optional inline scenario, mirroring the C# embodiment's
// ScenarioReference rather than a discriminated union: the semantic model
// is canonical, the language embodiment is language-specific, and a
// manufactured union type isn't justified yet for something this shallow.
export interface ScenarioReference {
  scenarioId: string;
  scenario?: Scenario;
}

export const CAPABILITY_TYPE = "scenario-driven-capability.v1" as const;

export interface Capability {
  capabilityId: string;
  userStory: UserStory;
  scenarios: ScenarioReference[];
  name?: string;
  mode?: CapabilityMode[];
  background?: CapabilityBackground;
  interfaces?: InterfaceBinding[];
  transitions?: ScenarioTransition[];
  rootScenarioId?: string;
}
