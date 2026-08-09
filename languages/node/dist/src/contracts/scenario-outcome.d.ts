import type { ContractReference } from "./semantic-primitives.js";
export interface ScenarioOutcome {
    outcomeId: string;
    contract: ContractReference;
    semanticType?: string;
    terminal?: boolean;
}
