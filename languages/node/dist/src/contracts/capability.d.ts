import type { UserStory } from "./user-story.js";
import type { InterfaceBinding } from "./interface-binding.js";
import type { Scenario } from "./scenario.js";
import type { ScenarioTransition } from "./scenario-transition.js";
export interface CapabilityBackground {
    reference: string;
}
export type CapabilityMode = "feature" | "capability" | "system";
export interface ScenarioReference {
    scenarioId: string;
    scenario?: Scenario;
}
export declare const CAPABILITY_TYPE: "scenario-driven-capability.v1";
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
