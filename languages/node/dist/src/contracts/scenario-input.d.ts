import type { ContractReference } from "./semantic-primitives.js";
export interface ScenarioInput {
    inputId: string;
    contract: ContractReference;
    semanticType?: string;
}
