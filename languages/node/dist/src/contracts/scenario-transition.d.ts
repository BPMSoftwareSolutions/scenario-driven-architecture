export interface ScenarioTransitionFrom {
    scenarioId: string;
    outcomeId: string;
    contractId: string;
}
export interface ScenarioTransitionTo {
    scenarioId: string;
    inputId: string;
    contractId: string;
}
export type SemanticProgress = "narrowing" | "termination";
export interface ScenarioTransition {
    transitionId: string;
    from: ScenarioTransitionFrom;
    to: ScenarioTransitionTo;
    semanticProgress: SemanticProgress;
    bindingAuthorityId?: string;
}
