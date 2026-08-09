export interface GherkinStep {
    semanticRef: string;
    text: string;
}
export interface GherkinBinding {
    given: GherkinStep;
    when: GherkinStep;
    then: GherkinStep;
    featureId?: string;
}
